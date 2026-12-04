import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { StructuredAgentSessionTargetSelection } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { StructuredAgentSessionHostSession } from '../host/structured-agent-session-host-types'
import type { QueuedMessageDrainDeps } from './structured-agent-session-queued-messages'
import type { JournalWriterSettled } from '../../agent-session-journal/journal-sql-failure'
import { restoreJournalSqlFailure } from '../../agent-session-journal/journal-sql-failure'
import { QUEUED_MESSAGE_PAUSED_SEND_FAILED } from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'

export type QueuedPickResolution = { home: AgentSessionAccountHome | null } | { error: unknown }

type Entry = { pick: string; resolution?: QueuedPickResolution }

/** A waiting card's pick resolves its account before the card is claimed, outside the chat's lane,
 *  so claiming and staging it happen in one lane step that has just checked for owed work. Keyed by
 *  the session object, so a closed or reopened chat drops what it held. */
export class QueuedPickResolutions {
  private readonly bySession = new WeakMap<StructuredAgentSessionHostSession, Map<string, Entry>>()

  /** What the claim may take: the picks resolved so far, as card id and pick JSON. */
  resolved(session: StructuredAgentSessionHostSession): (readonly [string, string])[] {
    return [...(this.bySession.get(session) ?? [])].flatMap(([messageId, entry]) =>
      entry.resolution ? [[messageId, entry.pick] as const] : []
    )
  }

  /** Starts resolving a card's pick once; `landed` runs when it settles, either way. */
  resolve(
    session: StructuredAgentSessionHostSession,
    messageId: string,
    target: StructuredAgentSessionTargetSelection,
    resolveHome: () => Promise<AgentSessionAccountHome | null>,
    landed: () => void
  ): void {
    const entries = this.bySession.get(session) ?? new Map<string, Entry>()
    this.bySession.set(session, entries)
    const pick = JSON.stringify(target)
    if (entries.get(messageId)?.pick === pick) {
      return
    }
    const entry: Entry = { pick }
    entries.set(messageId, entry)
    void resolveHome()
      .then(
        (home) => ({ home }),
        (error: unknown) => ({ error })
      )
      .then((resolution) => {
        if (entries.get(messageId) === entry) {
          entry.resolution = resolution
        }
        landed()
      })
  }

  /** The resolution for the pick a claim just took, removed so it is used once. */
  take(
    session: StructuredAgentSessionHostSession,
    messageId: string,
    target: StructuredAgentSessionTargetSelection
  ): QueuedPickResolution | undefined {
    const entries = this.bySession.get(session)
    const entry = entries?.get(messageId)
    entries?.delete(messageId)
    return entry?.pick === JSON.stringify(target) ? entry.resolution : undefined
  }
}

/** Takes the claimed send back and holds its card; a failed take-back throws, never runs on. */
export async function holdFailedQueuedPick(
  journal: StructuredAgentSessionHostSession['journal'],
  fence: number,
  claimed: { messageId: string; clientMessageId: string }
): Promise<void> {
  const commit = await journal.write({
    kind: 'hold-unsent',
    fence,
    hold: {
      cause: 'chatClosed',
      select: { only: { clientMessageId: claimed.clientMessageId, fence } }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: hold-unsent returns the settled newest sequence or writer failure.
  const result = commit.value as JournalWriterSettled<number | null>
  if ('failure' in result) {
    throw restoreJournalSqlFailure(result.failure)
  }
  await journal.queuedMessages.hold({
    messageIds: [claimed.messageId],
    reason: QUEUED_MESSAGE_PAUSED_SEND_FAILED
  })
}

/** Stages a claimed card's already-resolved pick in the claim's own lane step. False leaves the
 *  claimed send to the path that resolves it again, then stages or holds it. */
export async function stageResolvedQueuedPick(
  deps: Pick<
    QueuedMessageDrainDeps,
    'stageTargetSelection' | 'commitPendingProviderSwitch' | 'logger'
  >,
  sessionId: string,
  target: StructuredAgentSessionTargetSelection,
  claimed: { clientMessageId: string },
  home: AgentSessionAccountHome | null
): Promise<boolean> {
  try {
    if (await deps.stageTargetSelection?.(sessionId, target, claimed.clientMessageId, home)) {
      await deps.commitPendingProviderSwitch?.(sessionId).catch((error: unknown) =>
        deps.logger.warn('committing a queued target failed', {
          scope: 'queued-target-selection',
          sessionId,
          error
        })
      )
    }
    return true
  } catch {
    return false
  }
}
