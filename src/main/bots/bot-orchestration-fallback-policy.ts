import { antigravityQuotaFailure } from '../acp/acp-dialects/antigravity-quota-notice'
import type { AntigravityInstanceConfig } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { toOptionalAntigravityInstanceId } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  formatOrchestrationTargetLabel,
  matchingOrchestrationFallbacks,
  normalizeOrchestrationTarget,
  orchestrationTargetKey,
  type OrchestrationFallbackRule,
  type OrchestrationFallbackTrigger,
  type OrchestrationStage,
  type OrchestrationTarget
} from '../../shared/bots/bot-orchestration'

export type OrchestrationFallbackAttempt = {
  ruleId: string
  trigger: OrchestrationFallbackTrigger
  reason: string
  fromTarget: OrchestrationTarget
  toTarget: OrchestrationTarget
  fromDispatchId?: string
  toDispatchId?: string
  attemptIndex: number
  at: number
}

export type OrchestrationFallbackTrailEvent = OrchestrationFallbackAttempt & {
  botId: string
  stageId: string
  taskId?: string
}

export type StageLaunchFailureObservation = {
  failed: boolean
  reason: string
  failedStage?: string
  dispatchId?: string
  taskId?: string
}

const RATE_LIMIT_PATTERNS = [
  /\b429\b/,
  /too many requests/i,
  /rate[- ]?limit/i,
  /quota (?:reached|exceeded|exhausted|limit)/i,
  /resource[_\s-]?exhausted/i,
  /usage limit/i,
  /capacity on this model/i
]

const TIMEOUT_PATTERNS = [
  /\btimeout\b/i,
  /timed out/i,
  /\bETIMEDOUT\b/i,
  /deadline exceeded/i,
  /turn_start_unobserved/i
]

export function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  if (error instanceof Error) {
    return error.message
  }
  if (isPlainObjectRecord(error) && typeof error.message === 'string') {
    return error.message
  }
  return ''
}

export function classifyWorkerFailureTrigger(input: {
  error?: unknown
  failedStage?: string
  stopReason?: string
  usageLimit?: unknown
  message?: string
  now?: number
}): OrchestrationFallbackTrigger {
  if (input.stopReason === 'rate_limit' || input.usageLimit !== undefined) {
    return 'rate_limit'
  }
  const text = [input.message, extractErrorMessage(input.error), input.failedStage]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' ')
  if (text) {
    if (antigravityQuotaFailure(text, input.now ?? Date.now())) {
      return 'rate_limit'
    }
    if (RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(text))) {
      return 'rate_limit'
    }
    if (TIMEOUT_PATTERNS.some((pattern) => pattern.test(text))) {
      return 'timeout'
    }
  }
  if (input.failedStage === 'agent_readiness' || input.failedStage === 'turn_observation') {
    return 'timeout'
  }
  return 'launch_error'
}

export function selectNextOrchestrationFallback(args: {
  stage: OrchestrationStage
  trigger: OrchestrationFallbackTrigger
  attemptedTargetKeys: ReadonlySet<string>
  cursor?: number
  antigravityInstances?: Readonly<Record<string, AntigravityInstanceConfig>>
}): {
  rule: OrchestrationFallbackRule
  target: OrchestrationTarget
  nextCursor: number
} | null {
  const startIndex = Math.max(0, args.cursor ?? 0)
  const matching = new Set(
    matchingOrchestrationFallbacks(args.stage, args.trigger).map((r) => r.id)
  )
  for (let index = startIndex; index < args.stage.fallbacks.length; index += 1) {
    const rule = args.stage.fallbacks[index]
    if (!rule || !matching.has(rule.id)) {
      continue
    }
    const target = normalizeOrchestrationTarget(rule.target)
    const key = orchestrationTargetKey(target)
    if (args.attemptedTargetKeys.has(key)) {
      continue
    }
    if (target.agent === 'antigravity' && target.harnessInstanceId && args.antigravityInstances) {
      const instanceId = toOptionalAntigravityInstanceId(target.harnessInstanceId)
      if (instanceId) {
        const configured = args.antigravityInstances[instanceId]
        if (!configured || !configured.enabled) {
          continue
        }
      }
    }
    return { rule, target, nextCursor: index + 1 }
  }
  return null
}

export function formatOrchestrationFallbackAuditLine(
  event: OrchestrationFallbackTrailEvent
): string {
  return `Orchestration fallback [${event.stageId}] (${event.trigger}): ${formatOrchestrationTargetLabel(event.fromTarget)} -> ${formatOrchestrationTargetLabel(event.toTarget)} (${event.reason})`
}

export function observeWorkerStartReceiptFailure(receipt: unknown): StageLaunchFailureObservation {
  if (!isPlainObjectRecord(receipt)) {
    return { failed: false, reason: '' }
  }
  const state = typeof receipt.state === 'string' ? receipt.state : ''
  if (state !== 'failed' && state !== 'outcome_unknown') {
    return { failed: false, reason: '' }
  }
  const reason =
    (typeof receipt.lastError === 'string' && receipt.lastError.trim()) ||
    (typeof receipt.error === 'string' && receipt.error.trim()) ||
    `worker start ended in state "${state}"`
  return {
    failed: true,
    reason,
    failedStage:
      typeof receipt.failedStage === 'string'
        ? receipt.failedStage
        : typeof receipt.stage === 'string'
          ? receipt.stage
          : undefined,
    dispatchId: typeof receipt.dispatchId === 'string' ? receipt.dispatchId : undefined,
    taskId: typeof receipt.taskId === 'string' ? receipt.taskId : undefined
  }
}
