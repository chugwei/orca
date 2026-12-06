import { useEffect } from 'react'
import { useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { createHostConnectRefetchGate } from '../transport/hosts/host-connect-refetch-gate'
import {
  readConnectionStatusProbe,
  readRuntimeStatusProbe
} from '../transport/connection/runtime-status-probe'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { hostScopeKey } from './host-query-key'

export const SHORT_RECONNECT_WINDOW_MS = 10_000
export const DEFERRED_METADATA_INVALIDATION_DELAY_MS = 1_500

// Secondary metadata and static configuration queries defer on short (<10s) non-restart reconnects.
const DEFERRED_RECONNECT_FAMILIES: ReadonlySet<string> = new Set([
  'repo.list',
  'repo.hostLabels',
  'project.sections',
  'settings.sourceControl',
  'settings.newTab',
  'settings.providerAccountOrder',
  'agents.detected',
  'agentSession.commands',
  'agentSession.modelCatalog',
  'skills.discover',
  'mcpServers.list',
  'mcpServers.discover',
  'mcpServers.agents',
  'mcpServers.folders',
  'stats.summary',
  'github.repoSlug',
  'github.assignableUsers'
])

type Watch = { holders: number; stop: () => void }

const watches = new WeakMap<QueryClient, Map<RpcClient, Watch>>()

// A live stream rewrites its own cache entry after the registry replays it.
function refetchesOnConnect(query: Query): boolean {
  return query.meta?.streamBacked !== true
}

function isDeferredMetadataQuery(query: Query): boolean {
  const family = query.queryKey[2]
  return typeof family === 'string' && DEFERRED_RECONNECT_FAMILIES.has(family)
}

function currentRuntimeId(client: RpcClient): string | undefined {
  const raw =
    readConnectionStatusProbe(client)?.runtimeId ?? readRuntimeStatusProbe(client)?.runtimeId
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined
}

// One connected-edge listener per world per host client, however many screens read that host.
export function retainHostConnectionInvalidation(
  queryClient: QueryClient,
  hostId: string,
  client: RpcClient
): () => void {
  let byClient = watches.get(queryClient)
  if (!byClient) {
    byClient = new Map()
    watches.set(queryClient, byClient)
  }
  let watch = byClient.get(client)
  if (!watch) {
    const gate = createHostConnectRefetchGate()
    const initiallyConnected = client.getState() === 'connected'
    gate.observe(client.getState())
    let hasConnectedBefore = initiallyConnected
    let disconnectedAt: number | null = null
    let lastKnownRuntimeId: string | undefined = initiallyConnected
      ? currentRuntimeId(client)
      : undefined
    let deferredTimer: ReturnType<typeof setTimeout> | null = null
    const clearDeferred = (): void => {
      if (deferredTimer !== null) {
        clearTimeout(deferredTimer)
        deferredTimer = null
      }
    }
    const stopState = client.onStateChange((state) => {
      const crossedIntoConnected = gate.observe(state)
      if (state !== 'connected') {
        lastKnownRuntimeId ??= currentRuntimeId(client)
        if (hasConnectedBefore && disconnectedAt === null) {
          disconnectedAt = Date.now()
        }
        clearDeferred()
        return
      }
      if (!crossedIntoConnected) {
        return
      }
      hasConnectedBefore = true
      const nextRuntimeId = currentRuntimeId(client)
      const hostRestarted =
        lastKnownRuntimeId !== undefined &&
        nextRuntimeId !== undefined &&
        lastKnownRuntimeId !== nextRuntimeId
      const disconnectDurationMs = disconnectedAt !== null ? Date.now() - disconnectedAt : Infinity
      disconnectedAt = null
      if (nextRuntimeId !== undefined) {
        lastKnownRuntimeId = nextRuntimeId
      }
      clearDeferred()

      if (disconnectDurationMs < SHORT_RECONNECT_WINDOW_MS && !hostRestarted) {
        // Tier 1: invalidate core active queries immediately; defer secondary metadata to avoid RPC bursts.
        void queryClient.invalidateQueries(
          {
            queryKey: hostScopeKey(hostId),
            predicate: (query) => refetchesOnConnect(query) && !isDeferredMetadataQuery(query)
          },
          { cancelRefetch: false }
        )
        deferredTimer = setTimeout(() => {
          deferredTimer = null
          if (client.getState() !== 'connected') {
            return
          }
          void queryClient.invalidateQueries(
            {
              queryKey: hostScopeKey(hostId),
              predicate: (query) => refetchesOnConnect(query) && isDeferredMetadataQuery(query)
            },
            { cancelRefetch: false }
          )
        }, DEFERRED_METADATA_INVALIDATION_DELAY_MS)
        return
      }

      // Marks the host's queries stale and refetches only the observed ones; joins reads already in flight.
      void queryClient.invalidateQueries(
        { queryKey: hostScopeKey(hostId), predicate: refetchesOnConnect },
        { cancelRefetch: false }
      )
    })
    watch = {
      holders: 0,
      stop: () => {
        clearDeferred()
        stopState()
      }
    }
    byClient.set(client, watch)
  }
  const held = watch
  held.holders += 1
  return () => {
    held.holders -= 1
    if (held.holders === 0) {
      held.stop()
      byClient.delete(client)
    }
  }
}

export function useHostConnectionInvalidation(hostId: string, client: RpcClient | null): void {
  const queryClient = useQueryClient()
  useEffect(
    () => (client ? retainHostConnectionInvalidation(queryClient, hostId, client) : undefined),
    [queryClient, hostId, client]
  )
}
