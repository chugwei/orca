import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
import {
  DEFERRED_METADATA_INVALIDATION_DELAY_MS,
  retainHostConnectionInvalidation,
  SHORT_RECONNECT_WINDOW_MS
} from './host-connection-invalidation'
import { hostQueryKey } from './host-query-key'
import { sendHostStatusRead } from './host-status-query'
import { hostWorktreeCatalogQuery } from '../host-screen/catalog/host-list-queries'
import { hasWorktreeAgentState } from '../worktree/workspace-list/workspace-list-ordering'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'

function createFakeClient(initialState: ConnectionState = 'connected') {
  let state = initialState
  let generation = 1
  let lastConnectedAt: number | null = initialState === 'connected' ? 1_000 : null
  let initialStatusReply: Promise<RpcResponse> | null = null
  const listeners = new Set<(next: ConnectionState) => void>()
  const sendRequest = vi.fn(async (): Promise<RpcResponse> => ({
    id: 'rpc-1',
    ok: true,
    result: {
      protocolVersion: 1,
      minCompatibleMobileVersion: 1,
      capabilities: [],
      runtimeId: 'runtime-1'
    },
    _meta: { runtimeId: 'runtime-1' }
  }))
  const client: RpcClient = {
    sendRequest,
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getState: () => state,
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => lastConnectedAt,
    getGeneration: () => generation,
    getInitialStatusReply: () => initialStatusReply,
    onStateChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    notifyForeground: () => {},
    close: () => {}
  }
  return {
    client,
    sendRequest,
    setInitialStatusReply: (reply: Promise<RpcResponse> | null) => {
      initialStatusReply = reply
    },
    emitState: (next: ConnectionState, nextGeneration = generation) => {
      state = next
      generation = nextGeneration
      if (next === 'connected') {
        lastConnectedAt = Date.now()
      }
      for (const listener of listeners) {
        listener(next)
      }
    }
  }
}

describe('M-4 tiered reconnect invalidation, persisted lastKnownStatus, and MR-1 early status reuse', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('defers secondary metadata queries on <10s reconnects without restart and runs immediately on >=10s', () => {
    const queryClient = new QueryClient()
    const coreKey = hostQueryKey('h1', 'worktree.ps', { exec: 'local' }, {})
    const metaKey = hostQueryKey('h1', 'repo.list', { exec: 'local' }, {})
    queryClient.setQueryData(coreKey, { snapshotId: null, worktrees: [] })
    queryClient.setQueryData(metaKey, { snapshotId: null, catalog: [], repoIconIds: {} })

    const fake = createFakeClient('connected')
    const stop = retainHostConnectionInvalidation(queryClient, 'h1', fake.client)
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    // Short 2s disconnect -> Tier 1 invalidates immediately; Tier 2 waits 1.5s.
    fake.emitState('reconnecting')
    vi.advanceTimersByTime(2_000)
    fake.emitState('connected')

    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    const tier1Predicate = invalidateSpy.mock.calls[0]?.[0]?.predicate
    const coreQuery = queryClient.getQueryCache().find({ queryKey: coreKey })!
    const metaQuery = queryClient.getQueryCache().find({ queryKey: metaKey })!
    expect(tier1Predicate?.(coreQuery)).toBe(true)
    expect(tier1Predicate?.(metaQuery)).toBe(false)

    vi.advanceTimersByTime(DEFERRED_METADATA_INVALIDATION_DELAY_MS)
    expect(invalidateSpy).toHaveBeenCalledTimes(2)
    const tier2Predicate = invalidateSpy.mock.calls[1]?.[0]?.predicate
    expect(tier2Predicate?.(coreQuery)).toBe(false)
    expect(tier2Predicate?.(metaQuery)).toBe(true)

    // Long >=10s disconnect -> full immediate invalidation in a single pass.
    invalidateSpy.mockClear()
    fake.emitState('disconnected')
    vi.advanceTimersByTime(SHORT_RECONNECT_WINDOW_MS)
    fake.emitState('connected')
    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    const fullPredicate = invalidateSpy.mock.calls[0]?.[0]?.predicate
    expect(fullPredicate?.(coreQuery)).toBe(true)
    expect(fullPredicate?.(metaQuery)).toBe(true)

    stop()
  })

  it('persists lastKnownStatus and timestamp in hostWorktreeCatalogQuery strip without promoting live state', () => {
    const row: Worktree = {
      worktreeId: 'wt-1',
      repoId: 'repo-1',
      repo: 'orca',
      branch: 'main',
      displayName: 'main',
      path: '/tmp/orca',
      liveTerminalCount: 1,
      hasAttachedPty: true,
      unread: false,
      isPinned: false,
      linkedPR: null,
      status: 'working',
      sidebarStatus: 'working',
      hasHostSidebarActivity: true,
      lastOutputAt: 123_456
    }
    const stripped = hostWorktreeCatalogQuery.persist!.strip!({
      snapshotId: null,
      worktrees: [row]
    })
    const saved = stripped.worktrees[0]!
    expect(hasWorktreeAgentState(saved)).toBe(false)
    expect(saved.lastKnownStatus).toBe('working')
    expect(saved.lastKnownStatusAt).toBe(123_456)
  })

  it('joins pipelined getInitialStatusReply on first status.get and falls back if early reply fails', async () => {
    const fake = createFakeClient('connected')
    const earlyOk: RpcResponse = {
      id: 'early-1',
      ok: true,
      result: {
        protocolVersion: 1,
        minCompatibleMobileVersion: 1,
        capabilities: ['mobile-web-bundle'],
        runtimeId: 'runtime-early'
      },
      _meta: { runtimeId: 'runtime-early' }
    }
    fake.setInitialStatusReply(Promise.resolve(earlyOk))

    const first = await sendHostStatusRead(fake.client)
    expect(first).toBe(earlyOk)
    expect(fake.sendRequest).not.toHaveBeenCalled()

    // Subsequent status reads in the same epoch issue a fresh RPC.
    await sendHostStatusRead(fake.client)
    expect(fake.sendRequest).toHaveBeenCalledTimes(1)

    // New epoch where early status failed must fall back seamlessly to sendRequest.
    fake.setInitialStatusReply(Promise.reject(new Error('early failed')))
    fake.emitState('connected', 2)
    const recovered = await sendHostStatusRead(fake.client)
    expect(recovered.ok).toBe(true)
    expect(fake.sendRequest).toHaveBeenCalledTimes(2)
  })
})
