import { describe, expect, it } from 'vitest'
import { RpcDispatcher } from '../../dispatcher'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import type { RuntimeClientEvent } from '../../../../../shared/remote-runtime/session-graph/runtime-client-events'
import { CLIENT_EVENT_METHODS } from './client-events'

function parseResultFrame(raw: string): Record<string, unknown> | null {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || !('result' in parsed)) {
    return null
  }
  const { result } = parsed
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return null
  }
  return Object.fromEntries(Object.entries(result))
}

describe('CLIENT_EVENT_METHODS incremental cursor replay', () => {
  it('replays missed events for matching epoch+afterSeq and resets on unknown epoch', async () => {
    const listeners = new Set<(event: RuntimeClientEvent) => void>()
    const cleanups = new Map<string, () => void>()
    const runtime = {
      getRuntimeId: () => 'host-1',
      bots: { list: () => [] },
      clientEventHeard: () => true,
      onClientEvent: (listener: (event: RuntimeClientEvent) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      registerSubscriptionCleanup: (id: string, cleanup: () => void) => {
        cleanups.set(id, cleanup)
      },
      cleanupSubscription: (id: string) => {
        cleanups.get(id)?.()
        cleanups.delete(id)
      },
      getClientSettings: () => ({})
    }
    const dispatcher = new RpcDispatcher({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests only exercise the client-events runtime surface.
      runtime: runtime as unknown as OrcaRuntimeService,
      methods: CLIENT_EVENT_METHODS
    })

    const sub1Frames: Record<string, unknown>[] = []
    void dispatcher.dispatchStreaming(
      { id: '1', authToken: '', method: 'runtime.clientEvents.subscribe', params: {} },
      (raw) => {
        const result = parseResultFrame(raw)
        if (result) {
          sub1Frames.push(result)
        }
      },
      { clientKind: 'mobile', connectionId: 'c1' }
    )
    await new Promise((r) => setTimeout(r, 0))
    const ready1 = sub1Frames.find((frame) => frame.type === 'ready')!
    expect(ready1.replayStatus).toBe('fresh')
    expect(typeof ready1.epoch).toBe('string')
    expect(typeof ready1.subscriptionId).toBe('string')
    const epoch = String(ready1.epoch)

    // Disconnect sub1, then emit events while disconnected.
    cleanups.get(String(ready1.subscriptionId))!()
    for (const listener of listeners) {
      listener({ type: 'reposChanged' })
      listener({ type: 'worktreeRowsChanged' })
    }

    // Reconnect with epoch and seq=0 -> replays both missed events and returns replayStatus='resumed'.
    const sub2Frames: Record<string, unknown>[] = []
    void dispatcher.dispatchStreaming(
      {
        id: '2',
        authToken: '',
        method: 'runtime.clientEvents.subscribe',
        params: { epoch, afterSeq: ready1.seq }
      },
      (raw) => {
        const result = parseResultFrame(raw)
        if (result) {
          sub2Frames.push(result)
        }
      },
      { clientKind: 'mobile', connectionId: 'c2' }
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(sub2Frames.map((f) => f.type)).toEqual(['reposChanged', 'worktreeRowsChanged', 'ready'])
    expect(sub2Frames[2]?.replayStatus).toBe('resumed')
    expect(sub2Frames[2]?.seq).toBe(2)

    // Stale epoch from an older host process falls back to replayStatus='reset' without stale events.
    const sub3Frames: Record<string, unknown>[] = []
    void dispatcher.dispatchStreaming(
      {
        id: '3',
        authToken: '',
        method: 'runtime.clientEvents.subscribe',
        params: { epoch: 'old-epoch', afterSeq: 1 }
      },
      (raw) => {
        const result = parseResultFrame(raw)
        if (result) {
          sub3Frames.push(result)
        }
      },
      { clientKind: 'mobile', connectionId: 'c3' }
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(sub3Frames.map((f) => f.type)).toEqual(['ready'])
    expect(sub3Frames[0]?.replayStatus).toBe('reset')
  })
})
