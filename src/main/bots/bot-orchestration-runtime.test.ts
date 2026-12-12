import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotSchema, type Bot, type BotOrchestration } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { BotItemLinkView } from '../../shared/bots/bot-items'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { generatedBotHomeFiles } from './bot-home'
import { buildBotPreamble, renderBotOrchestrationPlan } from './bot-preamble'
import { createBotTurnContext } from './bot-turn-context'
import { TAKEN } from './bot-turn-rules.test-fixture'
import { botStartOptions, resolveBotCoordinatorTarget } from './bot-start-options'
import {
  classifyWorkerFailureTrigger,
  OrchestrationFallbackStateMachine
} from './bot-orchestration-fallback'
import { moveItemsOnUsageLimits, type BotItemUsageLimitStore } from './bot-item-usage-limit-wait'
import type { WorkerRead } from './bot-items-link-join'
import type { BotItemLinkRecord } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'
import { resolveWorkerOrchestrationStage } from '../runtime/rpc/methods/orchestration/worker/start/worker-orchestration-stage'

function makeBot(orchestration?: BotOrchestration): Bot {
  return BotSchema.parse({
    id: 'bot-orch',
    name: 'Atlas',
    hostId: 'local',
    folder: 'atlas',
    folderWorkspaceId: 'folder-atlas',
    agent: 'antigravity',
    harnessInstanceId: 'primary-inst',
    launch: { model: 'gemini-3-pro', options: { effort: 'medium' } },
    ...(orchestration ? { orchestration } : {}),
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
  })
}

const SAMPLE_ORCHESTRATION: BotOrchestration = {
  version: 1,
  enabled: true,
  stages: [
    {
      id: 'planner',
      role: 'planner',
      label: 'Planner',
      description: 'Scopes tasks and coordinates workers.',
      enabled: true,
      executionKind: 'coordinator',
      primary: {
        agent: 'claude',
        model: 'claude-opus-4-6',
        effort: 'high'
      },
      fallbacks: []
    },
    {
      id: 'coder',
      role: 'coder',
      label: 'Coder',
      description: 'Implements code changes in a worktree.',
      enabled: true,
      executionKind: 'worker',
      primary: {
        agent: 'antigravity',
        harnessInstanceId: 'work',
        model: 'gemini-3-pro',
        effort: 'high'
      },
      fallbacks: [
        {
          id: 'fb-disabled',
          on: ['rate_limit'],
          target: {
            agent: 'antigravity',
            harnessInstanceId: 'disabled-inst',
            model: 'gemini-3-pro',
            effort: 'high'
          }
        },
        {
          id: 'fb-backup-agy',
          on: ['rate_limit', 'launch_error'],
          target: {
            agent: 'antigravity',
            harnessInstanceId: 'backup',
            model: 'gemini-3-pro',
            effort: 'medium'
          }
        },
        {
          id: 'fb-claude',
          on: ['any'],
          target: {
            agent: 'claude',
            model: 'claude-sonnet-4-6',
            effort: 'medium'
          }
        }
      ]
    }
  ]
}

const HELLO_MESSAGE: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'Check routing' }]
}

function makeTestSessionCaller(
  rawSessionId: string,
  workspaceId: string
): OrchestrationSessionCaller {
  const sessionId = createOrcaSessionId(() => rawSessionId)
  return {
    address: `orca_session_id:${rawSessionId}`,
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: sessionId,
    sessionId,
    workspaceId
  }
}

function makeTestBotsRuntime(bots: Bot[]): Pick<OrcaRuntimeService, 'bots'> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only needs bots.list().
  return { bots: { list: () => bots } as OrcaRuntimeService['bots'] }
}

describe('bot orchestration runtime integration', () => {
  const stores: BotItemsStore[] = []
  afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

  it('writes orchestration summary to bot.json only when configured', () => {
    const plainRaw: unknown = JSON.parse(
      generatedBotHomeFiles(makeBot()).find((file) => file.path === 'bot.json')!.text
    )
    expect(plainRaw).toEqual(expect.not.objectContaining({ orchestration: expect.anything() }))

    const orchRaw: unknown = JSON.parse(
      generatedBotHomeFiles(makeBot(SAMPLE_ORCHESTRATION)).find((file) => file.path === 'bot.json')!
        .text
    )
    expect(orchRaw).toEqual(
      expect.objectContaining({
        orchestration: expect.objectContaining({
          enabled: true,
          stages: [
            expect.objectContaining({ id: 'planner', fallbackCount: 0 }),
            expect.objectContaining({ id: 'coder', fallbackCount: 3 })
          ]
        })
      })
    )
  })

  it('keeps preamble unchanged when orchestration is disabled and injects Orchestration Plan when enabled', () => {
    const baseline = buildBotPreamble({
      name: 'Atlas',
      agent: 'claude',
      soul: 'Build carefully.',
      memory: null
    })
    const disabled = buildBotPreamble({
      name: 'Atlas',
      agent: 'claude',
      soul: 'Build carefully.',
      memory: null,
      orchestration: { ...SAMPLE_ORCHESTRATION, enabled: false }
    })
    expect(disabled).toBe(baseline)
    expect(baseline).not.toContain('## Orchestration Plan')

    const enabled = buildBotPreamble({
      name: 'Atlas',
      agent: 'claude',
      soul: 'Build carefully.',
      memory: null,
      orchestration: SAMPLE_ORCHESTRATION
    })
    expect(enabled).toContain('## Orchestration Plan')
    expect(enabled).toContain('--stage coder')
    expect(enabled).toContain('antigravity:work')
    expect(renderBotOrchestrationPlan(SAMPLE_ORCHESTRATION)).toContain('rate_limit')
  })

  it('injects hot orchestration updates into running bot chats on the next turn', async () => {
    let currentOrch: BotOrchestration | undefined = undefined
    const fs = {
      readText: async () => 'Soul text',
      replaceText: async () => true,
      writeText: async () => true
    }
    const turnContext = createBotTurnContext(
      fs,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => 'Atlas',
      undefined,
      () => currentOrch
    )
    turnContext.launched(
      'sess-1',
      'bot-orch',
      '/tmp/atlas',
      { soul: 'Soul text', memory: 'Soul text' },
      true,
      {
        block: 'block',
        name: 'Atlas',
        delivered: true,
        recorded: null,
        rebuilt: false
      },
      false,
      undefined
    )

    const initialPlan = await turnContext.plan('sess-1', HELLO_MESSAGE)
    expect(initialPlan?.text ?? '').not.toContain('[Orca orchestration update')

    currentOrch = SAMPLE_ORCHESTRATION
    const updatedPlan = await turnContext.plan('sess-1', HELLO_MESSAGE)
    expect(updatedPlan?.text).toContain('[Orca orchestration update')
    expect(updatedPlan?.text).toContain('--stage coder')
    updatedPlan?.given(TAKEN)

    const steadyPlan = await turnContext.plan('sess-1', HELLO_MESSAGE)
    expect(steadyPlan?.text ?? '').not.toContain('[Orca orchestration update')

    currentOrch = { ...SAMPLE_ORCHESTRATION, enabled: false }
    const disabledPlan = await turnContext.plan('sess-1', HELLO_MESSAGE)
    expect(disabledPlan?.text).toContain('multi-stage orchestration is now disabled')
  })

  it('uses coordinator stage target in botStartOptions and falls back to bot defaults when off', () => {
    const botOff = makeBot({ ...SAMPLE_ORCHESTRATION, enabled: false })
    expect(resolveBotCoordinatorTarget(botOff)).toEqual(
      expect.objectContaining({
        agent: 'antigravity',
        harnessInstanceId: 'primary-inst'
      })
    )
    expect(botStartOptions(() => ({}), botOff, false)).toEqual({
      model: 'gemini-3-pro',
      effort: 'medium'
    })

    const botOn = makeBot(SAMPLE_ORCHESTRATION)
    const resolvedOn = resolveBotCoordinatorTarget(botOn)
    expect(resolvedOn.agent).toBe('claude')
    expect(resolvedOn.harnessInstanceId).toBeUndefined()
    expect(resolvedOn.stage?.id).toBe('planner')
    expect(botStartOptions(() => ({}), botOn, false)).toEqual({
      model: 'claude-opus-4-6',
      effort: 'high'
    })
  })

  it('deterministically locks worker-start params from --stage and rejects unknown stages', () => {
    const bot = makeBot(SAMPLE_ORCHESTRATION)
    const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
    const sessionUuid = '00000000-0000-4000-8000-000000000001'
    const callerSession = makeTestSessionCaller(sessionUuid, workspaceId)
    const records = {
      getRecord: (id: string) => (id === sessionUuid ? { location: { workspaceId } } : null)
    }
    const resolved = resolveWorkerOrchestrationStage({
      runtime: makeTestBotsRuntime([bot]),
      callerSession,
      records,
      params: {
        from: `orca_session_id:${sessionUuid}`,
        spec: 'Fix tests',
        stage: 'coder',
        // Hallucinated LLM values must be overwritten by stage primary.
        agent: 'codex',
        model: 'wrong-model',
        effort: 'low'
      }
    })
    expect(resolved?.stage.id).toBe('coder')
    expect(resolved?.params.agent).toBe('antigravity')
    expect(resolved?.params.instance).toBe('work')
    expect(resolved?.params.model).toBe('gemini-3-pro')
    expect(resolved?.params.effort).toBe('high')

    expect(() =>
      resolveWorkerOrchestrationStage({
        runtime: makeTestBotsRuntime([bot]),
        callerSession,
        records,
        params: {
          from: `orca_session_id:${sessionUuid}`,
          spec: 'Fix tests',
          stage: 'unknown-stage'
        }
      })
    ).toThrow(/Available worker stages: coder/)
  })

  it('auto-falls back across Antigravity instances and backup agents on 429 and launch errors', async () => {
    expect(
      classifyWorkerFailureTrigger({
        message: '⚠ Individual quota reached. Resets in 2h30m0s.'
      })
    ).toBe('rate_limit')
    expect(classifyWorkerFailureTrigger({ message: 'HTTP 429 Too Many Requests' })).toBe(
      'rate_limit'
    )
    expect(classifyWorkerFailureTrigger({ message: 'spawn ENOENT' })).toBe('launch_error')

    const machine = new OrchestrationFallbackStateMachine()
    const stage = SAMPLE_ORCHESTRATION.stages[1]!
    const seenTargets: { agent: string; instance?: string; retryOf?: string }[] = []

    const outcome = await machine.runLaunchWithFallback({
      botId: 'bot-orch',
      stage,
      initialTarget: stage.primary,
      antigravityInstances: () => ({
        work: { id: 'work', displayName: 'Work', enabled: true },
        'disabled-inst': { id: 'disabled-inst', displayName: 'Disabled', enabled: false },
        backup: { id: 'backup', displayName: 'Backup', enabled: true }
      }),
      launchAttempt: async ({ target, retryOf, attemptIndex }) => {
        seenTargets.push({ agent: target.agent, instance: target.harnessInstanceId, retryOf })
        if (attemptIndex === 0) {
          return {
            state: 'failed',
            dispatchId: 'ctx_1',
            taskId: 'task_1',
            lastError: 'HTTP 429 quota exceeded on instance work'
          }
        }
        if (attemptIndex === 1) {
          throw new Error('Failed to launch backup sandbox')
        }
        return { state: 'ready', dispatchId: 'ctx_3', taskId: 'task_1' }
      }
    })

    // Skipped disabled-inst, tried backup after 429, then fell back to claude on launch error.
    expect(seenTargets).toEqual([
      { agent: 'antigravity', instance: 'work', retryOf: undefined },
      { agent: 'antigravity', instance: 'backup', retryOf: 'ctx_1' },
      { agent: 'claude', instance: undefined, retryOf: 'ctx_1' }
    ])
    expect(outcome.finalTarget.agent).toBe('claude')
    expect(outcome.trail).toHaveLength(2)
    expect(outcome.trail[0]?.trigger).toBe('rate_limit')
    expect(outcome.trail[1]?.trigger).toBe('launch_error')
  })

  it('defers usageLimitWait while runtime 429 fallback launches, then waits once exhausted', async () => {
    const machine = new OrchestrationFallbackStateMachine()
    const stage = SAMPLE_ORCHESTRATION.stages[1]!
    const retrySpy = vi.fn(async () => ({ dispatchId: 'ctx_2', succeeded: true }))

    machine.registerDispatch('ctx_1', {
      botId: 'bot-orch',
      stage,
      taskId: 'task_1',
      currentTarget: stage.primary,
      cursor: 0,
      attemptedTargetKeys: new Set([
        JSON.stringify(['antigravity', 'work', null, 'gemini-3-pro', 'high'])
      ]),
      trail: [],
      getAntigravityInstances: () => ({
        backup: { id: 'backup', displayName: 'Backup', enabled: true }
      }),
      retryWithTarget: retrySpy
    })

    const memStore = BotItemsStore.open(':memory:')
    stores.push(memStore)
    const { uid } = memStore.add(
      {
        ownerBotId: 'bot-orch',
        chatId: 'home',
        source: { kind: 'home', title: null },
        title: 'Fix orchestration',
        status: 'working',
        links: [{ kind: 'dispatch', ref: 'ctx_1' }]
      },
      { kind: 'bot', botId: 'bot-orch', chatId: 'home' }
    )
    const remoteStore: BotItemUsageLimitStore = {
      workingDispatchItemUids: async () => memStore.workingDispatchItemUids(),
      viewRows: async (uids) => memStore.viewRows(uids),
      usageLimitWait: async (...args) => memStore.usageLimitWait(...args),
      usageLimitWaitUids: async () => memStore.usageLimitWaitUids()
    }
    const join = {
      readLinkedWorkers: async (_refs: readonly string[]) => new Map<string, WorkerRead>(),
      linkView: (link: BotItemLinkRecord): BotItemLinkView => ({
        kind: 'dispatch',
        ref: link.ref,
        latest: null,
        title: null,
        state: 'working',
        host: null,
        startedAt: null,
        settledAt: null,
        report: null,
        pr: null
      })
    }
    const cuts = new Map([
      ['sess-worker-1', { agent: 'antigravity', at: 1_700_000_060_000, auto: false }]
    ])

    // First pass: runtime 429 triggers fallback to backup instance -> item stays working (no wait).
    await moveItemsOnUsageLimits(
      remoteStore,
      join,
      () => 'sess-worker-1',
      cuts,
      () => {},
      async (dispatchId, cut) => {
        const res = await machine.handleRuntimeRateLimit(dispatchId, { reason: cut.agent })
        return res.handled
      }
    )
    expect(retrySpy).toHaveBeenCalledTimes(1)
    expect(memStore.get(uid)?.status).toBe('working')

    // Exhaust remaining fallback (claude), then verify exhaustion returns exhausted=true and item moves to waiting.
    const second = await machine.handleRuntimeRateLimit('ctx_2', { reason: '429' })
    expect(second.handled).toBe(true)
    const exhausted = await machine.handleRuntimeRateLimit('ctx_2', { reason: '429' })
    expect(exhausted).toEqual({ handled: false, exhausted: true })

    await moveItemsOnUsageLimits(
      remoteStore,
      join,
      () => 'sess-worker-1',
      cuts,
      () => {},
      async (dispatchId, cut) => {
        const res = await machine.handleRuntimeRateLimit(dispatchId, { reason: cut.agent })
        return res.handled
      }
    )
    expect(memStore.get(uid)?.status).toBe('waiting')
  })
})
