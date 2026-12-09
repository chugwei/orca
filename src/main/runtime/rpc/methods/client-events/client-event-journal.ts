import { randomUUID } from 'node:crypto'
import type { RpcContext } from '../../core'
import type {
  ClientEventsReplayStatus,
  RuntimeClientEvent
} from '../../../../../shared/remote-runtime/session-graph/runtime-client-events'

const MAX_CLIENT_EVENT_REPLAY_BUFFER = 256

export type SequencedClientEvent = { seq: number; event: RuntimeClientEvent }

export class ClientEventJournal {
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

export function journalForRuntime(runtime: RpcContext['runtime']): ClientEventJournal {
  let journal = clientEventJournals.get(runtime)
  if (!journal) {
    journal = new ClientEventJournal((listener, options) =>
      runtime.onClientEvent(listener, options)
    )
    clientEventJournals.set(runtime, journal)
  }
  return journal
}

export function shouldEmitClientEvent(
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
