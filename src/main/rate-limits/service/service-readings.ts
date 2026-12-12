import type {
  AntigravityAccountUsage,
  ProviderRateLimits
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  createEmptyUsageReadingsSnapshot,
  LOCAL_USAGE_READINGS_HOST_ID,
  type UsageReadingsSnapshot
} from '../../../shared/agent-usage/rate-limits/usage-readings-types'
import type { UsageReadingsStore } from '../readings/usage-readings-store'
import type { InternalRateLimitState } from './service-types'
import { RateLimitServiceState } from './service-state'
import type { AntigravityInstancesHost } from './service-antigravity-instances-refresh'

export abstract class RateLimitServiceReadings extends RateLimitServiceState {
  protected readingsStore: UsageReadingsStore | null = null

  protected antigravityInstancesHost = (): AntigravityInstancesHost => ({
    getResolver: () => this.antigravityInstancesResolver,
    getInstances: () => this.antigravityInstances,
    setInstances: (next) => {
      this.antigravityInstances = next
    },
    abortControllers: this.antigravityInstanceAbortControllers,
    generations: this.antigravityInstanceFetchGenerations,
    getNetworkProxySettings: () => this.networkProxySettingsResolver?.(),
    pushToRenderer: () => this.pushToRenderer()
  })

  setReadingsStore(store: UsageReadingsStore | null): void {
    this.readingsStore = store
  }

  getUsageReadings(hostId?: string): Promise<UsageReadingsSnapshot> {
    return this.readingsStore
      ? this.readingsStore.getSnapshot(hostId)
      : Promise.resolve(createEmptyUsageReadingsSnapshot())
  }

  deleteAccountReadings(
    provider: ProviderRateLimits['provider'],
    accountId: string,
    hostId = LOCAL_USAGE_READINGS_HOST_ID
  ): void {
    if (provider === 'antigravity') {
      this.antigravitySnapshotGeneration += 1
    }
    this.readingsStore?.deleteAccount(hostId, provider, accountId)
  }

  protected recordAntigravityReadings(
    accounts: readonly AntigravityAccountUsage[],
    readGeneration?: number
  ): void {
    // A removal that raced this read must not bring the removed account's readings back.
    if (readGeneration !== undefined && readGeneration !== this.antigravitySnapshotGeneration) {
      return
    }
    this.readingsStore?.recordAntigravityAccounts(LOCAL_USAGE_READINGS_HOST_ID, accounts)
  }

  protected recordUsageReading(
    limits: ProviderRateLimits | null | undefined,
    explicitAccountKey?: string | null
  ): void {
    this.readingsStore?.recordProviderLimits(
      LOCAL_USAGE_READINGS_HOST_ID,
      limits,
      explicitAccountKey
    )
  }

  protected override updateState(next: InternalRateLimitState): void {
    const previous = this.state
    super.updateState(next)
    if (!this.readingsStore) {
      return
    }
    const before = new Map(Object.entries(previous))
    for (const [key, limits] of Object.entries(next)) {
      if (limits !== before.get(key)) {
        this.recordUsageReading(limits)
      }
    }
  }
}
