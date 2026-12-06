import { describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { subscribeSharedClientEvents } from './shared-client-events'
import { retainHostEventRouter } from '../../query/host-event-router'
import { hostQueryKey } from '../../query/host-query-key'
import type { ConnectionState } from './connection-state'
import type { RpcClient } from '../rpc/rpc-client-contract'

describe('MR-2 shared client event cursor resume and fallback', () => {
  it('resumes with epoch/afterSeq on reconnect and skips blind catchUp when host confirms resumed', async () => {
    let state: ConnectionState = 'connected'
    const stateListeners = new Set<(next: ConnectionState) => void>()
    const activeListeners: ((payload: unknown) => void)[] = []
    const subscribeCalls: unknown[] = []

    const client: RpcClient = {
      sendRequest: vi.fn(),
      subscribe: (_method, params, onData) => {
        subscribeCalls.push(params)
        activeListeners.push(onData)
        return () => {}
      },
      updateTerminalSubscriptionViewport: () => {},
      getState: () => state,
      getReconnectAttempt: () => 0,
      getLastConnectedAt: () => 1_000,
      getGeneration: () => 1,
      onStateChange: (listener) => {
        stateListeners.add(listener)
        return () => stateListeners.delete(listener)
      },
      notifyForeground: () => {},
      close: () => {}
    }

    const queryClient = new QueryClient()
    const watchedKey = hostQueryKey('h1', 'worktree.ps', { exec: 'local' }, {})
    queryClient.setQueryData(
      watchedKey,
      { snapshotId: null, worktrees: [] },
      { updatedAt: Date.now() }
    )
    // Attach signal meta via observer options.
    queryClient
      .getQueryCache()
      .find({ queryKey: watchedKey })!
      .setOptions({
        queryKey: watchedKey,
        meta: { signal: { events: ['worktreesChanged'] } }
      })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    const router = retainHostEventRouter(queryClient, 'h1', client)
    const received: unknown[] = []
    const stopDirect = subscribeSharedClientEvents(client, (event) => received.push(event))

    // Initial subscribe always uses null for backwards compatibility.
    expect(subscribeCalls[0]).toBeNull()
    activeListeners[0]!({
      type: 'ready',
      subscriptionId: 'sub-1',
      epoch: 'epoch-1',
      seq: 5,
      replayStatus: 'fresh'
    })
    activeListeners[0]!({ type: 'reposChanged', seq: 6 })
    invalidateSpy.mockClear()

    // Stream drops and reopens on reconnect -> sends { epoch: 'epoch-1', afterSeq: 6 }.
    activeListeners[0]!({ type: 'end' })
    await Promise.resolve()
    expect(subscribeCalls[1]).toEqual({ epoch: 'epoch-1', afterSeq: 6 })

    // Host replays missed event seq 7 and confirms replayStatus: 'resumed'.
    activeListeners[1]!({ type: 'worktreesChanged', repoId: 'r1', seq: 7 })
    activeListeners[1]!({
      type: 'ready',
      subscriptionId: 'sub-2',
      epoch: 'epoch-1',
      seq: 7,
      replayStatus: 'resumed'
    })
    // Only the replayed worktreesChanged event invalidated the matching query; no blind catchUp storm.
    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    expect(invalidateSpy.mock.calls[0]?.[0]?.queryKey).toEqual(watchedKey)

    // Smooth fallback: when server resets (e.g. host restart / old desktop), catchUp runs on replayed ready.
    invalidateSpy.mockClear()
    activeListeners[1]!({ type: 'end' })
    await Promise.resolve()
    expect(subscribeCalls[2]).toEqual({ epoch: 'epoch-1', afterSeq: 7 })
    activeListeners[2]!({
      type: 'ready',
      subscriptionId: 'sub-3',
      epoch: 'epoch-2',
      seq: 0,
      replayStatus: 'reset'
    })
    expect(invalidateSpy).toHaveBeenCalled()

    stopDirect()
    router.release()
    state = 'disconnected'
    stateListeners.clear()
  })
})
