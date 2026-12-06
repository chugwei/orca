import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  type AntigravityInstanceConfig
} from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type {
  AntigravityAccountUsage,
  AntigravityInstanceUsage,
  ProviderRateLimits,
  RateLimitRuntimeTarget
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { AntigravityUsageLoginToken } from '../../antigravity/native-account-usage-reading'
import type { AntigravityAccountUsageRecorder } from '../providers/antigravity/antigravity-account-usage'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import { antigravityInstanceAccountHome } from '../../antigravity/antigravity-instance-home'
import { getAntigravityAccountService } from '../../antigravity/native-account-host'
import { agentModelCatalogFingerprint } from '../../native-chat/agent-model-catalog/agent-model-catalog-fingerprint'
import { agentModelCatalogStore } from '../../native-chat/agent-model-catalog/agent-model-catalog-store'
import {
  fetchAntigravityInstanceRateLimits,
  instanceHasNeonModel
} from '../providers/antigravity/antigravity-instance-usage-fetcher'

export function readCachedAntigravityInstanceModels(
  stateDirectory: string,
  instanceId: string
): string[] | undefined {
  const accountHome = antigravityInstanceAccountHome(stateDirectory, instanceId)
  const fingerprint = agentModelCatalogFingerprint({
    agent: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
    accountHome,
    wslDistro: null
  })
  const entry = agentModelCatalogStore.get(fingerprint)
  if (!entry || entry.models.length === 0) {
    return undefined
  }
  return entry.models.map((model) => model.id)
}

export function enrichAntigravityInstancesWithModels(
  stateDirectory: string | undefined,
  configs: Readonly<Record<string, AntigravityInstanceConfig>> | undefined,
  readings: Readonly<Record<string, AntigravityInstanceUsage>>
): Record<string, AntigravityInstanceUsage> {
  if (!stateDirectory && Object.keys(readings).length === 0) {
    return {}
  }
  const next: Record<string, AntigravityInstanceUsage> = {}
  const ids = new Set([...Object.keys(configs ?? {}), ...Object.keys(readings)])
  for (const id of ids) {
    if (configs && !(id in configs)) {
      continue
    }
    const existing = readings[id]
    const models = stateDirectory
      ? readCachedAntigravityInstanceModels(stateDirectory, id)
      : undefined
    if (!existing && !models) {
      continue
    }
    const resolvedModels = models ?? existing?.models
    const hasNeon = resolvedModels ? instanceHasNeonModel(resolvedModels) : existing?.hasNeon
    next[id] = existing
      ? {
          ...existing,
          ...(resolvedModels ? { models: resolvedModels, hasNeon } : {})
        }
      : {
          instanceId: id,
          accountId: configs?.[id]?.accountId ?? null,
          email: null,
          session: null,
          weekly: null,
          updatedAt: 0,
          status: 'unavailable',
          error: null,
          ...(resolvedModels ? { models: resolvedModels, hasNeon } : {})
        }
  }
  return next
}

export function reconcileAntigravityInstancesRecord(
  currentReadings: Record<string, AntigravityInstanceUsage>,
  configs: Readonly<Record<string, AntigravityInstanceConfig>>,
  abortControllers: Map<string, AbortController>,
  generations: Map<string, number>
): Record<string, AntigravityInstanceUsage> {
  const next: Record<string, AntigravityInstanceUsage> = {}
  for (const [id, usage] of Object.entries(currentReadings)) {
    if (id in configs) {
      next[id] = usage
    } else {
      abortControllers.get(id)?.abort()
      abortControllers.delete(id)
      generations.delete(id)
    }
  }
  return next
}

export async function runAntigravityInstanceUsageFetch(args: {
  instanceConfig: AntigravityInstanceConfig
  stateDirectory: string
  abortControllers: Map<string, AbortController>
  generations: Map<string, number>
  getPrevious: (id: string) => AntigravityInstanceUsage | undefined
  isCurrentInstance: (id: string) => boolean
  applyUsage: (id: string, usage: AntigravityInstanceUsage) => void
  networkProxySettings?: NetworkProxySettings
}): Promise<void> {
  const { instanceConfig, stateDirectory, abortControllers, generations } = args
  const { id } = instanceConfig
  abortControllers.get(id)?.abort()
  const controller = new AbortController()
  abortControllers.set(id, controller)
  const generation = (generations.get(id) ?? 0) + 1
  generations.set(id, generation)

  const previous = args.getPrevious(id)
  const models = readCachedAntigravityInstanceModels(stateDirectory, id)
  args.applyUsage(id, {
    instanceId: id,
    accountId: instanceConfig.accountId?.trim() || null,
    email: previous?.email ?? null,
    session: previous?.session ?? null,
    weekly: previous?.weekly ?? null,
    ...(previous?.buckets ? { buckets: previous.buckets } : {}),
    updatedAt: previous?.updatedAt ?? Date.now(),
    status: 'fetching',
    error: previous?.error ?? null,
    ...(models ? { models, hasNeon: instanceHasNeonModel(models) } : {})
  })

  try {
    const accountService = await getAntigravityAccountService({ runtime: 'host' })
    const reading = await fetchAntigravityInstanceRateLimits({
      instanceConfig,
      stateDirectory,
      accountService,
      models,
      dependencies: { signal: controller.signal, networkProxySettings: args.networkProxySettings }
    })
    if (generations.get(id) !== generation || !args.isCurrentInstance(id)) {
      return
    }
    const nextReading =
      reading.status === 'error' && previous?.status === 'ok'
        ? {
            ...previous,
            status: 'error' as const,
            error: reading.error,
            updatedAt: reading.updatedAt
          }
        : reading
    args.applyUsage(id, nextReading)
  } catch (error) {
    if (generations.get(id) !== generation) {
      return
    }
    args.applyUsage(id, {
      instanceId: id,
      accountId: instanceConfig.accountId?.trim() || null,
      email: previous?.email ?? null,
      session: previous?.session ?? null,
      weekly: previous?.weekly ?? null,
      updatedAt: Date.now(),
      status: 'error',
      error: error instanceof Error ? error.message : String(error)
    })
  } finally {
    if (abortControllers.get(id) === controller) {
      abortControllers.delete(id)
    }
  }
}

export async function refreshAntigravityInstancesInHost(args: {
  instanceId?: string
  resolver:
    | (() => {
        stateDirectory: string
        instances: Readonly<Record<string, AntigravityInstanceConfig>>
      })
    | null
  fetchOne: (instanceConfig: AntigravityInstanceConfig, stateDirectory: string) => Promise<void>
}): Promise<void> {
  const resolved = args.resolver?.()
  if (!resolved) {
    return
  }
  if (args.instanceId !== undefined) {
    const target = resolved.instances[args.instanceId]
    if (target) {
      await args.fetchOne(target, resolved.stateDirectory)
    }
    return
  }
  const enabled = Object.values(resolved.instances).filter((entry) => entry.enabled)
  await Promise.allSettled(enabled.map((entry) => args.fetchOne(entry, resolved.stateDirectory)))
}

export async function attributeAntigravityAccountReading(args: {
  read: {
    target: RateLimitRuntimeTarget
    login: AntigravityUsageLoginToken | null
  } | null
  limits: ProviderRateLimits
  recorder: AntigravityAccountUsageRecorder | null | undefined
  isCurrentTarget: (target: RateLimitRuntimeTarget) => boolean
  applyAccounts: (accounts: AntigravityAccountUsage[]) => void
  onSwitched: () => void
  stamp: (
    limits: ProviderRateLimits,
    target: RateLimitRuntimeTarget,
    account: { id: string | null; email: string | null }
  ) => ProviderRateLimits
}): Promise<ProviderRateLimits | null> {
  if (!args.read?.login || !args.recorder) {
    return args.limits
  }
  let finish
  try {
    finish = await args.recorder.finish(args.read.target, args.read.login, args.limits)
  } catch {
    return args.limits
  }
  if (!args.isCurrentTarget(args.read.target) || !finish) {
    return args.isCurrentTarget(args.read.target) ? args.limits : null
  }
  args.applyAccounts(finish.accounts)
  if (finish.switched) {
    args.onSwitched()
    return null
  }
  if (!finish.account) {
    return args.limits
  }
  return args.stamp(args.limits, args.read.target, finish.account)
}

export async function readAntigravityAccountSnapshotForTarget(args: {
  target: RateLimitRuntimeTarget
  recorder: AntigravityAccountUsageRecorder | null | undefined
  isCurrentTarget: () => boolean
  applyAccounts: (accounts: AntigravityAccountUsage[]) => void
}): Promise<{ target: RateLimitRuntimeTarget; login: AntigravityUsageLoginToken | null } | null> {
  if (!args.recorder) {
    return null
  }
  try {
    const snapshot = await args.recorder.readSnapshot(args.target)
    if (!args.isCurrentTarget()) {
      return null
    }
    args.applyAccounts(snapshot.accounts)
    return { target: args.target, login: snapshot.login }
  } catch {
    return null
  }
}

export async function syncAntigravityAccountsSnapshotInHost(args: {
  target: RateLimitRuntimeTarget
  recorder: AntigravityAccountUsageRecorder | null | undefined
  previousActiveId: string | null
  currentAccounts: readonly AntigravityAccountUsage[]
  refreshIfActiveChanged?: boolean
  isCurrentSnapshot: () => boolean
  sameList: (
    left: readonly AntigravityAccountUsage[],
    right: readonly AntigravityAccountUsage[]
  ) => boolean
  onActiveChanged: (outgoingAccountId: string) => Promise<unknown>
  onAccountsChanged: (accounts: AntigravityAccountUsage[]) => void
}): Promise<void> {
  if (!args.recorder) {
    return
  }
  try {
    const snapshot = await args.recorder.readSnapshot(args.target)
    if (!args.isCurrentSnapshot()) {
      return
    }
    if (
      args.refreshIfActiveChanged &&
      args.previousActiveId &&
      snapshot.login?.accountId &&
      snapshot.login.accountId !== args.previousActiveId
    ) {
      await args.onActiveChanged(args.previousActiveId)
      return
    }
    if (!args.sameList(args.currentAccounts, snapshot.accounts)) {
      args.onAccountsChanged(snapshot.accounts)
    }
  } catch {
    // Keep the last snapshot when a vault or stopped WSL target cannot be read quietly.
  }
}
