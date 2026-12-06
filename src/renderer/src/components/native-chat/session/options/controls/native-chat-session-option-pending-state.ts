import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { resolveAntigravityInstanceDisplay } from '@/components/settings/accounts/providers/antigravity-instance-display'
import type { AntigravityInstanceConfig } from '../../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'

/** A descriptor write in flight; its value shows until it settles. */
export type PendingPick = { id: string; value?: SessionOptionValue }
export const NO_PENDING_PICKS: ReadonlyMap<string, PendingPick> = new Map()

// Show pending picks in place while open; refusal restores the host snapshot.
export function withPendingValue(
  descriptor: SessionOptionDescriptor,
  pending: PendingPick | null
): SessionOptionDescriptor {
  if (pending?.id !== descriptor.id) {
    return descriptor
  }
  const { kind } = descriptor
  if (kind.type === 'select' && typeof pending.value === 'string') {
    return {
      ...descriptor,
      valueSource: 'dispatched',
      kind: { ...kind, currentValue: pending.value }
    }
  }
  if (kind.type === 'boolean' && typeof pending.value === 'boolean') {
    return {
      ...descriptor,
      valueSource: 'dispatched',
      kind: { ...kind, currentValue: pending.value }
    }
  }
  return descriptor
}

// Keep visible value text inside the accessible name for voice control (WCAG 2.5.3).
export function pillAccessibleName(title: string, value: string, t: Translate = translate): string {
  return value === title
    ? title
    : t('components.native-chat.composer.pillAccessibleName', '{{value0}} {{value1}}', {
        value0: title,
        value1: value
      })
}

export function formatHarnessDisplayName(
  agentId: string,
  instanceId: string | null | undefined,
  instances: Record<string, AntigravityInstanceConfig> | undefined
): string {
  const inst =
    agentId === 'antigravity' ? resolveAntigravityInstanceDisplay(instances, instanceId) : null
  const base = structuredAgentLabel(agentId)
  return inst ? `${base} (${inst.displayName})` : base
}
