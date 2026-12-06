import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  AntigravityInstanceIdSchema,
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  toOptionalAntigravityInstanceId
} from '../agent-accounts/antigravity/antigravity-instance-types'
import { BOT_AGENTS } from './bot-agents'

export const ORCHESTRATION_FALLBACK_TRIGGERS = [
  'rate_limit',
  'launch_error',
  'timeout',
  'any'
] as const

export type OrchestrationFallbackTrigger = (typeof ORCHESTRATION_FALLBACK_TRIGGERS)[number]

export const ORCHESTRATION_STAGE_EXECUTION_KINDS = ['coordinator', 'worker'] as const

export type OrchestrationStageExecutionKind = (typeof ORCHESTRATION_STAGE_EXECUTION_KINDS)[number]

export const ORCHESTRATION_STAGE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

export const BOT_ORCHESTRATION_MAX_STAGES = 16
export const BOT_ORCHESTRATION_MAX_FALLBACKS = 8

const NonEmptyTrimmedString = (max: number) =>
  lazyZodSchema(() =>
    z
      .string()
      .trim()
      .min(1)
      .max(max)
      .refine((value) => !value.includes('\0'), 'Null bytes are not allowed')
  )

export const OrchestrationTargetSchema = lazyZodSchema(() =>
  z
    .object({
      agent: z.enum(BOT_AGENTS),
      /** Selected isolated Antigravity harness instance; absent means default host instance. */
      harnessInstanceId: AntigravityInstanceIdSchema.optional(),
      /** Optional account/profile identifier for providers that support per-account routing. */
      accountId: NonEmptyTrimmedString(255).optional(),
      model: NonEmptyTrimmedString(512).optional(),
      effort: NonEmptyTrimmedString(64).optional()
    })
    .strict()
)

export type OrchestrationTarget = z.infer<typeof OrchestrationTargetSchema>

export const OrchestrationFallbackRuleSchema = lazyZodSchema(() =>
  z
    .object({
      id: NonEmptyTrimmedString(64),
      on: z.array(z.enum(ORCHESTRATION_FALLBACK_TRIGGERS)).min(1).max(4),
      target: OrchestrationTargetSchema
    })
    .strict()
)

export type OrchestrationFallbackRule = z.infer<typeof OrchestrationFallbackRuleSchema>

export const OrchestrationStageSchema = lazyZodSchema(() =>
  z
    .object({
      id: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .regex(
          ORCHESTRATION_STAGE_ID_PATTERN,
          'Stage ID must start with a letter or number and use only letters, numbers, "-" or "_"'
        ),
      role: NonEmptyTrimmedString(64),
      label: NonEmptyTrimmedString(80),
      description: z.string().trim().max(400).optional(),
      enabled: z.boolean().default(true),
      executionKind: z.enum(ORCHESTRATION_STAGE_EXECUTION_KINDS).default('worker'),
      primary: OrchestrationTargetSchema,
      fallbacks: z
        .array(OrchestrationFallbackRuleSchema)
        .max(BOT_ORCHESTRATION_MAX_FALLBACKS)
        .default([])
    })
    .strict()
)

export type OrchestrationStage = z.infer<typeof OrchestrationStageSchema>

function hasUniqueStageIds(stages: readonly OrchestrationStage[]): boolean {
  const seen = new Set<string>()
  for (const stage of stages) {
    const key = stage.id.toLowerCase()
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
  }
  return true
}

export const BotOrchestrationSchema = lazyZodSchema(() =>
  z
    .object({
      version: z.literal(1),
      enabled: z.boolean(),
      stages: z
        .array(OrchestrationStageSchema)
        .max(BOT_ORCHESTRATION_MAX_STAGES)
        .refine(hasUniqueStageIds, 'Duplicate stage ID')
    })
    .strict()
)

export type BotOrchestration = z.infer<typeof BotOrchestrationSchema>

export type BotOrchestrationSummaryStage = {
  id: string
  role: string
  label: string
  enabled: boolean
  executionKind: OrchestrationStageExecutionKind
  primary: OrchestrationTarget
  fallbackCount: number
}

export type BotOrchestrationSummary = {
  version: 1
  enabled: boolean
  stages: BotOrchestrationSummaryStage[]
}

export function isOrchestrationFallbackTrigger(
  value: string
): value is OrchestrationFallbackTrigger {
  return ORCHESTRATION_FALLBACK_TRIGGERS.some((item) => item === value)
}

export function sanitizeOrchestrationStageId(raw: string, fallback = 'stage'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/g, '')
    .replace(/-+$/g, '')
    .slice(0, 64)
  return cleaned || fallback
}

export function nextUniqueOrchestrationStageId(
  existing: readonly Pick<OrchestrationStage, 'id'>[],
  baseId: string
): string {
  const normalizedBase = sanitizeOrchestrationStageId(baseId)
  const used = new Set(existing.map((stage) => stage.id.toLowerCase()))
  if (!used.has(normalizedBase)) {
    return normalizedBase
  }
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${normalizedBase.slice(0, 58)}-${index}`
    if (!used.has(candidate)) {
      return candidate
    }
  }
  return `${normalizedBase.slice(0, 54)}-${Date.now().toString(36)}`
}

export function normalizeOrchestrationTarget(target: OrchestrationTarget): OrchestrationTarget {
  const harnessInstanceId =
    target.agent === 'antigravity'
      ? toOptionalAntigravityInstanceId(target.harnessInstanceId)
      : undefined
  const accountId = target.accountId?.trim() || undefined
  const model = target.model?.trim() || undefined
  const effort = target.effort?.trim() || undefined
  return {
    agent: target.agent,
    ...(harnessInstanceId ? { harnessInstanceId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {})
  }
}

export function orchestrationTargetKey(target: OrchestrationTarget): string {
  const normalized = normalizeOrchestrationTarget(target)
  return JSON.stringify([
    normalized.agent,
    normalized.harnessInstanceId ?? DEFAULT_ANTIGRAVITY_INSTANCE_ID,
    normalized.accountId ?? null,
    normalized.model ?? null,
    normalized.effort ?? null
  ])
}

export function formatOrchestrationTargetLabel(target: OrchestrationTarget): string {
  const normalized = normalizeOrchestrationTarget(target)
  const parts: string[] = [
    normalized.agent === 'antigravity' && normalized.harnessInstanceId
      ? `antigravity:${normalized.harnessInstanceId}`
      : normalized.agent
  ]
  if (normalized.accountId) {
    parts.push(`account=${normalized.accountId}`)
  }
  if (normalized.model) {
    parts.push(normalized.model)
  }
  if (normalized.effort) {
    parts.push(`effort=${normalized.effort}`)
  }
  return parts.join(' · ')
}

export function enabledOrchestrationStages(
  orchestration: BotOrchestration | undefined
): OrchestrationStage[] {
  if (!orchestration?.enabled) {
    return []
  }
  return orchestration.stages.filter((stage) => stage.enabled)
}

export function findCoordinatorOrchestrationStage(
  orchestration: BotOrchestration | undefined
): OrchestrationStage | null {
  return (
    enabledOrchestrationStages(orchestration).find(
      (stage) => stage.executionKind === 'coordinator'
    ) ?? null
  )
}

export function findWorkerOrchestrationStage(
  orchestration: BotOrchestration | undefined,
  stageSelector: string
): OrchestrationStage | null {
  const needle = stageSelector.trim().toLowerCase()
  if (!needle) {
    return null
  }
  const workerStages = enabledOrchestrationStages(orchestration).filter(
    (stage) => stage.executionKind === 'worker'
  )
  return (
    workerStages.find((stage) => stage.id.toLowerCase() === needle) ??
    workerStages.find((stage) => stage.role.toLowerCase() === needle) ??
    null
  )
}

export function matchingOrchestrationFallbacks(
  stage: Pick<OrchestrationStage, 'fallbacks'>,
  trigger: OrchestrationFallbackTrigger
): OrchestrationFallbackRule[] {
  return stage.fallbacks.filter((rule) => rule.on.includes('any') || rule.on.includes(trigger))
}

export function summarizeBotOrchestrationForBotJson(
  orchestration: BotOrchestration
): BotOrchestrationSummary {
  return {
    version: orchestration.version,
    enabled: orchestration.enabled,
    stages: orchestration.stages.map((stage) => ({
      id: stage.id,
      role: stage.role,
      label: stage.label,
      enabled: stage.enabled,
      executionKind: stage.executionKind,
      primary: normalizeOrchestrationTarget(stage.primary),
      fallbackCount: stage.fallbacks.length
    }))
  }
}

export function botOrchestrationFingerprint(orchestration: BotOrchestration | undefined): string {
  if (!orchestration?.enabled) {
    return 'disabled'
  }
  return JSON.stringify({
    version: orchestration.version,
    enabled: orchestration.enabled,
    stages: orchestration.stages.map((stage) => ({
      id: stage.id,
      role: stage.role,
      label: stage.label,
      description: stage.description ?? null,
      enabled: stage.enabled,
      executionKind: stage.executionKind,
      primary: normalizeOrchestrationTarget(stage.primary),
      fallbacks: stage.fallbacks.map((rule) => ({
        id: rule.id,
        on: [...rule.on].sort(),
        target: normalizeOrchestrationTarget(rule.target)
      }))
    }))
  })
}
