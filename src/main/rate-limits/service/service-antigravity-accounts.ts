import { localAccountRuntimeTargetKey } from '../../../shared/agent-accounts/local-account-runtime'
import type {
  ProviderRateLimits,
  RateLimitRuntimeTarget,
  RateLimitState
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  antigravityTargetMatchesFetchTarget,
  type AntigravityUsageLoginToken
} from '../../antigravity/native-account-usage-reading'
import type { AntigravityAccountUsageRecorder } from '../providers/antigravity/antigravity-account-usage'
import {
  fetchAntigravityReadingForTarget,
  sameAntigravityAccountList,
  stampAttributedAntigravityReading
} from './antigravity-reading-fetch'
import { providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import { RateLimitServiceFetchPolicy } from './service-fetch-policy'
import { hasKnownProvenanceChange } from './service-result-policy'
import {
  attributeAntigravityAccountReading,
  readAntigravityAccountSnapshotForTarget,
  reconcileAntigravityInstancesRecord,
  refreshAntigravityInstancesInHost,
  runAntigravityInstanceUsageFetch,
  syncAntigravityAccountsSnapshotInHost
} from './antigravity-instances-usage'
import type { AntigravityInstanceConfig } from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'

type AntigravityAccountRead = {
  target: RateLimitRuntimeTarget
  login: AntigravityUsageLoginToken | null
}

export abstract class RateLimitServiceAntigravityAccounts extends RateLimitServiceFetchPolicy {
  protected abstract fetchAntigravityOnly(options?: {
    force?: boolean
    allowDisabled?: boolean
  }): Promise<void>

  setAntigravityAccountUsageRecorder(recorder: AntigravityAccountUsageRecorder | null): void {
    this.antigravityAccountUsageRecorder = recorder
    if (recorder) {
      void this.syncAntigravityAccountsSnapshot().catch(() => {})
    }
  }

  /** Refreshes `antigravityAccounts` from the vault without prompting or forcing a CLI poll. */
  async syncAntigravityAccountsSnapshot(
    changedTarget?: { runtime: 'host' | 'wsl'; wslDistro?: string | null },
    options?: { refreshIfActiveChanged?: boolean }
  ): Promise<void> {
    const target = this.antigravityFetchTarget
    if (changedTarget && !antigravityTargetMatchesFetchTarget(target, changedTarget)) {
      return
    }
    const targetKey = localAccountRuntimeTargetKey(target)
    const snapshotGeneration = this.antigravitySnapshotGeneration
    const previousActiveId =
      this.state.antigravity?.usageMetadata?.account?.id ??
      this.antigravityAccounts.find((account) => account.active)?.accountId ??
      null
    await syncAntigravityAccountsSnapshotInHost({
      target,
      recorder: this.antigravityAccountUsageRecorder,
      previousActiveId,
      currentAccounts: this.antigravityAccounts,
      refreshIfActiveChanged: options?.refreshIfActiveChanged,
      isCurrentSnapshot: () =>
        snapshotGeneration === this.antigravitySnapshotGeneration &&
        localAccountRuntimeTargetKey(this.antigravityFetchTarget) === targetKey,
      sameList: sameAntigravityAccountList,
      onActiveChanged: (outgoingAccountId) =>
        this.refreshForAntigravityAccountChange(target, { outgoingAccountId }),
      onAccountsChanged: (accounts) => {
        this.antigravityAccounts = accounts
        this.pushToRenderer()
      }
    })
  }

  /** Clears stale active bars synchronously, seeds outgoing cache, and triggers a fresh read. */
  async refreshForAntigravityAccountChange(
    changedTarget?: { runtime: 'host' | 'wsl'; wslDistro?: string | null },
    options?: { outgoingAccountId?: string | null; awaitFetch?: boolean }
  ): Promise<RateLimitState> {
    const target = this.antigravityFetchTarget
    if (changedTarget && !antigravityTargetMatchesFetchTarget(target, changedTarget)) {
      return this.getState()
    }
    const targetKey = localAccountRuntimeTargetKey(target)
    const recorder = this.antigravityAccountUsageRecorder
    const previous = this.state.antigravity
    const outgoingId = options?.outgoingAccountId ?? previous?.usageMetadata?.account?.id ?? null
    const stampedId = previous?.usageMetadata?.account?.id
    // Clear outgoing active usage synchronously before awaiting cache I/O so old meters never show under the new account.
    this.abortAntigravityUsageFetch()
    this.antigravityFetchGeneration += 1
    this.antigravitySnapshotGeneration += 1
    const generation = this.antigravityFetchGeneration
    const snapshotGeneration = this.antigravitySnapshotGeneration
    this.activeFailureStreakByProvider.antigravity = 0
    this.providerUsageGate.clearSuspendedReading('antigravity')
    const enabledAtStart = this.isProviderUsageEnabled('antigravity')
    this.updateState({
      ...this.state,
      antigravity: enabledAtStart
        ? this.withFetchingStatus(null, 'antigravity')
        : providerDisabledUsageSnapshot('antigravity')
    })
    const stillOwnsTarget = (): boolean =>
      generation === this.antigravityFetchGeneration &&
      snapshotGeneration === this.antigravitySnapshotGeneration &&
      localAccountRuntimeTargetKey(this.antigravityFetchTarget) === targetKey
    if (recorder && outgoingId && previous?.status === 'ok' && stampedId === outgoingId) {
      try {
        await recorder.seedCachedUsage(target, outgoingId, previous)
      } catch {
        // Caching is best-effort; still refresh for the new account.
      }
    }
    if (!stillOwnsTarget()) {
      return this.getState()
    }
    if (recorder) {
      let snapshot: Awaited<ReturnType<typeof recorder.readSnapshot>> | null = null
      try {
        snapshot = await recorder.readSnapshot(target)
      } catch {
        snapshot = null
      }
      if (!stillOwnsTarget()) {
        return this.getState()
      }
      if (snapshot && !sameAntigravityAccountList(this.antigravityAccounts, snapshot.accounts)) {
        this.antigravityAccounts = snapshot.accounts
        this.pushToRenderer()
      }
    }
    if (!this.isProviderUsageEnabled('antigravity')) {
      this.updateState({
        ...this.state,
        antigravity: providerDisabledUsageSnapshot('antigravity')
      })
      return this.getState()
    }
    const fetchPromise = this.fetchAntigravityOnly({ force: true })
    if (options?.awaitFetch) {
      await fetchPromise
    } else {
      void fetchPromise.catch(() => {})
    }
    return this.getState()
  }

  protected async runAntigravityUsageFetchCycle(
    signal: AbortSignal,
    options?: { force?: boolean; allowDisabled?: boolean }
  ): Promise<void> {
    if (signal.aborted) {
      return
    }
    const allowDisabled = options?.allowDisabled === true
    if (!allowDisabled && !this.isProviderUsageEnabled('antigravity')) {
      const disabled = providerDisabledUsageSnapshot('antigravity')
      if (this.state.antigravity !== disabled) {
        this.updateState({ ...this.state, antigravity: disabled })
      }
      return
    }
    const antigravitySignal = allowDisabled
      ? signal
      : AbortSignal.any([signal, this.providerUsageAbortSignal('antigravity')])
    if (!options?.force && this.shouldSkipAutomatedFetch('antigravity', this.state.antigravity)) {
      return
    }
    const generation = this.antigravityFetchGeneration
    const target = this.antigravityFetchTarget
    const targetKey = localAccountRuntimeTargetKey(target)
    const previousAntigravity = this.state.antigravity
    const isStillValid = (): boolean =>
      !antigravitySignal.aborted &&
      (allowDisabled || this.isProviderUsageEnabled('antigravity')) &&
      generation === this.antigravityFetchGeneration &&
      localAccountRuntimeTargetKey(this.antigravityFetchTarget) === targetKey
    this.antigravityFetchStartedAt = Date.now()
    const accountRead = await this.beginAntigravityAccountRead(target, generation)
    if (!isStillValid()) {
      return
    }
    this.updateState({
      ...this.state,
      antigravity: this.withFetchingStatus(previousAntigravity, 'antigravity')
    })
    const rawAntigravity = await fetchAntigravityReadingForTarget({
      signal: antigravitySignal,
      target,
      targetKey,
      networkProxySettings: this.networkProxySettingsResolver?.(),
      isStillValid
    })
    if (!rawAntigravity || !isStillValid()) {
      return
    }
    const antigravity = await this.attributeAntigravityReading(
      accountRead,
      generation,
      rawAntigravity
    )
    if (!antigravity || !isStillValid()) {
      return
    }
    this.trackActiveFailureStreak('antigravity', antigravity)
    this.updateState({
      ...this.state,
      antigravity: hasKnownProvenanceChange(previousAntigravity, antigravity)
        ? antigravity
        : this.applyStalePolicy(antigravity, previousAntigravity)
    })
  }

  protected async beginAntigravityAccountRead(
    target: RateLimitRuntimeTarget,
    generation: number
  ): Promise<AntigravityAccountRead | null> {
    const targetKey = localAccountRuntimeTargetKey(target)
    return readAntigravityAccountSnapshotForTarget({
      target,
      recorder: this.antigravityAccountUsageRecorder,
      isCurrentTarget: () =>
        generation === this.antigravityFetchGeneration &&
        localAccountRuntimeTargetKey(this.antigravityFetchTarget) === targetKey,
      applyAccounts: (accounts) => {
        this.antigravityAccounts = accounts
      }
    })
  }

  protected async attributeAntigravityReading(
    read: AntigravityAccountRead | null,
    generation: number,
    limits: ProviderRateLimits
  ): Promise<ProviderRateLimits | null> {
    return attributeAntigravityAccountReading({
      read,
      limits,
      recorder: this.antigravityAccountUsageRecorder,
      isCurrentTarget: (target) =>
        generation === this.antigravityFetchGeneration &&
        localAccountRuntimeTargetKey(this.antigravityFetchTarget) ===
          localAccountRuntimeTargetKey(target),
      applyAccounts: (accounts) => {
        this.antigravityAccounts = accounts
      },
      onSwitched: () => {
        this.antigravityFetchGeneration += 1
        this.updateState({ ...this.state, antigravity: null })
        if (this.isProviderUsageEnabled('antigravity')) {
          this.antigravityFetchQueued = { force: true }
        }
      },
      stamp: stampAttributedAntigravityReading
    })
  }

  /** Probes one configured Antigravity instance inside its own isolated sandbox without affecting the host login. */
  async refreshAntigravityInstance(instanceId: string): Promise<RateLimitState> {
    await refreshAntigravityInstancesInHost({
      instanceId,
      resolver: this.antigravityInstancesResolver,
      fetchOne: (cfg, dir) => this.fetchOneAntigravityInstance(cfg, dir)
    })
    return this.getState()
  }

  /** Concurrently probes all enabled Antigravity instances inside isolated sandboxes. */
  async refreshAntigravityInstances(): Promise<RateLimitState> {
    await refreshAntigravityInstancesInHost({
      resolver: this.antigravityInstancesResolver,
      fetchOne: (cfg, dir) => this.fetchOneAntigravityInstance(cfg, dir)
    })
    return this.getState()
  }

  reconcileAntigravityInstances(): void {
    const resolved = this.antigravityInstancesResolver?.()
    if (!resolved) {
      return
    }
    this.antigravityInstances = reconcileAntigravityInstancesRecord(
      this.antigravityInstances,
      resolved.instances,
      this.antigravityInstanceAbortControllers,
      this.antigravityInstanceFetchGenerations
    )
    this.pushToRenderer()
  }

  protected async fetchOneAntigravityInstance(
    instanceConfig: AntigravityInstanceConfig,
    stateDirectory: string
  ): Promise<void> {
    await runAntigravityInstanceUsageFetch({
      instanceConfig,
      stateDirectory,
      abortControllers: this.antigravityInstanceAbortControllers,
      generations: this.antigravityInstanceFetchGenerations,
      getPrevious: (id) => this.antigravityInstances[id],
      isCurrentInstance: (id) => Boolean(this.antigravityInstancesResolver?.()?.instances[id]),
      applyUsage: (id, usage) => {
        this.antigravityInstances = { ...this.antigravityInstances, [id]: usage }
        this.pushToRenderer()
      },
      networkProxySettings: this.networkProxySettingsResolver?.()
    })
  }
}
