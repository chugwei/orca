// The inbox's order: unread (and every to-do) above read, newest first within each. A row keeps the group it was
// first listed in for the visit, as a bot's Home ranks against the seen mark it opened with: reading a row, re-marking
// it unread or Mark all read never moves it out from under an anchored popover or the keyboard cursor.
import type { ActivityInboxEntry } from './activity-inbox-entries'

/** Unread news, and every to-do (an access request, an agent blocked on you, an older host's item), sorts first. */
export function sortsAsUnread(entry: ActivityInboxEntry): boolean {
  return entry.kind === 'access' || entry.todo === true || !entry.read
}

type Rank = Readonly<{ at: number; top: boolean }>

export type ActivityInboxOrder = {
  /** The entries in inbox order; a new array, `entries` untouched. */
  order: (entries: readonly ActivityInboxEntry[]) => ActivityInboxEntry[]
  /** Forgets every row's group, so the next order groups by read state as it is now. */
  reset: () => void
}

/**
 * One visit's order. A row's group is fixed at its first listing and re-ranked only when its time moves (new
 * activity, which moves it today anyway). Each pass keeps only the rows it was given, and a rank is never
 * changed in place, so running a pass twice (a render React repeats) orders the same.
 */
export function createActivityInboxOrder(): ActivityInboxOrder {
  let ranks: ReadonlyMap<string, Rank> = new Map()
  return {
    order: (entries) => {
      const next = new Map<string, Rank>()
      for (const entry of entries) {
        const kept = ranks.get(entry.key)
        next.set(
          entry.key,
          kept !== undefined && kept.at === entry.at
            ? kept
            : { at: entry.at, top: sortsAsUnread(entry) }
        )
      }
      ranks = next
      const top = (entry: ActivityInboxEntry): number => (next.get(entry.key)?.top ? 1 : 0)
      return [...entries].sort(
        (a, b) => top(b) - top(a) || b.at - a.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
      )
    },
    reset: () => {
      ranks = new Map()
    }
  }
}
