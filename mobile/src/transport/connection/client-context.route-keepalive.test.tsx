import { createElement, useEffect } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionState } from './connection-state'
import type { RpcClient } from '../rpc/rpc-client-contract'
import type { HostProfile } from '../../host-catalog/host-profile'
import { RpcClientProvider, useRpcClientContext } from './client-context'
import type { RpcClientContextValue } from './rpc-client-context-contract'

const host: HostProfile = {
  id: 'h',
  name: 'Desk',
  endpoint: 'ws://10.0.0.2:6768',
  deviceToken: 't',
  lastConnected: 0,
  publicKeyB64: ''
}

let mockState: ConnectionState = 'connected'
const closeSpy = vi.fn()
const setHeldSpy = vi.fn()

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} }
}))
vi.mock('../../notifications/push-registration', () => ({ attachPushRegistration: () => () => {} }))
vi.mock('./runtime-status-probe', () => ({ startRuntimeStatusProbe: () => () => {} }))
vi.mock('../../host-catalog/host-store', () => ({ loadHosts: async () => [host] }))
vi.mock('../../diagnostics/connection/connection-revival-triggers', () => ({
  subscribeConnectionRevivalTriggers: () => () => {}
}))
vi.mock('./host-logical-client', () => ({
  openHostLogicalClient: (): Partial<RpcClient> => ({
    getState: () => mockState,
    getLastConnectedAt: () => 1,
    onStateChange: () => () => {},
    notifyForeground: () => {},
    setHeld: setHeldSpy,
    notifyDemand: () => {},
    close: closeSpy
  })
}))

let capturedCtx: RpcClientContextValue | null = null

function Harness() {
  const ctx = useRpcClientContext()
  useEffect(() => {
    capturedCtx = ctx
  }, [ctx])
  return null
}

let renderer: ReactTestRenderer | undefined

beforeEach(() => {
  mockState = 'connected'
  closeSpy.mockClear()
  setHeldSpy.mockClear()
  capturedCtx = null
})

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = undefined
})

it('preserves connected or dialing clients across releaseAndCloseIfUnused and closeIfUnused while closing dead ones', async () => {
  await act(async () => {
    renderer = create(createElement(RpcClientProvider, null, createElement(Harness)))
  })
  const ctx = capturedCtx!
  const token = {}

  await act(async () => {
    ctx.acquire('h', token, host)
    await Promise.resolve()
  })
  expect(ctx.getAllClients()).toHaveLength(1)

  // Normal route switch releases to 0 while connected -> must keep socket open and mark held=false.
  act(() => {
    ctx.releaseAndCloseIfUnused('h', token)
  })
  expect(closeSpy).not.toHaveBeenCalled()
  expect(setHeldSpy).toHaveBeenLastCalledWith(false)
  expect(ctx.getAllClients()).toHaveLength(1)

  // Explicit closeIfUnused while still handshaking/connecting also preserves the socket.
  mockState = 'handshaking'
  act(() => {
    ctx.closeIfUnused('h')
  })
  expect(closeSpy).not.toHaveBeenCalled()
  expect(ctx.getAllClients()).toHaveLength(1)

  // Once disconnected, closeIfUnused cleans up the idle dead entry.
  mockState = 'disconnected'
  act(() => {
    ctx.closeIfUnused('h')
  })
  expect(closeSpy).toHaveBeenCalledTimes(1)
  expect(ctx.getAllClients()).toHaveLength(0)
})
