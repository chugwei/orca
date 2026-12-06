import { toOptionalAntigravityInstanceId } from '../agent-accounts/antigravity/antigravity-instance-types'
import type { BotAgent } from './bot-agents'
import {
  BOT_ORCHESTRATION_MAX_FALLBACKS,
  normalizeOrchestrationTarget,
  type BotOrchestration,
  type OrchestrationFallbackRule,
  type OrchestrationTarget
} from './bot-orchestration'

export const BOT_ORCHESTRATION_PRESET_IDS = [
  'solo-default',
  'plan-code-review',
  'antigravity-multi-instance-pool'
] as const

export type BotOrchestrationPresetId = (typeof BOT_ORCHESTRATION_PRESET_IDS)[number]

type TranslatePreset = (key: string, defaultValue: string) => string

const fallbackTranslate: TranslatePreset = (_key, defaultValue) => defaultValue

export function buildBotOrchestrationPreset(
  presetId: BotOrchestrationPresetId,
  context: {
    agent: BotAgent
    harnessInstanceId?: string
    model?: string
    effort?: string
    antigravityInstanceIds?: readonly string[]
  },
  t: TranslatePreset = fallbackTranslate
): BotOrchestration {
  const baseTarget = normalizeOrchestrationTarget({
    agent: context.agent,
    harnessInstanceId: context.harnessInstanceId,
    model: context.model,
    effort: context.effort
  })
  if (presetId === 'solo-default') {
    return {
      version: 1,
      enabled: true,
      stages: [
        {
          id: 'coordinator',
          role: 'coordinator',
          label: t('settings.bots.orchestration.presetStageCoordinator', 'Coordinator'),
          description: t(
            'settings.bots.orchestration.presetStageCoordinatorDesc',
            'Handles requests, breaks down work, and reviews worker updates.'
          ),
          enabled: true,
          executionKind: 'coordinator',
          primary: baseTarget,
          fallbacks: []
        },
        {
          id: 'worker',
          role: 'coder',
          label: t('settings.bots.orchestration.presetStageWorker', 'Worker'),
          description: t(
            'settings.bots.orchestration.presetStageWorkerDesc',
            'Default worker for repository investigation and code changes.'
          ),
          enabled: true,
          executionKind: 'worker',
          primary: baseTarget,
          fallbacks: []
        }
      ]
    }
  }
  if (presetId === 'plan-code-review') {
    return {
      version: 1,
      enabled: true,
      stages: [
        {
          id: 'planner',
          role: 'planner',
          label: t('settings.bots.orchestration.presetStagePlanner', 'Planner'),
          description: t(
            'settings.bots.orchestration.presetStagePlannerDesc',
            'Triages asks, scopes requirements, and delegates stages.'
          ),
          enabled: true,
          executionKind: 'coordinator',
          primary: baseTarget,
          fallbacks: []
        },
        {
          id: 'coder',
          role: 'coder',
          label: t('settings.bots.orchestration.presetStageCoder', 'Coder'),
          description: t(
            'settings.bots.orchestration.presetStageCoderDesc',
            'Implements changes and runs targeted checks in an isolated worktree.'
          ),
          enabled: true,
          executionKind: 'worker',
          primary: baseTarget,
          fallbacks: []
        },
        {
          id: 'reviewer',
          role: 'reviewer',
          label: t('settings.bots.orchestration.presetStageReviewer', 'Reviewer'),
          description: t(
            'settings.bots.orchestration.presetStageReviewerDesc',
            'Reviews diffs, verifies edge cases, and reports concrete findings.'
          ),
          enabled: true,
          executionKind: 'worker',
          primary: baseTarget,
          fallbacks: []
        }
      ]
    }
  }
  // antigravity-multi-instance-pool: rotate across default + configured Antigravity instances on 429/quota.
  const customInstances = (context.antigravityInstanceIds ?? [])
    .map((id) => toOptionalAntigravityInstanceId(id))
    .filter((id): id is string => Boolean(id))
  const uniqueCustom = [...new Set(customInstances)]
  const primaryInstance =
    context.agent === 'antigravity'
      ? toOptionalAntigravityInstanceId(context.harnessInstanceId)
      : undefined
  const poolTargets: OrchestrationTarget[] = [
    normalizeOrchestrationTarget({
      agent: 'antigravity',
      ...(primaryInstance ? { harnessInstanceId: primaryInstance } : {}),
      ...(context.agent === 'antigravity' && context.model ? { model: context.model } : {}),
      ...(context.agent === 'antigravity' && context.effort ? { effort: context.effort } : {})
    })
  ]
  if (primaryInstance) {
    poolTargets.push(
      normalizeOrchestrationTarget({
        agent: 'antigravity',
        ...(context.agent === 'antigravity' && context.model ? { model: context.model } : {}),
        ...(context.agent === 'antigravity' && context.effort ? { effort: context.effort } : {})
      })
    )
  }
  for (const instanceId of uniqueCustom) {
    if (instanceId === primaryInstance) {
      continue
    }
    poolTargets.push(
      normalizeOrchestrationTarget({
        agent: 'antigravity',
        harnessInstanceId: instanceId,
        ...(context.agent === 'antigravity' && context.model ? { model: context.model } : {}),
        ...(context.agent === 'antigravity' && context.effort ? { effort: context.effort } : {})
      })
    )
  }
  const [primaryPoolTarget, ...fallbackTargets] = poolTargets
  const fallbackRules: OrchestrationFallbackRule[] = fallbackTargets
    .slice(0, BOT_ORCHESTRATION_MAX_FALLBACKS)
    .map((target, index) => ({
      id: `fallback-${index + 1}`,
      on: ['rate_limit', 'launch_error'],
      target
    }))
  return {
    version: 1,
    enabled: true,
    stages: [
      {
        id: 'coordinator',
        role: 'coordinator',
        label: t('settings.bots.orchestration.presetStageCoordinator', 'Coordinator'),
        description: t(
          'settings.bots.orchestration.presetStagePoolCoordinatorDesc',
          'Coordinates tasks and routes code execution across the Antigravity pool.'
        ),
        enabled: true,
        executionKind: 'coordinator',
        primary: primaryPoolTarget,
        fallbacks: fallbackRules
      },
      {
        id: 'coder',
        role: 'coder',
        label: t('settings.bots.orchestration.presetStageCoder', 'Coder'),
        description: t(
          'settings.bots.orchestration.presetStagePoolCoderDesc',
          'Executes code tasks with automatic 429 failover across Antigravity instances.'
        ),
        enabled: true,
        executionKind: 'worker',
        primary: primaryPoolTarget,
        fallbacks: fallbackRules
      }
    ]
  }
}
