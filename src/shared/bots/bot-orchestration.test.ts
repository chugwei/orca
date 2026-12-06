import { describe, expect, it } from 'vitest'
import { BotSchema, type Bot } from '../bot-types'
import { applyBotUpdates } from '../rpc-contract/bots-params'
import {
  BotOrchestrationSchema,
  findCoordinatorOrchestrationStage,
  findWorkerOrchestrationStage,
  summarizeBotOrchestrationForBotJson
} from './bot-orchestration'
import { buildBotOrchestrationPreset } from './bot-orchestration-presets'

function makeLegacyBotRecord(): Record<string, unknown> {
  return {
    id: 'bot-1',
    name: 'Release Bot',
    hostId: 'local',
    folder: 'release-bot',
    folderWorkspaceId: 'folder-1',
    agent: 'antigravity',
    harnessInstanceId: 'work',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000
  }
}

describe('bot-orchestration schema and compatibility', () => {
  it('parses legacy bots without orchestration and tolerates malformed orchestration values', () => {
    const legacy = BotSchema.parse(makeLegacyBotRecord())
    expect(legacy.orchestration).toBeUndefined()

    const malformed = BotSchema.parse({
      ...makeLegacyBotRecord(),
      orchestration: { version: 99, enabled: 'yes', stages: 'invalid' }
    })
    expect(malformed.id).toBe('bot-1')
    expect(malformed.orchestration).toBeUndefined()
  })

  it('rejects duplicate stage IDs and invalid stage ID characters', () => {
    const duplicate = BotOrchestrationSchema.safeParse({
      version: 1,
      enabled: true,
      stages: [
        {
          id: 'coder',
          role: 'coder',
          label: 'Coder A',
          enabled: true,
          executionKind: 'worker',
          primary: { agent: 'claude' },
          fallbacks: []
        },
        {
          id: 'CODER',
          role: 'coder',
          label: 'Coder B',
          enabled: true,
          executionKind: 'worker',
          primary: { agent: 'codex' },
          fallbacks: []
        }
      ]
    })
    expect(duplicate.success).toBe(false)

    const badId = BotOrchestrationSchema.safeParse({
      version: 1,
      enabled: true,
      stages: [
        {
          id: 'bad stage!',
          role: 'coder',
          label: 'Bad',
          enabled: true,
          executionKind: 'worker',
          primary: { agent: 'claude' },
          fallbacks: []
        }
      ]
    })
    expect(badId.success).toBe(false)
  })

  it('builds the Antigravity 429 multi-instance pool preset and resolves stages', () => {
    const preset = buildBotOrchestrationPreset('antigravity-multi-instance-pool', {
      agent: 'antigravity',
      model: 'gemini-3-pro',
      effort: 'high',
      antigravityInstanceIds: ['work', 'backup']
    })
    const parsed = BotOrchestrationSchema.parse(preset)
    expect(parsed.enabled).toBe(true)

    const coordinator = findCoordinatorOrchestrationStage(parsed)
    expect(coordinator?.id).toBe('coordinator')
    expect(coordinator?.primary).toEqual({
      agent: 'antigravity',
      model: 'gemini-3-pro',
      effort: 'high'
    })

    const coder = findWorkerOrchestrationStage(parsed, 'coder')
    expect(coder?.fallbacks.map((rule) => rule.target.harnessInstanceId)).toEqual([
      'work',
      'backup'
    ])
    expect(coder?.fallbacks.every((rule) => rule.on.includes('rate_limit'))).toBe(true)

    const summary = summarizeBotOrchestrationForBotJson(parsed)
    expect(summary.stages[1]?.fallbackCount).toBe(2)
  })

  it('applies and clears orchestration through applyBotUpdates', () => {
    const bot: Bot = BotSchema.parse(makeLegacyBotRecord())
    const preset = buildBotOrchestrationPreset('plan-code-review', { agent: 'claude' })
    const withOrch = applyBotUpdates(bot, { orchestration: preset })
    expect(withOrch.orchestration?.stages.map((stage) => stage.id)).toEqual([
      'planner',
      'coder',
      'reviewer'
    ])

    const cleared = applyBotUpdates(withOrch, { orchestration: null })
    expect(cleared.orchestration).toBeUndefined()
  })
})
