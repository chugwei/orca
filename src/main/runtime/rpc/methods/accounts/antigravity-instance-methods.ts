import { defineMethod } from '../../core'
import {
  AntigravityChatApiKeySaveParams,
  AntigravityInstanceApiKeyRefParams,
  AntigravityInstanceTargetParams
} from '../../../../../shared/rpc-contract/accounts/antigravity-accounts-params'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { resolveHostStructuredAgentLaunchEnvironment } from '../../../agent-session/launch/structured-agent-launch-support'
import { stopStructuredAgentChats } from '../../../agent-session/lifecycle/structured-agent-chat-stop'
import {
  clearAntigravityChatApiKey,
  readAntigravityChatApiKeyStatus,
  storeAntigravityChatApiKey
} from '../../../../antigravity/antigravity-chat-api-key'
import {
  onAntigravityChatApiKeyChanged,
  savedChatAuthUsesGeminiApiKey
} from '../../../../antigravity/antigravity-chat-route'
import { agentModelCatalogStore } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { antigravityChatSignIn } from '../../../../antigravity/antigravity-chat-account'

const instanceLaunchEnv = (runtime: OrcaRuntimeService) => () =>
  resolveHostStructuredAgentLaunchEnvironment('antigravity', runtime.requireStore().getSettings())

const applyApiKeyChange = async (runtime: OrcaRuntimeService, change: () => Promise<void>) => {
  await change()
  onAntigravityChatApiKeyChanged()
  agentModelCatalogStore.clearAgentUnavailable('antigravity', 'notSignedIn')
  antigravityChatSignIn.set({ ...antigravityChatSignIn.get().value })
  if (savedChatAuthUsesGeminiApiKey(runtime.requireStore().getSettings().antigravityChatAuth)) {
    await stopStructuredAgentChats('antigravity', 'Antigravity').catch((e: unknown) =>
      console.warn('[antigravity] chats kept old key:', e)
    )
  }
  return readAntigravityChatApiKeyStatus(instanceLaunchEnv(runtime))
}

export const ANTIGRAVITY_INSTANCE_METHODS = [
  defineMethod({
    name: 'accounts.antigravityChatApiKeyStatus',
    permission: 'accounts-admin',
    params: null,
    handler: (_, ctx) => readAntigravityChatApiKeyStatus(instanceLaunchEnv(ctx.runtime))
  }),
  defineMethod({
    name: 'accounts.antigravityChatApiKeySave',
    permission: 'accounts-admin',
    params: AntigravityChatApiKeySaveParams,
    handler: ({ apiKey, apiKeyRef }, ctx) =>
      applyApiKeyChange(ctx.runtime, () => storeAntigravityChatApiKey(apiKey, apiKeyRef))
  }),
  defineMethod({
    name: 'accounts.antigravityChatApiKeyClear',
    permission: 'accounts-admin',
    params: null,
    handler: (_, ctx) => applyApiKeyChange(ctx.runtime, clearAntigravityChatApiKey)
  }),
  defineMethod({
    name: 'accounts.antigravityInstanceApiKeyStatus',
    permission: 'accounts-admin',
    params: AntigravityInstanceApiKeyRefParams,
    handler: ({ apiKeyRef }, ctx) =>
      readAntigravityChatApiKeyStatus(instanceLaunchEnv(ctx.runtime), apiKeyRef)
  }),
  defineMethod({
    name: 'accounts.antigravityInstanceApiKeyClear',
    permission: 'accounts-admin',
    params: AntigravityInstanceApiKeyRefParams,
    handler: async ({ apiKeyRef }, ctx) => {
      await clearAntigravityChatApiKey(apiKeyRef)
      return readAntigravityChatApiKeyStatus(instanceLaunchEnv(ctx.runtime), apiKeyRef)
    }
  }),
  defineMethod({
    name: 'accounts.antigravityInstanceRefresh',
    permission: 'accounts-admin',
    params: AntigravityInstanceTargetParams,
    handler: async ({ instanceId }, ctx) => {
      const rateLimits = ctx.runtime.getUsageRateLimits()
      return rateLimits ? rateLimits.refreshAntigravityInstance(instanceId) : null
    }
  })
] as const
