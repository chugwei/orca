import { join } from 'node:path'
import { resolveAntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import {
  instanceAuthMethodUsesOAuth,
  type AntigravityInstanceConfig
} from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  requireLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { AcpListingRefused } from '../acp/discovery/acp-listing-account'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { agyOrcaHomeArgs } from './antigravity-agy-orca-home'
import { scrubAgyOrcaHomeEnvironment } from './antigravity-agy-orca-home-environment'
import { AntigravitySignInSentence } from './antigravity-chat-account'
import { hasAntigravityChatApiKey } from './antigravity-chat-api-key-store'
import { envHasGeminiApiKey } from './antigravity-chat-credential'
import { savedChatAuthUsesAgyLogin } from './antigravity-chat-route'
import { antigravityBillingAccountId } from './agy-usage-limit-accounts'
import { prepareAntigravityInstanceHome } from './antigravity-instance-credentials'
import {
  ANTIGRAVITY_INSTANCE_APP_DATA_DIR,
  ANTIGRAVITY_INSTANCE_ENV_VAR,
  antigravityInstanceEnvironment,
  antigravityInstanceTokenFilePath,
  isAntigravityInstanceAccountHome
} from './antigravity-instance-home'

export function scrubAgyInstanceEnvironment(
  env: Record<string, string>,
  inherited: NodeJS.ProcessEnv,
  auth?: ReturnType<typeof resolveAntigravityChatAuthConfig>,
  platform: NodeJS.Platform = process.platform
): string[] {
  const removed = scrubAgyOrcaHomeEnvironment(env, inherited, auth, platform).filter(
    (key) => (platform === 'win32' ? key.toUpperCase() : key) !== 'AGY_ACP_FORCE_FILE_STORAGE'
  )
  env.AGY_ACP_FORCE_FILE_STORAGE = '1'
  return removed
}

function buildMissingKeyMessage(
  instanceConfig: AntigravityInstanceConfig | undefined,
  hasSaved: boolean
): string {
  const label = instanceConfig?.displayName ?? 'Antigravity instance'
  return hasSaved
    ? `The Gemini API key saved for "${label}" can't be decrypted on this computer. Save it again under Settings → Accounts.`
    : `No Gemini API key is saved for "${label}". Add a key under Settings → Accounts.`
}

export function createAntigravityInstanceLaunchSpec(input: {
  baseAgySpec: AcpLaunchSpec
  orcaHomeTemplate: AcpLaunchSpec
  home: AgentSessionAccountHome
  modelDiscovery: AcpLaunchSpec['modelDiscovery']
}): AcpLaunchSpec | null {
  const { baseAgySpec, orcaHomeTemplate, home, modelDiscovery } = input
  if (!isAntigravityInstanceAccountHome(home)) {
    return null
  }
  const instanceHomePath = requireLegacyAgentSessionAccountHome(home).path
  return {
    ...orcaHomeTemplate,
    args: (options) => [...baseAgySpec.args(options), ...agyOrcaHomeArgs(home)],
    env: { AGY_ACP_FORCE_FILE_STORAGE: '1' },
    scrubEnvironment: scrubAgyInstanceEnvironment,
    modelDiscovery,
    modelConfigFiles: () => [
      antigravityInstanceTokenFilePath(instanceHomePath),
      join(instanceHomePath, ANTIGRAVITY_INSTANCE_APP_DATA_DIR, 'settings.json')
    ],
    // Isolated instances never share global account switches or global ACP launch gates.
    launchGate: undefined,
    launchAccount: {
      atLaunch: async () => '',
      current: () => null,
      target: () => null,
      usedBy: (launch) =>
        !launch.antigravityChatAuth || savedChatAuthUsesAgyLogin(launch.antigravityChatAuth),
      launchedId: (launch, accountKey) =>
        antigravityBillingAccountId(launch.antigravityChatAuth, accountKey, false)
    },
    account: {
      pin: { accountHomeVariable: ANTIGRAVITY_INSTANCE_ENV_VAR },
      resolve: async () => home,
      environment: (_accountHome, env) => antigravityInstanceEnvironment(instanceHomePath, env),
      prepare: async (
        env,
        config,
        assertCurrent,
        purpose = 'chat',
        _envToDelete,
        instanceConfig
      ) => {
        const auth = resolveAntigravityChatAuthConfig(config)
        const targetEnv = antigravityInstanceEnvironment(instanceHomePath, env)
        if (auth.method === 'gemini-api-key' && !envHasGeminiApiKey(targetEnv)) {
          const hasSaved = await hasAntigravityChatApiKey(instanceConfig?.apiKeyRef)
          const text = buildMissingKeyMessage(instanceConfig, hasSaved)
          throw purpose === 'listing'
            ? new AcpListingRefused(text)
            : new AntigravitySignInSentence(text)
        }
        const accountId = instanceConfig?.accountId?.trim()
        if (instanceAuthMethodUsesOAuth(instanceConfig?.authMethod) && !accountId) {
          const label = instanceConfig?.displayName ?? 'this instance'
          const text = `Antigravity instance "${label}" has no Google account bound. Bind an account under Settings → Accounts.`
          throw purpose === 'listing'
            ? new AcpListingRefused(text)
            : new AntigravitySignInSentence(text)
        }
        const { getAntigravityAccountService } = await import('./native-account-host')
        const accountService = await getAntigravityAccountService({ runtime: 'host' })
        const prepared = await prepareAntigravityInstanceHome({
          instanceHomePath,
          instanceConfig: instanceConfig ?? null,
          auth,
          env: targetEnv,
          accountService,
          linkSkillsAndRules: true,
          assertCurrent
        })
        return prepared.accountId
          ? { key: prepared.accountId, target: prepared.accountId }
          : undefined
      }
    }
  }
}
