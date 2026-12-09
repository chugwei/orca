import type { AntigravityInstanceConfig } from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { AntigravityInstanceUsage } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import {
  reconcileAntigravityInstancesRecord,
  refreshAntigravityInstancesInHost,
  runAntigravityInstanceUsageFetch
} from './antigravity-instances-usage'

export type AntigravityInstancesHost = {
  antigravityInstancesResolver:
    | (() => {
        instances: Record<string, AntigravityInstanceConfig>
        stateDirectory: string
      })
    | null
  antigravityInstances: Record<string, AntigravityInstanceUsage>
  antigravityInstanceAbortControllers: Map<string, AbortController>
  antigravityInstanceFetchGenerations: Map<string, number>
  networkProxySettingsResolver: (() => NetworkProxySettings) | null
  pushToRenderer: () => void
}

export async function refreshHostAntigravityInstances(
  host: AntigravityInstancesHost,
  instanceId?: string
): Promise<void> {
  await refreshAntigravityInstancesInHost({
    instanceId,
    resolver: host.antigravityInstancesResolver,
    fetchOne: (instanceConfig, stateDirectory) =>
      runAntigravityInstanceUsageFetch({
        instanceConfig,
        stateDirectory,
        abortControllers: host.antigravityInstanceAbortControllers,
        generations: host.antigravityInstanceFetchGenerations,
        getPrevious: (id) => host.antigravityInstances[id],
        isCurrentInstance: (id) => Boolean(host.antigravityInstancesResolver?.()?.instances[id]),
        applyUsage: (id, usage) => {
          host.antigravityInstances = { ...host.antigravityInstances, [id]: usage }
          host.pushToRenderer()
        },
        networkProxySettings: host.networkProxySettingsResolver?.()
      })
  })
}

export function abortHostAntigravityInstances(host: AntigravityInstancesHost): void {
  for (const controller of host.antigravityInstanceAbortControllers.values()) {
    controller.abort()
  }
  host.antigravityInstanceAbortControllers.clear()
}

export function reconcileHostAntigravityInstances(host: AntigravityInstancesHost): void {
  const resolved = host.antigravityInstancesResolver?.()
  if (!resolved) {
    return
  }
  host.antigravityInstances = reconcileAntigravityInstancesRecord(
    host.antigravityInstances,
    resolved.instances,
    host.antigravityInstanceAbortControllers,
    host.antigravityInstanceFetchGenerations
  )
  host.pushToRenderer()
}
