import { defineMethod } from '../../core'
import {
  AntigravityInstanceApiKeyRefParams,
  AntigravityInstanceTargetParams
} from '../../../../../shared/rpc-contract/accounts/antigravity-accounts-params'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { resolveHostStructuredAgentLaunchEnvironment } from '../../../agent-session/launch/structured-agent-launch-support'
import {
  clearAntigravityChatApiKey,
  readAntigravityChatApiKeyStatus
} from '../../../../antigravity/antigravity-chat-api-key'

const instanceLaunchEnv = (runtime: OrcaRuntimeService) => () =>
  resolveHostStructuredAgentLaunchEnvironment('antigravity', runtime.requireStore().getSettings())

export const ANTIGRAVITY_INSTANCE_METHODS = [
  defineMethod({
    name: 'accounts.antigravityInstanceApiKeyStatus',
    permission: 'accounts-admin',
    share: 'not-shared',
    params: AntigravityInstanceApiKeyRefParams,
    handler: ({ apiKeyRef }, ctx) =>
      readAntigravityChatApiKeyStatus(instanceLaunchEnv(ctx.runtime), apiKeyRef)
  }),
  defineMethod({
    name: 'accounts.antigravityInstanceApiKeyClear',
    permission: 'accounts-admin',
    share: 'not-shared',
    params: AntigravityInstanceApiKeyRefParams,
    handler: async ({ apiKeyRef }, ctx) => {
      await clearAntigravityChatApiKey(apiKeyRef)
      return readAntigravityChatApiKeyStatus(instanceLaunchEnv(ctx.runtime), apiKeyRef)
    }
  }),
  defineMethod({
    name: 'accounts.antigravityInstanceRefresh',
    permission: 'accounts-admin',
    share: 'not-shared',
    params: AntigravityInstanceTargetParams,
    handler: async ({ instanceId }, ctx) => {
      const rateLimits = ctx.runtime.getUsageRateLimits()
      return rateLimits ? rateLimits.refreshAntigravityInstance(instanceId) : null
    }
  })
] as const
