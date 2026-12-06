import {
  instanceAuthMethodUsesOAuth,
  resolveAntigravityInstanceChatAuth,
  type AntigravityInstanceConfig
} from '../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { localAccountRuntimeTargetKey } from '../../../../shared/agent-accounts/local-account-runtime'
import type {
  AntigravityInstanceUsage,
  ProviderRateLimits
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { hasAntigravityChatApiKey } from '../../../antigravity/antigravity-chat-api-key-store'
import { envHasGeminiApiKey } from '../../../antigravity/antigravity-chat-credential'
import {
  prepareAntigravityInstanceHome,
  syncRefreshedInstanceCredentialsToVault
} from '../../../antigravity/antigravity-instance-credentials'
import {
  ANTIGRAVITY_INSTANCE_APP_DATA_DIR,
  antigravityInstanceEnvironment,
  antigravityInstanceHomePath,
  antigravityInstanceTokenFilePath
} from '../../../antigravity/antigravity-instance-home'
import { agyCredentialPresence } from '../../../antigravity/agy-credential-presence'
import type { AntigravityAccountService } from '../../../antigravity/native-account-service'
import { hostShellEnvironment } from '../../../runtime/agent-session/environment/structured-agent-shell-environment'
import {
  ANTIGRAVITY_MIN_USAGE_VERSION,
  ANTIGRAVITY_USAGE_ARGS,
  ANTIGRAVITY_USAGE_TIMEOUT_MS,
  antigravityCommandName
} from './antigravity-usage-command'
import {
  ANTIGRAVITY_SIGNED_OUT_REASON,
  antigravityUsageCancelled
} from './antigravity-usage-credential-gate'
import { antigravitySpawnFailureMessage } from './antigravity-usage-error'
import {
  interpretAntigravityUsageResult,
  type AntigravityUsageDependencies,
  type FetchAntigravityRateLimitsOptions
} from './antigravity-usage-fetcher'
import { prepareHostAntigravityRunner } from './antigravity-usage-host-program'

export function instanceHasNeonModel(models: readonly string[] | undefined): boolean {
  return Boolean(models?.some((id) => id.toLowerCase().includes('neon')))
}

function toInstanceUsage(input: {
  instanceConfig: AntigravityInstanceConfig
  email: string | null
  limits: ProviderRateLimits
  models?: readonly string[]
}): AntigravityInstanceUsage {
  const models = input.models ? [...input.models] : undefined
  return {
    instanceId: input.instanceConfig.id,
    accountId: input.instanceConfig.accountId?.trim() || null,
    email: input.email,
    session: input.limits.session,
    weekly: input.limits.weekly,
    ...(input.limits.buckets ? { buckets: input.limits.buckets } : {}),
    updatedAt: input.limits.updatedAt,
    status: input.limits.status,
    error: input.limits.error,
    ...(models ? { models, hasNeon: instanceHasNeonModel(models) } : {})
  }
}

export async function fetchAntigravityInstanceRateLimits(input: {
  instanceConfig: AntigravityInstanceConfig
  stateDirectory: string
  accountService: Pick<
    AntigravityAccountService,
    'getStoredAccount' | 'updateAccountCredentialsIfNewer'
  >
  dependencies?: AntigravityUsageDependencies &
    Pick<FetchAntigravityRateLimitsOptions, 'signal' | 'networkProxySettings'>
  models?: readonly string[]
}): Promise<AntigravityInstanceUsage> {
  const { instanceConfig, stateDirectory, accountService, dependencies = {}, models } = input
  const now = dependencies.now ?? Date.now
  const buildResult = (limits: ProviderRateLimits, email: string | null = null) =>
    toInstanceUsage({ instanceConfig, email, limits, models })

  if (!instanceConfig.enabled) {
    return buildResult({
      provider: 'antigravity',
      session: null,
      weekly: null,
      updatedAt: now(),
      error: 'Instance is disabled.',
      status: 'unavailable'
    })
  }
  if (dependencies.signal?.aborted) {
    return buildResult(antigravityUsageCancelled(now()))
  }

  const instanceHomePath = antigravityInstanceHomePath(stateDirectory, instanceConfig.id)
  const tokenFilePath = antigravityInstanceTokenFilePath(instanceHomePath)
  const resolveBaseEnv = dependencies.resolveEnvironment ?? (() => hostShellEnvironment())
  const baseEnvRaw = await resolveBaseEnv()
  const baseEnv: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseEnvRaw)) {
    if (value !== undefined) {
      baseEnv[key] = value
    }
  }
  const instanceEnv = antigravityInstanceEnvironment(instanceHomePath, baseEnv)
  const auth = resolveAntigravityInstanceChatAuth(instanceConfig)

  if (!instanceAuthMethodUsesOAuth(instanceConfig.authMethod)) {
    if (auth.method === 'gemini-api-key') {
      const hasSaved = await hasAntigravityChatApiKey(instanceConfig.apiKeyRef)
      const hasKey = hasSaved || envHasGeminiApiKey(instanceEnv)
      return buildResult({
        provider: 'antigravity',
        session: null,
        weekly: null,
        updatedAt: now(),
        error: hasKey
          ? 'API key billing does not expose OAuth quota limits.'
          : 'No Gemini API key configured for this instance.',
        status: 'unavailable'
      })
    }
    return buildResult({
      provider: 'antigravity',
      session: null,
      weekly: null,
      updatedAt: now(),
      error: 'Agent Platform billing does not expose OAuth quota limits.',
      status: 'unavailable'
    })
  }

  const accountId = instanceConfig.accountId?.trim()
  if (!accountId) {
    return buildResult({
      provider: 'antigravity',
      session: null,
      weekly: null,
      updatedAt: now(),
      error: 'No Google account is bound to this instance.',
      status: 'unavailable'
    })
  }

  const stored = await accountService.getStoredAccount(accountId)
  if (!stored) {
    return buildResult({
      provider: 'antigravity',
      session: null,
      weekly: null,
      updatedAt: now(),
      error: `Bound Google account "${accountId}" was not found in Orca's vault.`,
      status: 'unavailable'
    })
  }

  const email = stored.email ?? null
  try {
    await prepareAntigravityInstanceHome({
      instanceHomePath,
      instanceConfig,
      auth,
      env: instanceEnv,
      accountService,
      linkSkillsAndRules: false
    })
    if (dependencies.signal?.aborted) {
      return buildResult(antigravityUsageCancelled(now()), email)
    }

    const command = antigravityCommandName()
    const hostRunner = await prepareHostAntigravityRunner(command, {
      ...dependencies,
      resolveEnvironment: async () => instanceEnv
    })
    if (!hostRunner) {
      return buildResult(
        {
          provider: 'antigravity',
          session: null,
          weekly: null,
          updatedAt: now(),
          error: `Antigravity usage is not available. The Antigravity CLI (\`${command}\`) was not found on this machine.`,
          status: 'unavailable'
        },
        email
      )
    }

    const presence = dependencies.checkCredentialPresence
      ? await dependencies.checkCredentialPresence({
          homePath: instanceHomePath,
          env: hostRunner.env,
          platform: hostRunner.platform,
          signal: dependencies.signal
        })
      : await agyCredentialPresence(instanceHomePath, {
          env: hostRunner.env,
          tokenFilePath,
          signal: dependencies.signal
        })

    if (presence !== 'present') {
      return buildResult(
        {
          provider: 'antigravity',
          session: null,
          weekly: null,
          updatedAt: now(),
          error: ANTIGRAVITY_SIGNED_OUT_REASON,
          status: 'unavailable'
        },
        email
      )
    }

    const versionCheck = await hostRunner.verifyVersion()
    if (!versionCheck.supported) {
      return buildResult(
        {
          provider: 'antigravity',
          session: null,
          weekly: null,
          updatedAt: now(),
          error: versionCheck.version
            ? `Antigravity usage needs agy ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer (found ${versionCheck.version}).`
            : `Antigravity usage is unavailable because the agy CLI version could not be read. Update agy to ${ANTIGRAVITY_MIN_USAGE_VERSION} or newer.`,
          status: 'unavailable'
        },
        email
      )
    }

    const runtimeKey = `${localAccountRuntimeTargetKey({ runtime: 'host', wslDistro: null })}:instance:${instanceConfig.id}`
    const result = await hostRunner.run(
      [
        '--gemini-dir',
        instanceHomePath,
        '--app-data-dir',
        ANTIGRAVITY_INSTANCE_APP_DATA_DIR,
        ...ANTIGRAVITY_USAGE_ARGS
      ],
      ANTIGRAVITY_USAGE_TIMEOUT_MS
    )
    const limits = interpretAntigravityUsageResult(result, runtimeKey, now)
    // Persist any OAuth refresh `agy -p /usage` performed inside this instance sandbox back into Vault.
    await syncRefreshedInstanceCredentialsToVault(
      instanceHomePath,
      accountId,
      accountService
    ).catch(() => false)
    return buildResult(limits, email)
  } catch (error) {
    return buildResult(
      {
        provider: 'antigravity',
        session: null,
        weekly: null,
        updatedAt: now(),
        error: antigravitySpawnFailureMessage(error),
        status: 'error'
      },
      email
    )
  }
}
