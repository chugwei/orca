import type { Bot } from '../../../../../../../shared/bot-types'
import {
  enabledOrchestrationStages,
  findWorkerOrchestrationStage,
  normalizeOrchestrationTarget,
  type OrchestrationStage,
  type OrchestrationTarget
} from '../../../../../../../shared/bots/bot-orchestration'
import { botOfHomeWorkspace } from '../../../../../../../shared/bots/bot-homes'
import { toOptionalAntigravityInstanceId } from '../../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { OrcaRuntimeService } from '../../../../../orca-runtime'
import type { OrchestrationEntryCaller } from '../../../../../orchestration/addressing/orchestration-caller-identity'
import { readAgentSessionRecordStore } from '../../../../../orchestration/addressing/session-lineage/structured-session-lineage'

export type WorkerOrchestrationSessionRecordReader = {
  getRecord: (sessionId: string) => { location: { workspaceId: string } } | null
}
import { OrchestrationError } from '../../../../../orchestration/orchestration-error'
import type { WorkerStartInput } from './worker-start-input'

export type ResolvedWorkerOrchestrationStage = {
  bot: Bot
  stage: OrchestrationStage
  target: OrchestrationTarget
  params: WorkerStartInput
}

export function applyOrchestrationTargetToWorkerParams<
  T extends Pick<WorkerStartInput, 'agent' | 'instance' | 'accountId' | 'model' | 'effort'>
>(params: T, target: OrchestrationTarget): T {
  const normalized = normalizeOrchestrationTarget(target)
  const instance =
    normalized.agent === 'antigravity'
      ? toOptionalAntigravityInstanceId(normalized.harnessInstanceId)
      : undefined
  return {
    ...params,
    agent: normalized.agent,
    instance,
    accountId: normalized.accountId,
    model: normalized.model,
    effort: normalized.effort
  }
}

export function resolveCallingBotForOrchestration(args: {
  bots: readonly Bot[]
  callerSession?: OrchestrationEntryCaller
  records?: WorkerOrchestrationSessionRecordReader | null
}): Bot | null {
  const { bots, callerSession } = args
  if (!callerSession || callerSession.kind === 'peer') {
    return null
  }
  const directWorkspace = callerSession.workspaceId
  if (directWorkspace) {
    const matched = botOfHomeWorkspace(bots, directWorkspace)
    if (matched) {
      return matched
    }
  }
  const records = args.records ?? readAgentSessionRecordStore()
  const record = records?.getRecord(callerSession.sessionId)
  if (!record) {
    return null
  }
  return botOfHomeWorkspace(bots, record.location.workspaceId)
}

export function resolveWorkerOrchestrationStage(args: {
  runtime: Pick<OrcaRuntimeService, 'bots'>
  callerSession?: OrchestrationEntryCaller
  params: WorkerStartInput
  records?: WorkerOrchestrationSessionRecordReader | null
}): ResolvedWorkerOrchestrationStage | null {
  const requestedStage = args.params.stage?.trim()
  if (!requestedStage) {
    return null
  }
  const bot = resolveCallingBotForOrchestration({
    bots: args.runtime.bots.list(),
    callerSession: args.callerSession,
    records: args.records
  })
  if (!bot) {
    throw new OrchestrationError(
      'invalid_argument',
      `--stage "${requestedStage}" can only be used from a bot session with orchestration configured. No effects were applied.`,
      { effectsApplied: false }
    )
  }
  if (!bot.orchestration?.enabled) {
    throw new OrchestrationError(
      'invalid_argument',
      `Bot "${bot.name}" does not have orchestration enabled for --stage "${requestedStage}". No effects were applied.`,
      { effectsApplied: false }
    )
  }
  const stage = findWorkerOrchestrationStage(bot.orchestration, requestedStage)
  if (!stage) {
    const available = enabledOrchestrationStages(bot.orchestration)
      .filter((entry) => entry.executionKind === 'worker')
      .map((entry) => entry.id)
    const hint = available.length
      ? ` Available worker stages: ${available.join(', ')}.`
      : ' No worker stages are enabled.'
    throw new OrchestrationError(
      'invalid_argument',
      `Unknown orchestration stage "${requestedStage}" for bot "${bot.name}".${hint} No effects were applied.`,
      { effectsApplied: false }
    )
  }
  const target = normalizeOrchestrationTarget(stage.primary)
  return {
    bot,
    stage,
    target,
    params: applyOrchestrationTargetToWorkerParams(args.params, target)
  }
}
