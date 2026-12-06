import type { ProcessResult } from '@orca/process-host/process-spec'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  ANTIGRAVITY_MIN_USAGE_VERSION,
  ANTIGRAVITY_SIGN_IN_HOLD_RETRY_AT_MS
} from './antigravity-usage-command'
import {
  ANTIGRAVITY_SIGNED_OUT_REASON,
  antigravityUsageFailed as failed,
  antigravityUsageUnavailable as unavailable
} from './antigravity-usage-credential-gate'
import {
  ANTIGRAVITY_UNSUPPORTED_USAGE_COMMAND_REASON,
  ANTIGRAVITY_USAGE_FAILURE_REASONS,
  classifyAntigravityUsageFailure,
  formatAgyErrorForDisplay,
  stderrShowsInteractiveSignIn
} from './antigravity-usage-error'
import {
  parseAntigravityUsageStdout,
  readAntigravityErrorEnvelope,
  stdoutShowsModelTurn
} from './antigravity-usage-response'

const unsupportedUsageRuntimes = new Set<string>()

export type AgyResult = Pick<ProcessResult, 'code' | 'stdout' | 'stderr' | 'timedOut'> & {
  signal?: ProcessResult['signal']
  environmentResolved?: boolean
}

export function isAntigravityUsageUnsupportedForRuntime(runtimeKey: string): boolean {
  return unsupportedUsageRuntimes.has(runtimeKey)
}

export function interpretAntigravityUsageResult(
  result: AgyResult,
  runtimeKey: string,
  now: () => number
): ProviderRateLimits {
  const reading = parseAntigravityUsageStdout(result.stdout)
  if (
    !reading &&
    (result.timedOut || result.code !== 0) &&
    stderrShowsInteractiveSignIn(result.stderr)
  ) {
    return {
      ...unavailable(
        'Antigravity usage is not available. Sign in with `agy`, then refresh usage.',
        'missing-credentials',
        now()
      ),
      usageMetadata: {
        source: 'cli',
        attemptedSources: ['cli'],
        failureKind: 'missing-credentials',
        retryAtMs: ANTIGRAVITY_SIGN_IN_HOLD_RETRY_AT_MS
      }
    }
  }
  if (!reading && stdoutShowsModelTurn(result.stdout)) {
    unsupportedUsageRuntimes.add(runtimeKey)
    return unavailable(ANTIGRAVITY_UNSUPPORTED_USAGE_COMMAND_REASON, 'usage-unavailable', now())
  }
  if (result.timedOut) {
    return failed(
      'Antigravity usage is not available. The Antigravity CLI did not answer in time.',
      'usage-unavailable',
      now()
    )
  }
  if (!reading) {
    const failure = classifyAntigravityUsageFailure(`${result.stdout}\n${result.stderr}`)
    if (failure?.signedOut) {
      return unavailable(ANTIGRAVITY_SIGNED_OUT_REASON, failure.failureKind, now())
    }
    if (failure) {
      return failed(
        ANTIGRAVITY_USAGE_FAILURE_REASONS[failure.failureKind] ??
          'Antigravity usage is not available. The CLI could not read this account’s quota.',
        failure.failureKind,
        now()
      )
    }
    const agyError = formatAgyErrorForDisplay(readAntigravityErrorEnvelope(result.stdout) ?? '')
    if (agyError) {
      return failed(`Antigravity usage is not available. agy reported: ${agyError}`, 'parse', now())
    }
    const exitDetail = result.code === 0 || result.code === null ? '' : ` (exit ${result.code})`
    return failed(
      `Antigravity usage is not available. The Antigravity CLI did not report a quota${exitDetail}.`,
      'parse',
      now()
    )
  }

  if (reading.buckets.length === 0) {
    return unavailable(
      'Antigravity usage is not available. agy reported no quota for this account.',
      'usage-unavailable',
      now()
    )
  }

  return {
    provider: 'antigravity',
    session: reading.session,
    weekly: reading.weekly,
    buckets: reading.buckets.map(({ id: _id, ...bucket }) => bucket),
    updatedAt: now(),
    error: null,
    status: 'ok',
    usageMetadata: {
      source: 'cli',
      attemptedSources: ['cli'],
      lastSuccessfulSource: 'cli',
      credentialSource: 'antigravity-cli'
    }
  }
}

export function antigravityUnsupportedVersionError(version: string | null): string {
  return version
    ? `Antigravity usage needs agy ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer (found ${version}). Update the agy CLI to show quota in the status bar.`
    : `Antigravity usage is unavailable because the agy CLI version could not be read. Update agy to ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer.`
}
