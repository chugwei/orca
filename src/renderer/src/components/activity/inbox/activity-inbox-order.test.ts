import { describe, expect, it } from 'vitest'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import { createActivityInboxOrder, sortsAsUnread } from './activity-inbox-order'

type Kind = 'item' | 'agent' | 'access'

function entry(
  key: string,
  at: number,
  overrides: { kind?: Kind; read?: boolean; todo?: true } = {}
): ActivityInboxEntry {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the order reads only kind, key, at, read and todo.
  return {
    kind: overrides.kind ?? 'item',
    key,
    at,
    read: overrides.read ?? false,
    ...(overrides.todo ? { todo: true } : {})
  } as unknown as ActivityInboxEntry
}

const keys = (entries: readonly ActivityInboxEntry[]): string[] => entries.map((e) => e.key)

describe('sortsAsUnread', () => {
  it('ranks unread news and every to-do first, read news after', () => {
    expect(sortsAsUnread(entry('a', 1))).toBe(true)
    expect(sortsAsUnread(entry('b', 1, { read: true }))).toBe(false)
    expect(sortsAsUnread(entry('c', 1, { read: true, todo: true }))).toBe(true)
    expect(sortsAsUnread(entry('d', 1, { kind: 'access' }))).toBe(true)
  })
})

describe('createActivityInboxOrder', () => {
  it('lists unread and to-dos above read, newest first within each, in both modes alike', () => {
    const { order } = createActivityInboxOrder()
    const entries = [
      entry('read-new', 50, { read: true }),
      entry('unread-old', 10),
      entry('todo-read', 20, { kind: 'agent', read: true, todo: true }),
      entry('access', 5, { kind: 'access' }),
      entry('read-old', 1, { read: true }),
      entry('unread-new', 40)
    ]
    expect(keys(order(entries))).toEqual([
      'unread-new',
      'todo-read',
      'unread-old',
      'access',
      'read-new',
      'read-old'
    ])
    // The input is left as it was.
    expect(keys(entries)[0]).toBe('read-new')
  })

  it('breaks a tie in time by key, whatever order the rows come in', () => {
    const a = entry('item:b', 7)
    const b = entry('item:a', 7)
    expect(keys(createActivityInboxOrder().order([a, b]))).toEqual(['item:a', 'item:b'])
    expect(keys(createActivityInboxOrder().order([b, a]))).toEqual(['item:a', 'item:b'])
  })

  it('keeps a row where it is when you read it, re-mark it unread, or mark all read', () => {
    const { order } = createActivityInboxOrder()
    const first = order([entry('u1', 30), entry('u2', 20), entry('r1', 25, { read: true })])
    expect(keys(first)).toEqual(['u1', 'u2', 'r1'])
    // Opening u1 reads it, at the same time: it stays first.
    const opened = order([
      entry('u1', 30, { read: true }),
      entry('u2', 20),
      entry('r1', 25, { read: true })
    ])
    expect(keys(opened)).toEqual(['u1', 'u2', 'r1'])
    // Re-marking r1 unread leaves it below.
    const remarked = order([entry('u1', 30, { read: true }), entry('u2', 20), entry('r1', 25)])
    expect(keys(remarked)).toEqual(['u1', 'u2', 'r1'])
    // Mark all read, and a to-do answered without new time: nothing moves.
    const allRead = order([
      entry('u1', 30, { read: true }),
      entry('u2', 20, { read: true }),
      entry('r1', 25, { read: true })
    ])
    expect(keys(allRead)).toEqual(['u1', 'u2', 'r1'])
  })

  it('orders the same when a render runs it twice', () => {
    const { order } = createActivityInboxOrder()
    order([entry('u1', 10), entry('r1', 20, { read: true })])
    const flipped = [entry('u1', 10, { read: true }), entry('r1', 20)]
    const once = keys(order(flipped))
    expect(keys(order(flipped))).toEqual(once)
    expect(once).toEqual(['u1', 'r1'])
  })

  it('re-ranks a row by its state now once it has new activity', () => {
    const { order } = createActivityInboxOrder()
    order([entry('u1', 30), entry('r1', 10, { read: true })])
    // Someone moved r1: its time advanced and it is unread again, so it rises.
    expect(keys(order([entry('u1', 30), entry('r1', 40)]))).toEqual(['r1', 'u1'])
    // u1 read, then new activity while read: it ranks read now.
    expect(keys(order([entry('u1', 50, { read: true }), entry('r1', 40)]))).toEqual(['r1', 'u1'])
  })

  it('groups afresh after reset, and ranks a new row by its state now', () => {
    const inboxOrder = createActivityInboxOrder()
    inboxOrder.order([entry('u1', 30), entry('u2', 20)])
    const read = [entry('u1', 30, { read: true }), entry('u2', 20), entry('n1', 5)]
    // n1 is new this visit: unread, so above u1 kept in its group.
    expect(keys(inboxOrder.order(read))).toEqual(['u1', 'u2', 'n1'])
    inboxOrder.reset()
    expect(keys(inboxOrder.order(read))).toEqual(['u2', 'n1', 'u1'])
  })

  it('forgets a row that left the list, so it ranks fresh if it comes back', () => {
    const { order } = createActivityInboxOrder()
    order([entry('u1', 30), entry('u2', 20)])
    // u1 leaves (cleared or answered).
    order([entry('u2', 20)])
    // Back at the same time, now read: no kept group, so it ranks read.
    expect(keys(order([entry('u1', 30, { read: true }), entry('u2', 20)]))).toEqual(['u2', 'u1'])
  })
})
