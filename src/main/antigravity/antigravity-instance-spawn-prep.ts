import type { AntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import type { AntigravityInstanceConfig } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  agentSessionAccountHomePath,
  type AgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isAntigravityInstanceAccountHome } from './antigravity-instance-home'
import { syncRefreshedInstanceCredentialsToVault } from './antigravity-instance-credentials'

export function scheduleInstanceVaultSync(
  home: AgentSessionAccountHome | undefined,
  accountId: string | undefined
): void {
  const homePath = home ? agentSessionAccountHomePath(home) : null
  if (!home || !homePath || !accountId || !isAntigravityInstanceAccountHome(home)) {
    return
  }
  void import('./native-account-host')
    .then(({ getAntigravityAccountService }) => getAntigravityAccountService({ runtime: 'host' }))
    .then((accountService) =>
      syncRefreshedInstanceCredentialsToVault(homePath, accountId, accountService)
    )
    .catch(() => undefined)
}

export function buildAcpSharedServerAuthSignature(
  antigravityChatAuth: AntigravityChatAuthConfig | undefined,
  instanceConfig: AntigravityInstanceConfig | undefined
): string | undefined {
  if (!antigravityChatAuth && !instanceConfig) {
    return undefined
  }
  return JSON.stringify({
    ...antigravityChatAuth,
    ...(instanceConfig
      ? {
          instanceId: instanceConfig.id,
          accountId: instanceConfig.accountId ?? null,
          apiKeyRef: instanceConfig.apiKeyRef ?? null
        }
      : {})
  })
}

export function sharedLaunchAccountKey(launch: {
  spec: { launchAccount?: { usedBy?: (launch: never) => boolean; current: () => string | null } }
  preparedAccount?: { key?: string } | { foreign: true }
}): string | undefined {
  const { launchAccount: account } = launch.spec
  const prepared = launch.preparedAccount
  const foreign = prepared !== undefined && 'foreign' in prepared
  const login = prepared && !('foreign' in prepared) ? prepared : undefined
  return account?.usedBy?.(launch as never) === false || foreign
    ? undefined
    : (login?.key ?? account?.current() ?? undefined)
}

export function createRefreshTracker() {
  let pending: Promise<unknown> | null = null
  return {
    track: async <T>(run: Promise<T>): Promise<T> => {
      pending = run
      try {
        return await run
      } finally {
        if (pending === run) {
          pending = null
        }
      }
    },
    settle: () => pending?.catch(() => undefined)
  }
}
