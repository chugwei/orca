import { readPersistedCredentialFlags } from './service-window-lifecycle'
import type { LocalAccountRuntimeTarget } from '../../../shared/agent-accounts/local-account-runtime'
import type { AntigravityInstanceConfig } from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type {
  AntigravityAccountUsage,
  AntigravityInstanceUsage,
  InactiveAccountUsage,
  InactiveAntigravityRead,
  RateLimitState
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { enrichAntigravityInstancesWithModels } from './antigravity-instances-usage'
import type { AccountStreamUsage } from './service-publication'
import type { InternalRateLimitState } from './service-types'

export async function readAccountStreamUsageSnapshot(input: {
  revision: number
  state: InternalRateLimitState
  openCodeGoApiKeyConfigured: boolean
  grokAuthConfigured: boolean
  cursorAuthConfigured: boolean
  copilotAuthConfigured: boolean
  claudeTarget: RateLimitState['claudeTarget']
  codexTarget: RateLimitState['codexTarget']
  antigravityTarget: LocalAccountRuntimeTarget
  inactiveClaudeAccounts: InactiveAccountUsage[]
  inactiveCodexAccounts: InactiveAccountUsage[]
  antigravityAccounts: AntigravityAccountUsage[]
  inactiveAntigravityReads: InactiveAntigravityRead[]
  antigravityInstancesResolver?: () => {
    stateDirectory: string
    instances: Readonly<Record<string, AntigravityInstanceConfig>>
  }
  antigravityInstances: Readonly<Record<string, AntigravityInstanceUsage>>
}): Promise<AccountStreamUsage> {
  const persisted = await readPersistedCredentialFlags()
  const resolved = input.antigravityInstancesResolver?.()
  return {
    usageRevision: input.revision,
    rateLimits: {
      ...input.state,
      ...persisted,
      opencodeGoApiKeyConfigured: input.openCodeGoApiKeyConfigured,
      grokAuthConfigured: input.grokAuthConfigured,
      cursorAuthConfigured: input.cursorAuthConfigured,
      copilotAuthConfigured: input.copilotAuthConfigured,
      claudeTarget: input.claudeTarget,
      codexTarget: input.codexTarget,
      antigravityTarget: input.antigravityTarget,
      inactiveClaudeAccounts: input.inactiveClaudeAccounts,
      inactiveCodexAccounts: input.inactiveCodexAccounts,
      antigravityAccounts: input.antigravityAccounts,
      inactiveAntigravityReads: input.inactiveAntigravityReads,
      antigravityInstances: enrichAntigravityInstancesWithModels(
        resolved?.stateDirectory,
        resolved?.instances,
        input.antigravityInstances
      )
    }
  }
}
