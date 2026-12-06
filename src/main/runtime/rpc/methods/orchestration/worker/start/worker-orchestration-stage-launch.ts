import type { z } from 'zod'
import type { OrchestrationTarget } from '../../../../../../../shared/bots/bot-orchestration'
import type { WorkerStartParams } from '../../../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import type { OrcaRuntimeService } from '../../../../../orca-runtime'
import {
  botOrchestrationFallbackStateMachine,
  formatOrchestrationFallbackAuditLine,
  observeWorkerStartReceiptFailure
} from '../../../../../../bots/bot-orchestration-fallback'
import { isPlainObjectRecord } from '../../../../../../bots/bot-orchestration-fallback-policy'
import {
  applyOrchestrationTargetToWorkerParams,
  resolveWorkerOrchestrationStage,
  type ResolvedWorkerOrchestrationStage
} from './worker-orchestration-stage'
import type { OrchestrationEntryCaller } from '../../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../../orchestration/orchestration-error'

type StartParams = z.infer<typeof WorkerStartParams>

export async function dispatchWorkerStartWithStage(args: {
  runtime: Pick<OrcaRuntimeService, 'requireStore' | 'bots'>
  callerSession?: OrchestrationEntryCaller
  startParams: StartParams
  hasFollowUp: boolean
  internalFallbackTarget?: OrchestrationTarget
  execute: (params: StartParams) => Promise<unknown>
  retryFallback: (params: StartParams, target: OrchestrationTarget) => Promise<unknown>
}): Promise<unknown> {
  const {
    runtime,
    callerSession,
    startParams,
    hasFollowUp,
    internalFallbackTarget,
    execute,
    retryFallback
  } = args
  if (startParams.origin !== undefined && startParams.on) {
    throw new OrchestrationError(
      'invalid_argument',
      "--item can't be combined with --on: worker-start --item starts workers on this computer, where the item is. No effects were applied.",
      { effectsApplied: false }
    )
  }
  const resolvedStage =
    !internalFallbackTarget && startParams.stage
      ? resolveWorkerOrchestrationStage({
          runtime,
          callerSession,
          params: startParams
        })
      : null
  const effectiveStartParams = internalFallbackTarget
    ? applyOrchestrationTargetToWorkerParams(startParams, internalFallbackTarget)
    : (resolvedStage?.params ?? startParams)
  if (!resolvedStage || hasFollowUp || effectiveStartParams.on) {
    return execute(effectiveStartParams)
  }
  return startWorkerWithOrchestrationStage({
    runtime,
    resolvedStage,
    baseParams: effectiveStartParams,
    execute,
    retryFallback
  })
}

export async function startWorkerWithOrchestrationStage(args: {
  runtime: Pick<OrcaRuntimeService, 'requireStore'>
  resolvedStage: ResolvedWorkerOrchestrationStage
  baseParams: StartParams
  execute: (params: StartParams) => Promise<unknown>
  retryFallback: (params: StartParams, target: OrchestrationTarget) => Promise<unknown>
}): Promise<unknown> {
  const { runtime, resolvedStage, baseParams, execute, retryFallback } = args
  const { result, finalTarget, cursor, attemptedTargetKeys, trail } =
    await botOrchestrationFallbackStateMachine.runLaunchWithFallback({
      botId: resolvedStage.bot.id,
      stage: resolvedStage.stage,
      initialTarget: resolvedStage.target,
      antigravityInstances: () => runtime.requireStore().getSettings().antigravityInstances,
      launchAttempt: async ({ target, retryOf, taskId, attemptIndex }) => {
        const nextParams =
          attemptIndex === 0
            ? baseParams
            : {
                ...baseParams,
                ...(taskId && retryOf ? { task: taskId, retryOf, spec: undefined } : {})
              }
        return execute(applyOrchestrationTargetToWorkerParams(nextParams, target))
      },
      onFallbackEvent: (event) => {
        console.info(`[bots] ${formatOrchestrationFallbackAuditLine(event)}`)
      }
    })
  const failure = observeWorkerStartReceiptFailure(result)
  const record = isPlainObjectRecord(result) ? result : null
  const dispatchId = typeof record?.dispatchId === 'string' ? record.dispatchId : undefined
  const taskId = typeof record?.taskId === 'string' ? record.taskId : undefined
  const runId = typeof record?.runId === 'string' ? record.runId : undefined
  if (!failure.failed && dispatchId && taskId) {
    botOrchestrationFallbackStateMachine.registerDispatch(dispatchId, {
      botId: resolvedStage.bot.id,
      stage: resolvedStage.stage,
      taskId,
      runId,
      currentTarget: finalTarget,
      cursor,
      attemptedTargetKeys,
      trail: [...trail],
      getAntigravityInstances: () => runtime.requireStore().getSettings().antigravityInstances,
      retryWithTarget: async ({ fromDispatchId, taskId: retryTaskId, target, attempt }) => {
        console.info(`[bots] ${formatOrchestrationFallbackAuditLine(attempt)}`)
        const retryResult = await retryFallback(
          {
            ...baseParams,
            spec: undefined,
            task: retryTaskId,
            retryOf: fromDispatchId,
            stage: undefined
          },
          target
        )
        const retryFailure = observeWorkerStartReceiptFailure(retryResult)
        const retryRecord = isPlainObjectRecord(retryResult) ? retryResult : null
        const nextDispatchId =
          typeof retryRecord?.dispatchId === 'string' ? retryRecord.dispatchId : undefined
        return { dispatchId: nextDispatchId, succeeded: !retryFailure.failed }
      }
    })
  }
  if (record) {
    return {
      ...record,
      orchestrationStage: {
        id: resolvedStage.stage.id,
        label: resolvedStage.stage.label,
        target: finalTarget,
        ...(trail.length > 0 ? { fallbackAttempts: trail } : {})
      }
    }
  }
  return result
}
