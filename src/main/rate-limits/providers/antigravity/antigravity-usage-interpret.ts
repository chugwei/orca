import type { ProcessResult } from '@orca/process-host/process-spec'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  ANTIGRAVITY_MIN_USAGE_VERSION,
  ANTIGRAVITY_SIGN_IN_HOLD_RETRY_AT_MS
} from './antigravity-usage-command'
import {
  antigravityUsageCancelled as cancelled,
  antigravityUsageFailed as failed,
  antigravityUsageSignInHold as signInHold,
  antigravityUsageTimedOut as timedOut,
  antigravityUsageUnavailable as unavailable
} from './antigravity-usage-credential-gate'
import {
  ANTIGRAVITY_NO_QUOTA_REASON,
  ANTIGRAVITY_UNSUPPORTED_USAGE_COMMAND_REASON,
  buildMissingAntigravityReadingResult,
  stderrShowsInteractiveSignIn
} from './antigravity-usage-error'
import {
  parseAntigravityUsageStdout,
  projectAntigravityUsageLimits,
  stdoutShowsModelTurn
} from './antigravity-usage-response'

const unsupportedUsageRuntimes = new Set<string>()

export type AgyResult = Pick<ProcessResult, 'code' | 'stdout' | 'stderr' | 'timedOut'> & {
  signal?: ProcessResult['signal']
  environmentResolved?: boolean
  proxyError?: string
  sawModelTurn?: boolean
}

export function isAntigravityUsageUnsupportedForRuntime(runtimeKey: string): boolean {
  return unsupportedUsageRuntimes.has(runtimeKey)
}

export function markAntigravityUsageRuntimeUnsupported(runtimeKey: string): void {
  unsupportedUsageRuntimes.add(runtimeKey)
}

export function interpretAntigravityUsageResult(
  result: AgyResult,
  runtimeKey: string,
  now: () => number,
  signal?: AbortSignal
): ProviderRateLimits {
  const reading = parseAntigravityUsageStdout(result.stdout)
  // Check valid reading before model-turn evidence (even on timeout/abort) so a billed turn latches unsupported immediately.
  if (!reading && (result.sawModelTurn || stdoutShowsModelTurn(result.stdout))) {
    unsupportedUsageRuntimes.add(runtimeKey)
    return unavailable(ANTIGRAVITY_UNSUPPORTED_USAGE_COMMAND_REASON, 'usage-unavailable', now())
  }
  if (signal?.aborted) {
    return cancelled(now())
  }
  if (result.proxyError) {
    return failed(result.proxyError, 'network', now())
  }
  // A completed browser sign-in still yields a reading; only a failed read holds future polls.
  if (
    !reading &&
    (result.timedOut || result.code !== 0) &&
    stderrShowsInteractiveSignIn(result.stderr)
  ) {
    return signInHold(ANTIGRAVITY_SIGN_IN_HOLD_RETRY_AT_MS, now())
  }
  if (result.timedOut) {
    return timedOut(now())
  }
  if (!reading) {
    return buildMissingAntigravityReadingResult(result, now())
  }

  if (reading.buckets.length === 0) {
    return unavailable(ANTIGRAVITY_NO_QUOTA_REASON, 'usage-unavailable', now())
  }

  return projectAntigravityUsageLimits(reading, now())
}

export function antigravityUnsupportedVersionError(version: string | null): string {
  return version
    ? `Antigravity usage needs agy ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer (found ${version}). Update the agy CLI to show quota in the status bar.`
    : `Antigravity usage is unavailable because the agy CLI version could not be read. Update agy to ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer.`
}
