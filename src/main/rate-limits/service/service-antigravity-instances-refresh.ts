import type { AntigravityInstanceConfig } from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { AntigravityInstanceUsage } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import {
  reconcileAntigravityInstancesRecord,
  refreshAntigravityInstancesInHost,
  runAntigravityInstanceUsageFetch
} from './antigravity-instances-usage'

export type AntigravityInstancesHost = {
  getResolver: () =>
    | (() => {
        instances: Record<string, AntigravityInstanceConfig>
        stateDirectory: string
      })
    | null
  getInstances: () => Record<string, AntigravityInstanceUsage>
  setInstances: (next: Record<string, AntigravityInstanceUsage>) => void
  abortControllers: Map<string, AbortController>
  generations: Map<string, number>
  getNetworkProxySettings: () => NetworkProxySettings | undefined
  pushToRenderer: () => void
}

export async function refreshHostAntigravityInstances(
  host: AntigravityInstancesHost,
  instanceId?: string
): Promise<void> {
  await refreshAntigravityInstancesInHost({
    instanceId,
    resolver: host.getResolver(),
    fetchOne: (instanceConfig, stateDirectory) =>
      runAntigravityInstanceUsageFetch({
        instanceConfig,
        stateDirectory,
        abortControllers: host.abortControllers,
        generations: host.generations,
        getPrevious: (id) => host.getInstances()[id],
        isCurrentInstance: (id) => Boolean(host.getResolver()?.()?.instances[id]),
        applyUsage: (id, usage) => {
          host.setInstances({ ...host.getInstances(), [id]: usage })
          host.pushToRenderer()
        },
        networkProxySettings: host.getNetworkProxySettings()
      })
  })
}

export function abortHostAntigravityInstances(host: AntigravityInstancesHost): void {
  for (const controller of host.abortControllers.values()) {
    controller.abort()
  }
  host.abortControllers.clear()
}

export function reconcileHostAntigravityInstances(host: AntigravityInstancesHost): void {
  const resolved = host.getResolver()?.()
  if (!resolved) {
    return
  }
  host.setInstances(
    reconcileAntigravityInstancesRecord(
      host.getInstances(),
      resolved.instances,
      host.abortControllers,
      host.generations
    )
  )
  host.pushToRenderer()
}
