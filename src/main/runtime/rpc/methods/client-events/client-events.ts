import { randomUUID } from 'node:crypto'
import {
  getRegisteredSshState,
  listRegisteredSshTargets
} from '../../../../ssh/targets/ssh-target-registry'
import { getPublicSshState } from '../../../hosts/platform-probe/public-ssh-state'
import { defineMethod, defineStreamingMethod } from '../../core'
import {
  ClaimLegacyJournalRetirementParams,
  ClientEventsSubscribeParams,
  ClientEventsUnsubscribeParams
} from '../../../../../shared/rpc-contract/client-ui/client-events-params'
import { BROWSER_CLIENT_HOST_REQUEST_CAPABILITY } from '../../../../../shared/browser/client-hosting/browser-client-host-request-protocol'
import { getBrowserHostRequestRegistry } from '../../../browser-host/leases/browser-host-request-registry'
import { GOOGLE_SETUP_CARDS_CLIENT_CAPABILITY } from '../../../../../shared/google/google-connect-types'
import { registerGoogleCardRenderer } from '../../../../google/google-card-reach'
import {
  STRUCTURED_CHAT_START_TELEMETRY_CLIENT_CAPABILITY,
  STRUCTURED_CHAT_PROMPT_TELEMETRY_CLIENT_CAPABILITY
} from '../../../../../shared/agent-session/requests/structured-chat-dispatch-telemetry'
import { subscribeStructuredChatTelemetry } from '../../../../telemetry/structured-chat-dispatch'
import { structuredCallerFor } from '../structured-sessions/creation/structured-agent-session-gate'
import { getLegacyJournalRetirementRelay } from '../../../../native-chat/agent-session-journal/journal-legacy-retirement-relay'
import {
  LEGACY_JOURNAL_RETIREMENT_AVAILABLE,
  LEGACY_JOURNAL_RETIREMENT_CLIENT_CAPABILITY
} from '../../../../../shared/remote-runtime/protocol/legacy-journal-retirement-relay'
import type { RpcContext } from '../../core'
import type {
  ClientEventsReplayStatus,
  RuntimeClientEvent
} from '../../../../../shared/remote-runtime/session-graph/runtime-client-events'

const MAX_CLIENT_EVENT_REPLAY_BUFFER = 256

type SequencedClientEvent = { seq: number; event: RuntimeClientEvent }

class ClientEventJournal {
  readonly epoch = randomUUID()
  private seq = 0
  private readonly buffer: SequencedClientEvent[] = []
  private readonly listeners = new Set<(entry: SequencedClientEvent) => void>()

  constructor(
    onClientEvent: (
      listener: (event: RuntimeClientEvent) => void,
      options?: { consumesTerminalSideEffects?: boolean }
    ) => () => void
  ) {
    // Keep a passive listener so brief disconnects still capture events for incremental cursor replay.
    onClientEvent(
      (event) => {
        if (event.type === 'terminalSideEffects') {
          return
        }
        const entry: SequencedClientEvent = { seq: ++this.seq, event }
        this.buffer.push(entry)
        if (this.buffer.length > MAX_CLIENT_EVENT_REPLAY_BUFFER) {
          this.buffer.shift()
        }
        for (const listener of this.listeners) {
          listener(entry)
        }
      },
      { consumesTerminalSideEffects: false }
    )
  }

  subscribe(
    onLiveEvent: (entry: SequencedClientEvent) => void,
    requestedEpoch?: string,
    afterSeq?: number
  ): {
    epoch: string
    seq: number
    replayStatus: ClientEventsReplayStatus
    missed: SequencedClientEvent[]
    unsubscribe: () => void
  } {
    const oldestSeq = this.buffer.length > 0 ? this.buffer[0]!.seq : this.seq + 1
    const canResume =
      typeof requestedEpoch === 'string' &&
      requestedEpoch === this.epoch &&
      typeof afterSeq === 'number' &&
      afterSeq <= this.seq &&
      afterSeq >= oldestSeq - 1
    const snapshotSeq = this.seq
    const missed = canResume ? this.buffer.filter((entry) => entry.seq > afterSeq) : []
    const replayStatus: ClientEventsReplayStatus = canResume
      ? 'resumed'
      : afterSeq !== undefined
        ? 'reset'
        : 'fresh'
    const gatedListener = (entry: SequencedClientEvent): void => {
      if (entry.seq > snapshotSeq) {
        onLiveEvent(entry)
      }
    }
    this.listeners.add(gatedListener)
    return {
      epoch: this.epoch,
      seq: snapshotSeq,
      replayStatus,
      missed,
      unsubscribe: () => {
        this.listeners.delete(gatedListener)
      }
    }
  }
}

const clientEventJournals = new WeakMap<object, ClientEventJournal>()

function journalForRuntime(runtime: RpcContext['runtime']): ClientEventJournal {
  let journal = clientEventJournals.get(runtime)
  if (!journal) {
    journal = new ClientEventJournal((listener, options) =>
      runtime.onClientEvent(listener, options)
    )
    clientEventJournals.set(runtime, journal)
  }
  return journal
}

function shouldEmitClientEvent(
  event: RuntimeClientEvent,
  clientKind: RpcContext['clientKind']
): boolean {
  // Only a desktop keeps an agent CLI update list; a phone would search its query cache for nothing.
  // Phones keep no desktop sidebar lineage either, so a Dispatch write is noise there.
  return !(
    clientKind === 'mobile' &&
    (event.type === 'agentCliUpdateFinished' ||
      event.type === 'agentOrchestrationChanged' ||
      event.type === 'activityMarksChanged')
  )
}

function legacyJournalRetirementDevice(ctx: RpcContext): string | undefined {
  return ctx.clientKind === 'runtime' &&
    ctx.caller?.kind === 'paired-device' &&
    !ctx.caller.agent &&
    ctx.clientCapabilities?.includes(LEGACY_JOURNAL_RETIREMENT_CLIENT_CAPABILITY)
    ? ctx.caller.deviceId
    : undefined
}

let clientEventSubscriptionSeq = 0

export const CLIENT_EVENT_METHODS = [
  defineStreamingMethod({
    name: 'runtime.clientEvents.subscribe',
    permission: 'workspace',
    params: ClientEventsSubscribeParams,
    handler: async (params, ctx, emit) => {
      const { runtime, connectionId, clientKind, pairedDeviceId, clientCapabilities } = ctx
      await new Promise<void>((resolve) => {
        const journal = journalForRuntime(runtime)
        const subscription = journal.subscribe(
          (entry) => {
            if (shouldEmitClientEvent(entry.event, clientKind)) {
              emit({ ...entry.event, seq: entry.seq })
            }
          },
          params.epoch,
          params.afterSeq
        )
        // Mobile discards terminalSideEffects; keep per-subscriber consumer accounting exact for desktops.
        const unsubscribeTerminalSideEffects =
          clientKind !== 'mobile'
            ? runtime.onClientEvent(
                (event) => {
                  if (event.type === 'terminalSideEffects') {
                    emit(event)
                  }
                },
                { consumesTerminalSideEffects: true }
              )
            : undefined
        const unregisterHostVolunteer =
          params.browserHostRequests === true &&
          clientKind === 'runtime' &&
          pairedDeviceId &&
          clientCapabilities?.includes(BROWSER_CLIENT_HOST_REQUEST_CAPABILITY)
            ? getBrowserHostRequestRegistry(runtime).register({ pairedDeviceId, emit })
            : undefined
        const unregisterCardRenderer =
          clientKind === 'runtime' &&
          clientCapabilities?.includes(GOOGLE_SETUP_CARDS_CLIENT_CAPABILITY)
            ? registerGoogleCardRenderer()
            : undefined
        const readsStarts = clientCapabilities?.includes(
          STRUCTURED_CHAT_START_TELEMETRY_CLIENT_CAPABILITY
        )
        const readsPrompts =
          ctx.caller?.kind === 'paired-device' &&
          clientKind === 'runtime' &&
          clientCapabilities?.includes(STRUCTURED_CHAT_PROMPT_TELEMETRY_CLIENT_CAPABILITY)
        const unsubscribeTelemetry =
          readsStarts || readsPrompts
            ? subscribeStructuredChatTelemetry((event, callerKey) => {
                if (
                  callerKey === structuredCallerFor(ctx).callerKey &&
                  (event.type === 'structuredChatPromptAccepted' ? readsPrompts : readsStarts)
                ) {
                  emit(event)
                }
              })
            : undefined

        let unsubscribeRetirement: (() => void) | undefined
        const seq = ++clientEventSubscriptionSeq
        const subscriptionId = `runtime-client-events-${connectionId ?? 'inproc'}-${seq}`
        runtime.registerSubscriptionCleanup(
          subscriptionId,
          () => {
            subscription.unsubscribe()
            unsubscribeTerminalSideEffects?.()
            unregisterHostVolunteer?.()
            unregisterCardRenderer?.()
            unsubscribeTelemetry?.()
            unsubscribeRetirement?.()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )

        for (const entry of subscription.missed) {
          if (shouldEmitClientEvent(entry.event, clientKind)) {
            emit({ ...entry.event, seq: entry.seq })
          }
        }
        // Listen before snapshotting to close the subscribe race and replay sleep state missed during disconnect.
        for (const event of runtime.getTerminalSleepClientEventSnapshot?.() ?? []) {
          emit(event)
        }
        for (const event of runtime.getNativeChatLaunchDraftResolutionClientEventSnapshot?.() ??
          []) {
          emit(event)
        }
        const sshStates = listRegisteredSshTargets().flatMap((target) => {
          const state = getPublicSshState(getRegisteredSshState(target.id) ?? null)
          return state ? [{ targetId: target.id, state }] : []
        })
        const settings = runtime.getClientSettings()
        // Listen before snapshotting to close reload gaps without exposing HUB-private target configuration.
        emit({
          type: 'ready',
          subscriptionId,
          epoch: subscription.epoch,
          seq: subscription.seq,
          replayStatus: subscription.replayStatus,
          snapshot: {
            sshStates,
            nativeChatQueueFollowUps: settings.nativeChatQueueFollowUps,
            nativeChatCiResultLines: settings.nativeChatCiResultLines
          }
        })
        const retirementDevice = legacyJournalRetirementDevice(ctx)
        if (retirementDevice) {
          unsubscribeRetirement = getLegacyJournalRetirementRelay()?.subscribe(
            retirementDevice,
            () => emit({ type: LEGACY_JOURNAL_RETIREMENT_AVAILABLE })
          )
        }
      })
    }
  }),
  defineMethod({
    name: 'runtime.clientEvents.claimLegacyJournalRetirement',
    permission: 'workspace',
    params: ClaimLegacyJournalRetirementParams,
    handler: async ({ consumer, notAccepting, result }, ctx) => {
      const device = legacyJournalRetirementDevice(ctx)
      const relay = getLegacyJournalRetirementRelay()
      if (!device || !relay) {
        return null
      }
      const owner = `${device}:${consumer}`
      if (result) {
        await relay.settle(owner, result, notAccepting ? device : undefined)
        return null
      }
      if (notAccepting) {
        relay.backOff(device, notAccepting)
        return null
      }
      return relay.claim(device, owner)
    }
  }),
  defineMethod({
    name: 'runtime.clientEvents.unsubscribe',
    permission: 'workspace',
    params: ClientEventsUnsubscribeParams,
    handler: async (params, { runtime, connectionId }) => {
      const expectedPrefix = `runtime-client-events-${connectionId ?? 'inproc'}-`
      if (!params.subscriptionId.startsWith(expectedPrefix)) {
        return { unsubscribed: false }
      }
      runtime.cleanupSubscription(params.subscriptionId)
      return { unsubscribed: true }
    }
  })
]
