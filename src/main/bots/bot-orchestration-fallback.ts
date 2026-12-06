import type { AntigravityInstanceConfig } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  normalizeOrchestrationTarget,
  orchestrationTargetKey,
  type OrchestrationStage,
  type OrchestrationTarget
} from '../../shared/bots/bot-orchestration'
import {
  classifyWorkerFailureTrigger,
  extractErrorMessage,
  formatOrchestrationFallbackAuditLine,
  observeWorkerStartReceiptFailure,
  selectNextOrchestrationFallback,
  type OrchestrationFallbackAttempt,
  type OrchestrationFallbackTrailEvent
} from './bot-orchestration-fallback-policy'

export {
  classifyWorkerFailureTrigger,
  formatOrchestrationFallbackAuditLine,
  observeWorkerStartReceiptFailure,
  selectNextOrchestrationFallback,
  type OrchestrationFallbackAttempt,
  type OrchestrationFallbackTrailEvent
}

export type RegisteredStageDispatch = {
  botId: string
  stage: OrchestrationStage
  taskId: string
  runId?: string
  currentTarget: OrchestrationTarget
  cursor: number
  attemptedTargetKeys: Set<string>
  trail: OrchestrationFallbackTrailEvent[]
  getAntigravityInstances?: () => Readonly<Record<string, AntigravityInstanceConfig>> | undefined
  retryWithTarget: (input: {
    fromDispatchId: string
    taskId: string
    target: OrchestrationTarget
    attempt: OrchestrationFallbackTrailEvent
  }) => Promise<{ dispatchId?: string; succeeded: boolean }>
}

export class OrchestrationFallbackStateMachine {
  private readonly liveDispatches = new Map<string, RegisteredStageDispatch>()
  private readonly inFlight = new Set<string>()
  private readonly recentEvents: OrchestrationFallbackTrailEvent[] = []
  private readonly listeners = new Set<(event: OrchestrationFallbackTrailEvent) => void>()

  subscribe(listener: (event: OrchestrationFallbackTrailEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  recordEvent(event: OrchestrationFallbackTrailEvent): void {
    this.recentEvents.push(event)
    if (this.recentEvents.length > 200) {
      this.recentEvents.splice(0, this.recentEvents.length - 200)
    }
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // Observers never break failover transitions.
      }
    }
  }

  events(): readonly OrchestrationFallbackTrailEvent[] {
    return this.recentEvents
  }

  registerDispatch(dispatchId: string, entry: RegisteredStageDispatch): void {
    this.liveDispatches.set(dispatchId, entry)
    if (this.liveDispatches.size > 500) {
      const oldest = this.liveDispatches.keys().next().value
      if (oldest) {
        this.liveDispatches.delete(oldest)
      }
    }
  }

  getDispatch(dispatchId: string): RegisteredStageDispatch | undefined {
    return this.liveDispatches.get(dispatchId)
  }

  unregisterDispatch(dispatchId: string): void {
    this.liveDispatches.delete(dispatchId)
  }

  hasLiveDispatches(): boolean {
    return this.liveDispatches.size > 0
  }

  async runLaunchWithFallback<T>(args: {
    botId: string
    stage: OrchestrationStage
    initialTarget: OrchestrationTarget
    antigravityInstances?: () => Readonly<Record<string, AntigravityInstanceConfig>> | undefined
    launchAttempt: (attempt: {
      target: OrchestrationTarget
      retryOf?: string
      taskId?: string
      attemptIndex: number
    }) => Promise<T>
    onFallbackEvent?: (event: OrchestrationFallbackTrailEvent) => void
  }): Promise<{
    result: T
    finalTarget: OrchestrationTarget
    cursor: number
    attemptedTargetKeys: Set<string>
    trail: OrchestrationFallbackTrailEvent[]
  }> {
    let currentTarget = normalizeOrchestrationTarget(args.initialTarget)
    const attemptedTargetKeys = new Set<string>([orchestrationTargetKey(currentTarget)])
    let cursor = 0
    let retryOf: string | undefined
    let taskId: string | undefined
    const trail: OrchestrationFallbackTrailEvent[] = []

    for (let attemptIndex = 0; attemptIndex <= args.stage.fallbacks.length; attemptIndex += 1) {
      try {
        const result = await args.launchAttempt({
          target: currentTarget,
          retryOf,
          taskId,
          attemptIndex
        })
        const failure = observeWorkerStartReceiptFailure(result)
        if (!failure.failed) {
          return { result, finalTarget: currentTarget, cursor, attemptedTargetKeys, trail }
        }
        const trigger = classifyWorkerFailureTrigger({
          message: failure.reason,
          failedStage: failure.failedStage
        })
        const next = selectNextOrchestrationFallback({
          stage: args.stage,
          trigger,
          attemptedTargetKeys,
          cursor,
          antigravityInstances: args.antigravityInstances?.()
        })
        if (!next) {
          return { result, finalTarget: currentTarget, cursor, attemptedTargetKeys, trail }
        }
        const event: OrchestrationFallbackTrailEvent = {
          botId: args.botId,
          stageId: args.stage.id,
          taskId: failure.taskId ?? taskId,
          ruleId: next.rule.id,
          trigger,
          reason: failure.reason,
          fromTarget: currentTarget,
          toTarget: next.target,
          fromDispatchId: failure.dispatchId,
          attemptIndex: trail.length + 1,
          at: Date.now()
        }
        trail.push(event)
        this.recordEvent(event)
        args.onFallbackEvent?.(event)
        cursor = next.nextCursor
        currentTarget = next.target
        attemptedTargetKeys.add(orchestrationTargetKey(next.target))
        if (failure.dispatchId && failure.taskId) {
          retryOf = failure.dispatchId
          taskId = failure.taskId
        }
      } catch (error) {
        const trigger = classifyWorkerFailureTrigger({ error })
        const next = selectNextOrchestrationFallback({
          stage: args.stage,
          trigger,
          attemptedTargetKeys,
          cursor,
          antigravityInstances: args.antigravityInstances?.()
        })
        if (!next) {
          throw error
        }
        const event: OrchestrationFallbackTrailEvent = {
          botId: args.botId,
          stageId: args.stage.id,
          taskId,
          ruleId: next.rule.id,
          trigger,
          reason: extractErrorMessage(error) || String(error),
          fromTarget: currentTarget,
          toTarget: next.target,
          fromDispatchId: retryOf,
          attemptIndex: trail.length + 1,
          at: Date.now()
        }
        trail.push(event)
        this.recordEvent(event)
        args.onFallbackEvent?.(event)
        cursor = next.nextCursor
        currentTarget = next.target
        attemptedTargetKeys.add(orchestrationTargetKey(next.target))
      }
    }
    throw new Error(
      `Orchestration fallback loop exhausted unexpectedly for stage "${args.stage.id}".`
    )
  }

  async handleRuntimeRateLimit(
    dispatchId: string,
    input: {
      reason: string
      antigravityInstances?: Readonly<Record<string, AntigravityInstanceConfig>>
    }
  ): Promise<{
    handled: boolean
    exhausted: boolean
    attempt?: OrchestrationFallbackTrailEvent
    nextDispatchId?: string
  }> {
    const entry = this.liveDispatches.get(dispatchId)
    if (!entry) {
      return { handled: false, exhausted: false }
    }
    if (this.inFlight.has(dispatchId)) {
      return { handled: true, exhausted: false }
    }
    const next = selectNextOrchestrationFallback({
      stage: entry.stage,
      trigger: 'rate_limit',
      attemptedTargetKeys: entry.attemptedTargetKeys,
      cursor: entry.cursor,
      antigravityInstances: input.antigravityInstances ?? entry.getAntigravityInstances?.()
    })
    if (!next) {
      return { handled: false, exhausted: true }
    }
    this.inFlight.add(dispatchId)
    try {
      const attempt: OrchestrationFallbackTrailEvent = {
        botId: entry.botId,
        stageId: entry.stage.id,
        taskId: entry.taskId,
        ruleId: next.rule.id,
        trigger: 'rate_limit',
        reason: input.reason,
        fromTarget: entry.currentTarget,
        toTarget: next.target,
        fromDispatchId: dispatchId,
        attemptIndex: entry.trail.length + 1,
        at: Date.now()
      }
      entry.cursor = next.nextCursor
      entry.attemptedTargetKeys.add(orchestrationTargetKey(next.target))
      const launched = await entry.retryWithTarget({
        fromDispatchId: dispatchId,
        taskId: entry.taskId,
        target: next.target,
        attempt
      })
      if (!launched.succeeded) {
        return { handled: false, exhausted: false }
      }
      const recorded: OrchestrationFallbackTrailEvent = {
        ...attempt,
        ...(launched.dispatchId ? { toDispatchId: launched.dispatchId } : {})
      }
      entry.trail.push(recorded)
      this.recordEvent(recorded)
      this.liveDispatches.delete(dispatchId)
      if (launched.dispatchId) {
        this.registerDispatch(launched.dispatchId, {
          ...entry,
          currentTarget: next.target
        })
      }
      return {
        handled: true,
        exhausted: false,
        attempt: recorded,
        nextDispatchId: launched.dispatchId
      }
    } finally {
      this.inFlight.delete(dispatchId)
    }
  }
}

export const botOrchestrationFallbackStateMachine = new OrchestrationFallbackStateMachine()

export async function tryBotOrchestrationRuntimeRateLimitFallback(
  dispatchId: string,
  agent: string
): Promise<boolean> {
  const outcome = await botOrchestrationFallbackStateMachine.handleRuntimeRateLimit(dispatchId, {
    reason: `${agent} usage limit reached`
  })
  return outcome.handled
}

export async function anyUsageLimitWorkerSwitched<T>(
  workers: readonly { dispatchId: string; session: string | null }[],
  cuts: ReadonlyMap<string, T>,
  tryFallback: (dispatchId: string, cut: T) => Promise<boolean>
): Promise<boolean> {
  let switched = false
  for (const worker of workers) {
    const cut = worker.session !== null ? cuts.get(worker.session) : undefined
    if (cut && (await tryFallback(worker.dispatchId, cut).catch(() => false))) {
      switched = true
    }
  }
  return switched
}
