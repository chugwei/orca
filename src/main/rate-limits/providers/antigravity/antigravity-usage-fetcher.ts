import type { runProcess } from '@orca/process-host'
import {
  localAccountRuntimeTargetKey,
  type LocalAccountRuntimeTarget
} from '../../../../shared/agent-accounts/local-account-runtime'
import {
  resolveWslDefaultDistro,
  UNRESOLVED_WSL_DEFAULT
} from '../../../wsl/discovery/wsl-default-distro'
import { runWslProcess } from '../../../wsl/execution/wsl-runner'
import { isWslDistroRunningForBackgroundWork } from '../../../wsl/discovery/wsl-background-distro-gate'
import {
  hasReachedAppVersion,
  parseCliVersion
} from '../../../../shared/app-lifecycle/identity/app-version'
import type { resolveCommandOnLocalPath } from '../../../ipc/command-path/command-path-resolver'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { NetworkProxySettings } from '../../../../shared/network/network-proxy'
import {
  ANTIGRAVITY_MIN_USAGE_VERSION,
  ANTIGRAVITY_PROBE_ENV,
  ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
  ANTIGRAVITY_USAGE_TIMEOUT_MS,
  ANTIGRAVITY_VERSION_ARGS,
  ANTIGRAVITY_VERSION_TIMEOUT_MS,
  antigravityCommandName,
  antigravityUsageArgsForVersion
} from './antigravity-usage-command'
import {
  antigravityUsageCancelled as cancelled,
  antigravityUsageFailed as failed,
  antigravityUsageTimedOut as timedOut,
  antigravityUsageUnavailable as unavailable,
  checkHostAntigravityUsageCredentials,
  checkWslAntigravityUsageCredentials,
  type AntigravityCredentialPresenceCheck,
  type WslAntigravityRunner
} from './antigravity-usage-credential-gate'
import {
  prepareHostAntigravityRunner,
  type HostAntigravityRunner
} from './antigravity-usage-host-program'
import {
  ANTIGRAVITY_UNSUPPORTED_USAGE_COMMAND_REASON,
  antigravitySpawnFailureMessage
} from './antigravity-usage-error'
import {
  interpretAntigravityUsageResult,
  isAntigravityUsageUnsupportedForRuntime,
  markAntigravityUsageRuntimeUnsupported,
  type AgyResult
} from './antigravity-usage-interpret'

export {
  interpretAntigravityUsageResult,
  isAntigravityUsageUnsupportedForRuntime as isAntigravityUsageRuntimeUnsupported,
  markAntigravityUsageRuntimeUnsupported
}

export type AntigravityUsageDependencies = {
  /** Injected so tests exercise the classification without spawning agy. */
  runCommand?: typeof runProcess
  resolveCommand?: typeof resolveCommandOnLocalPath
  resolveEnvironment?: () => Promise<NodeJS.ProcessEnv>
  checkCredentialPresence?: AntigravityCredentialPresenceCheck
  runWslCommand?: WslAntigravityRunner
  isWslDistroRunning?: typeof isWslDistroRunningForBackgroundWork
  platform?: NodeJS.Platform
  now?: () => number
}

export type FetchAntigravityRateLimitsOptions = AntigravityUsageDependencies & {
  signal?: AbortSignal
  /** A WSL target reads the agy installed and signed in inside that distro. */
  target?: LocalAccountRuntimeTarget
  networkProxySettings?: NetworkProxySettings
}

type AgyRun = (args: readonly string[], timeoutMs: number) => Promise<AgyResult>

// Read agy’s weekly Antigravity pools, not Gemini’s 60-minute per-model quota mislabeled as Antigravity (#9122,#22511); no Gemini CLI dependency.
// Run on execution owner’s machine; caller must not query local agy for a remote workspace.
export async function fetchAntigravityRateLimits(
  options: FetchAntigravityRateLimitsOptions = {}
): Promise<ProviderRateLimits> {
  let target = options.target ?? { runtime: 'host', wslDistro: null }
  let result: ProviderRateLimits
  try {
    if (target.runtime === 'wsl' && !target.wslDistro) {
      // Name the real default (registry DefaultDistribution), not the first listed distro.
      const defaultDistro = await resolveWslDefaultDistro()
      target = {
        ...target,
        wslDistro: defaultDistro === UNRESOLVED_WSL_DEFAULT ? null : defaultDistro
      }
    }
    result = await readAntigravityUsage(options, target)
  } catch (error) {
    result = failed(
      antigravitySpawnFailureMessage(error),
      'cli-unavailable',
      (options.now ?? Date.now)()
    )
  }
  return {
    ...result,
    usageMetadata: { ...result.usageMetadata, authProvenance: localAccountRuntimeTargetKey(target) }
  }
}

async function readAntigravityUsage(
  options: FetchAntigravityRateLimitsOptions,
  target: LocalAccountRuntimeTarget
): Promise<ProviderRateLimits> {
  const wsl = target.runtime === 'wsl' ? target : null
  const runtimeKey = localAccountRuntimeTargetKey(target)
  const now = options.now ?? Date.now
  if (isAntigravityUsageUnsupportedForRuntime(runtimeKey)) {
    return unavailable(ANTIGRAVITY_UNSUPPORTED_USAGE_COMMAND_REASON, 'usage-unavailable', now())
  }
  if (options.signal?.aborted) {
    return cancelled(now())
  }
  const command = antigravityCommandName()
  const wslLabel = `WSL (${wsl?.wslDistro ?? 'default distro'})`
  const location = wsl ? `in ${wslLabel}` : 'on this machine'
  const notFound = (): ProviderRateLimits =>
    unavailable(
      `Antigravity usage is not available. The Antigravity CLI (\`${command}\`) was not found ${location}.`,
      'cli-unavailable',
      now()
    )

  let run: AgyRun
  let verifyVersion: HostAntigravityRunner['verifyVersion'] | null = null
  const wslDistro = wsl?.wslDistro
  if (wsl) {
    const checkWslDistroRunning = options.isWslDistroRunning ?? isWslDistroRunningForBackgroundWork
    const runWsl: WslAntigravityRunner = (spec) => (options.runWslCommand ?? runWslProcess)(spec)
    // Background quota polling must not start stopped distros; run only in the distro gated here.
    if (!wslDistro || !(await checkWslDistroRunning(wslDistro))) {
      return unavailable(
        `Antigravity usage is not available while ${wslLabel} is not running.`,
        'cli-unavailable',
        now()
      )
    }
    const wslBlocked = await checkWslAntigravityUsageCredentials({
      distro: wslDistro,
      wslLabel,
      runWsl,
      signal: options.signal,
      now
    })
    if (wslBlocked) {
      return wslBlocked
    }
    run = (args, timeoutMs) =>
      runWsl({
        distro: wslDistro,
        loginPath: 'preferred',
        program: command,
        args,
        env: ANTIGRAVITY_PROBE_ENV,
        timeoutMs,
        maxOutputBytes: ANTIGRAVITY_USAGE_MAX_OUTPUT_BYTES,
        signal: options.signal
      })
  } else {
    const hostRunner = await prepareHostAntigravityRunner(command, options)
    if (options.signal?.aborted) {
      return cancelled(now())
    }
    if (!hostRunner) {
      return notFound()
    }
    const hostBlocked = await checkHostAntigravityUsageCredentials({
      homePath: hostRunner.homePath,
      env: hostRunner.env,
      platform: hostRunner.platform,
      checkCredentialPresence: options.checkCredentialPresence,
      signal: options.signal,
      now
    })
    if (hostBlocked) {
      return hostBlocked
    }
    run = hostRunner.run
    verifyVersion = hostRunner.verifyVersion
  }
  if (options.signal?.aborted) {
    return cancelled(now())
  }

  let supportedVersion: string | null = null
  let detectedVersion: string | null = null
  if (verifyVersion) {
    const check = await verifyVersion()
    supportedVersion = check.supported ? check.version : null
    detectedVersion = check.version
  } else {
    // WSL runs cannot cheaply stat the guest binary; recheck before spending quota on /usage.
    const versionRun = await run(ANTIGRAVITY_VERSION_ARGS, ANTIGRAVITY_VERSION_TIMEOUT_MS)
    if (options.signal?.aborted) {
      return cancelled(now())
    }
    if (versionRun.timedOut) {
      return timedOut(now())
    }
    // Exit 127 proves absence only after the guest login PATH was resolved.
    if (wsl && versionRun.code === 127) {
      return versionRun.environmentResolved === false
        ? failed(
            `Antigravity usage is not available. The login environment in ${wslLabel} could not be read. Try refreshing again.`,
            'cli-unavailable',
            now()
          )
        : notFound()
    }
    detectedVersion =
      versionRun.code === 0 && !versionRun.timedOut && !versionRun.signal
        ? parseCliVersion(versionRun.stdout.trim() ? versionRun.stdout : versionRun.stderr)
        : null
    supportedVersion =
      detectedVersion !== null &&
      hasReachedAppVersion(detectedVersion, ANTIGRAVITY_MIN_USAGE_VERSION)
        ? detectedVersion
        : null
  }
  if (supportedVersion === null) {
    return unavailable(
      detectedVersion
        ? `Antigravity usage needs agy ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer (found ${detectedVersion}). Update the agy CLI to show quota in the status bar.`
        : `Antigravity usage is unavailable because the agy CLI version could not be read. Update agy to ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer.`,
      'usage-unavailable',
      now()
    )
  }

  const result = await run(
    antigravityUsageArgsForVersion(supportedVersion),
    ANTIGRAVITY_USAGE_TIMEOUT_MS
  )
  return interpretAntigravityUsageResult(result, runtimeKey, now, options.signal)
}
