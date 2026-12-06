import {
  ANTIGRAVITY_INSTANCE_ACCENT_COLORS,
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  isDefaultAntigravityInstanceId,
  normalizeAntigravityInstanceId,
  type AntigravityInstanceAccentColor,
  type AntigravityInstanceAuthMethod,
  type AntigravityInstanceConfig
} from '../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { AntigravityAccountSummary } from '../../../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import { formatResetDuration } from '../../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import type {
  AntigravityInstanceUsage,
  RateLimitWindow
} from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'

export const ANTIGRAVITY_INSTANCE_ACCENT_DOT_CLASSES: Record<
  AntigravityInstanceAccentColor,
  string
> = {
  blue: 'bg-blue-500 dark:bg-blue-400',
  emerald: 'bg-emerald-500 dark:bg-emerald-400',
  amber: 'bg-amber-500 dark:bg-amber-400',
  violet: 'bg-violet-500 dark:bg-violet-400',
  rose: 'bg-rose-500 dark:bg-rose-400',
  cyan: 'bg-cyan-500 dark:bg-cyan-400'
}

export function normalizeAntigravityAccentColor(color?: string): AntigravityInstanceAccentColor {
  return ANTIGRAVITY_INSTANCE_ACCENT_COLORS.find((candidate) => candidate === color) ?? 'blue'
}

export function antigravityInstanceAccentDotClass(color?: string): string {
  return ANTIGRAVITY_INSTANCE_ACCENT_DOT_CLASSES[normalizeAntigravityAccentColor(color)]
}

export function sortAntigravityInstances(
  instances: Record<string, AntigravityInstanceConfig> | undefined
): AntigravityInstanceConfig[] {
  if (!instances) {
    return []
  }
  return Object.values(instances)
    .filter((entry) => !isDefaultAntigravityInstanceId(entry.id))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id))
}

export function enabledAntigravityInstances(
  instances: Record<string, AntigravityInstanceConfig> | undefined
): AntigravityInstanceConfig[] {
  return sortAntigravityInstances(instances).filter((entry) => entry.enabled)
}

export function resolveAntigravityInstanceDisplay(
  instances: Record<string, AntigravityInstanceConfig> | undefined,
  instanceId: string | null | undefined
): AntigravityInstanceConfig | null {
  const normalized = normalizeAntigravityInstanceId(instanceId)
  if (normalized === DEFAULT_ANTIGRAVITY_INSTANCE_ID) {
    return null
  }
  return instances?.[normalized] ?? null
}

export function formatInstanceWindowSummary(
  window: RateLimitWindow | null,
  now: number
): { remainingPercent: number; resetDuration: string | null } | null {
  if (!window) {
    return null
  }
  const remainingPercent = Math.max(0, Math.min(100, Math.round(100 - window.usedPercent)))
  const resetDuration =
    window.resetsAt !== null && window.resetsAt > now
      ? formatResetDuration(window.resetsAt - now)
      : null
  return { remainingPercent, resetDuration }
}

export function antigravityInstanceAuthSummary(
  instance: AntigravityInstanceConfig,
  accounts: readonly AntigravityAccountSummary[],
  usage?: AntigravityInstanceUsage
): string {
  const method: AntigravityInstanceAuthMethod = instance.authMethod ?? 'oauth-personal'
  if (method === 'gemini-api-key') {
    return 'Gemini API key'
  }
  if (method === 'agent-platform') {
    return instance.gcpProject ? `Vertex (${instance.gcpProject})` : 'Google Cloud'
  }
  const matched =
    (instance.accountId ? accounts.find((a) => a.id === instance.accountId) : undefined) ?? null
  const email = matched?.email ?? usage?.email ?? null
  if (email) {
    return email
  }
  return method === 'oauth-business'
    ? 'Workspace account (unassigned)'
    : 'Google account (unassigned)'
}

export function slugifyAntigravityInstanceId(displayName: string): string {
  const slug = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  if (!slug || slug === DEFAULT_ANTIGRAVITY_INSTANCE_ID) {
    return ''
  }
  return slug
}
