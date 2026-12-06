import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import type { AntigravityChatAuthConfig } from './antigravity-chat-auth-config'

export const DEFAULT_ANTIGRAVITY_INSTANCE_ID = 'antigravity'

export const ANTIGRAVITY_INSTANCE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/

export const ANTIGRAVITY_INSTANCE_AUTH_METHODS = [
  'oauth-personal',
  'oauth-business',
  'gemini-api-key',
  'agent-platform'
] as const

export type AntigravityInstanceAuthMethod = (typeof ANTIGRAVITY_INSTANCE_AUTH_METHODS)[number]

export const ANTIGRAVITY_INSTANCE_ACCENT_COLORS = [
  'blue',
  'emerald',
  'amber',
  'violet',
  'rose',
  'cyan'
] as const

export type AntigravityInstanceAccentColor = (typeof ANTIGRAVITY_INSTANCE_ACCENT_COLORS)[number]

export const AntigravityInstanceAuthMethodSchema = lazyZodSchema(() =>
  z.enum(ANTIGRAVITY_INSTANCE_AUTH_METHODS)
)

export const AntigravityInstanceIdSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(ANTIGRAVITY_INSTANCE_ID_PATTERN, 'Invalid Antigravity instance ID')
)

export const AntigravityInstanceConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    id: AntigravityInstanceIdSchema,
    displayName: z.string().trim().min(1).max(80),
    accentColor: z.string().trim().min(1).max(32).optional(),
    enabled: z.boolean(),
    accountId: z.string().trim().min(1).max(255).optional(),
    authMethod: AntigravityInstanceAuthMethodSchema.optional(),
    apiKeyRef: z.string().trim().min(1).max(128).optional(),
    gcpProject: z.string().trim().max(255).optional(),
    gcpLocation: z.string().trim().max(255).optional()
  })
)

export type AntigravityInstanceConfig = z.infer<typeof AntigravityInstanceConfigSchema>

export const AntigravityInstanceMapSchema = lazyZodSchema(() =>
  z.record(z.string(), AntigravityInstanceConfigSchema)
)

export function isValidAntigravityInstanceId(id: unknown): id is string {
  return typeof id === 'string' && ANTIGRAVITY_INSTANCE_ID_PATTERN.test(id.trim())
}

export function isDefaultAntigravityInstanceId(id: string | null | undefined): boolean {
  const trimmed = typeof id === 'string' ? id.trim() : ''
  return trimmed.length === 0 || trimmed === DEFAULT_ANTIGRAVITY_INSTANCE_ID
}

export function normalizeAntigravityInstanceId(id: string | null | undefined): string {
  const trimmed = typeof id === 'string' ? id.trim() : ''
  if (!trimmed || trimmed === DEFAULT_ANTIGRAVITY_INSTANCE_ID) {
    return DEFAULT_ANTIGRAVITY_INSTANCE_ID
  }
  return isValidAntigravityInstanceId(trimmed) ? trimmed : DEFAULT_ANTIGRAVITY_INSTANCE_ID
}

export function toOptionalAntigravityInstanceId(id: string | null | undefined): string | undefined {
  const normalized = normalizeAntigravityInstanceId(id)
  return normalized === DEFAULT_ANTIGRAVITY_INSTANCE_ID ? undefined : normalized
}

export function normalizeAntigravityInstances(
  value: unknown
): Record<string, AntigravityInstanceConfig> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const normalized: Record<string, AntigravityInstanceConfig> = {}
  for (const [rawKey, rawEntry] of Object.entries(value)) {
    const parsed = AntigravityInstanceConfigSchema.safeParse(rawEntry)
    if (!parsed.success) {
      continue
    }
    const id = parsed.data.id.trim()
    // Keep the reserved `'antigravity'` ID as the built-in default host instance.
    if (
      id === DEFAULT_ANTIGRAVITY_INSTANCE_ID ||
      (rawKey.trim() !== id && rawKey.trim().length > 0)
    ) {
      continue
    }
    normalized[id] = {
      ...parsed.data,
      id
    }
  }
  return normalized
}

export function resolveAntigravityInstanceConfig(
  instances: Readonly<Record<string, AntigravityInstanceConfig>> | undefined,
  instanceId: string | null | undefined
): AntigravityInstanceConfig | null {
  const id = toOptionalAntigravityInstanceId(instanceId)
  if (!id || !instances) {
    return null
  }
  const entry = instances[id]
  return entry && entry.id === id ? entry : null
}

/**
 * Parses CLI/RPC agent strings such as `'antigravity'` or `'antigravity:work'` alongside an
 * optional explicit instance selector.
 */
export function parseAntigravityAgentTarget(
  agent: string,
  explicitInstanceId?: string | null
): { agent: string; instanceId?: string } {
  const trimmedAgent = agent.trim()
  const explicit = toOptionalAntigravityInstanceId(explicitInstanceId)
  if (!trimmedAgent.startsWith('antigravity:')) {
    return {
      agent: trimmedAgent,
      ...(trimmedAgent === DEFAULT_ANTIGRAVITY_INSTANCE_ID && explicit
        ? { instanceId: explicit }
        : {})
    }
  }
  const suffix = trimmedAgent.slice('antigravity:'.length).trim()
  const parsedInstance = toOptionalAntigravityInstanceId(suffix)
  return {
    agent: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
    ...((explicit ?? parsedInstance) ? { instanceId: explicit ?? parsedInstance } : {})
  }
}

export function formatAgentCatalogInstanceKey(agent: string, instanceId?: string | null): string {
  if (agent !== DEFAULT_ANTIGRAVITY_INSTANCE_ID) {
    return agent
  }
  const normalized = normalizeAntigravityInstanceId(instanceId)
  return `${agent}:${normalized}`
}

export function resolveAntigravityInstanceChatAuth(
  config: Pick<AntigravityInstanceConfig, 'authMethod' | 'gcpProject' | 'gcpLocation'>
): AntigravityChatAuthConfig {
  const method = config.authMethod ?? 'oauth-personal'
  const gcpProject = config.gcpProject?.trim() || undefined
  const gcpLocation = config.gcpLocation?.trim() || undefined
  if (method === 'oauth-business') {
    if (gcpProject && gcpLocation) {
      return { method: 'oauth-business', gcpProject, gcpLocation }
    }
    return { method: 'oauth-personal', gcpProject, gcpLocation }
  }
  return {
    method,
    ...(gcpProject ? { gcpProject } : {}),
    ...(gcpLocation ? { gcpLocation } : {})
  }
}

export function instanceAuthMethodUsesOAuth(method?: AntigravityInstanceAuthMethod): boolean {
  return !method || method === 'oauth-personal' || method === 'oauth-business'
}
