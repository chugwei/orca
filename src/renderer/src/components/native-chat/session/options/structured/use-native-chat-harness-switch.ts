import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import {
  normalizeAntigravityInstanceId,
  toOptionalAntigravityInstanceId
} from '../../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { NativeChatComposerPickedSwitch } from '../controls/native-chat-harness-switcher-options'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { StructuredAgentSessionTargetSelection } from '../../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  readNativeChatComposerDraft,
  setNativeChatComposerTargetSelection,
  subscribeToNativeChatComposerDraft
} from '../../../drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '../../../drafts/native-chat-draft-scope'
import type { NativeChatComposerTargetSelection } from '../../../drafts/native-chat-composer-draft-storage'
import {
  queuedAgentSwitch,
  type QueuedMessageCard
} from '../../../../../../../shared/agent-session/view/structured-agent-session-queued-cards'

export type NativeChatHarnessSwitchUnavailableReason = 'host-unsupported' | 'host-unreachable'

export type NativeChatHarnessSwitchUnavailable = {
  environmentId: string
  reason: NativeChatHarnessSwitchUnavailableReason
}

export type NativeChatHarnessSwitchControl = {
  /** Currently active harness of this chat on the host. */
  activeAgent: string
  /** Currently bound Antigravity instance id for the active chat, if non-default. */
  activeInstanceId?: string | null
  /** The pick of another agent (or Antigravity instance) the next send carries, or null. */
  pendingSwitch: NativeChatComposerPickedSwitch | null
  /** First waiting queued card that will move the chat to another agent, or null. */
  queuedSwitch?: { agent: string } | null
  /** Effective harness displayed in the composer switcher pill. */
  selectedAgent: string
  /** Effective Antigravity instance id displayed in the composer switcher pill. */
  selectedInstanceId?: string | null
  /** True while a composer selection is being applied. */
  switching: boolean
  /** Worktree owning this chat; used to load multi-agent inventory only when the popover opens. */
  worktreeId?: string
  /** Execution target owning this chat; used for remote detection when no worktreeId exists. */
  target?: RuntimeClientTarget
  /** Supplied entries for fixtures/tests; production loads lazily on popover open. */
  entries?: AgentPickerEntry[]
  /** Picks the composer's agent; every later send targets it until the next pick. */
  switchTo: (
    agent: string,
    options?: Readonly<Record<string, string>>,
    modelLabel?: string,
    harnessInstanceId?: string
  ) => Promise<boolean>
  /** What each send carries while switching is released: the pick, or the chat's own agent. */
  targetSelection?: StructuredAgentSessionTargetSelection
  /** Set only while the pick names another agent or instance than the chat runs. */
  pickedTargetSelection?: StructuredAgentSessionTargetSelection
  targetModelLabel?: string
  /** Why another agent can't be picked here; absent when it can. */
  unavailable?: NativeChatHarnessSwitchUnavailable
}

export function useNativeChatHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  activeAgent: string
  activeInstanceId?: string | null
  worktreeId?: string
  transportEnabled: boolean
  queuedCards?: readonly QueuedMessageCard[]
  onSwitched?: () => void
}): NativeChatHarnessSwitchControl | null {
  const {
    sessionId,
    target,
    activeAgent,
    activeInstanceId = null,
    worktreeId,
    transportEnabled,
    queuedCards
  } = args
  // Pass requireCurrentContact=true so closed remote chats read existing host status with 0 probes.
  const remoteCapability = useStructuredAgentSessionHostCapabilityState(
    target.kind === 'local' ? null : target,
    AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY,
    true
  )
  const released = isAgentSessionProviderSwitchReleased()
  const supported = target.kind === 'local' || remoteCapability === 'supported'
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const unavailable = useMemo<NativeChatHarnessSwitchUnavailable | undefined>(() => {
    if (!released || environmentId === null || remoteCapability === 'supported') {
      return undefined
    }
    return {
      environmentId,
      reason: remoteCapability === 'unknown' ? 'host-unreachable' : 'host-unsupported'
    }
  }, [released, environmentId, remoteCapability])
  // Why the draft: the pick must outlive remounts and restarts until a send carries it.
  const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
  // Unreleased or unsupported, nothing reads a pick, so typing never wakes this hook.
  const watchesPick = supported && released
  const subscribe = useCallback(
    (listener: () => void) =>
      watchesPick ? subscribeToNativeChatComposerDraft(scopeKey, listener) : () => {},
    [scopeKey, watchesPick]
  )
  const picked = useSyncExternalStore(subscribe, () =>
    watchesPick ? readNativeChatComposerDraft(scopeKey).targetSelection : undefined
  )

  // Discard a stored pick once the chat moves away from the agent it was stamped against, without clobbering a newer pick.
  useEffect(() => {
    if (!watchesPick || !picked) {
      return
    }
    const matchesActiveTarget =
      picked.agent === activeAgent &&
      (picked.agent !== 'antigravity' ||
        normalizeAntigravityInstanceId(picked.harnessInstanceId) ===
          normalizeAntigravityInstanceId(activeInstanceId))
    if (matchesActiveTarget || picked.pickedFromAgent !== activeAgent) {
      if (readNativeChatComposerDraft(scopeKey).targetSelection === picked) {
        setNativeChatComposerTargetSelection(scopeKey, undefined)
      }
    }
  }, [activeAgent, activeInstanceId, picked, scopeKey, watchesPick])

  const switchTo = useCallback(
    async (
      agent: string,
      options?: Readonly<Record<string, string>>,
      modelLabel?: string,
      harnessInstanceId?: string
    ): Promise<boolean> => {
      const normalizedTargetInstance =
        agent === 'antigravity' ? toOptionalAntigravityInstanceId(harnessInstanceId) : undefined
      const sameTarget =
        agent === activeAgent &&
        (agent !== 'antigravity' ||
          normalizeAntigravityInstanceId(normalizedTargetInstance) ===
            normalizeAntigravityInstanceId(activeInstanceId))
      if (unavailable) {
        return sameTarget
      }
      if (!transportEnabled || !isAgentSessionProviderSwitchReleased()) {
        return false
      }
      // A pick of the running agent/instance clears the stored pick; every send carries the active target by default.
      return setNativeChatComposerTargetSelection(
        scopeKey,
        sameTarget
          ? undefined
          : {
              agent,
              ...(normalizedTargetInstance ? { harnessInstanceId: normalizedTargetInstance } : {}),
              ...(options ? { options } : {}),
              ...(modelLabel ? { modelLabel } : {}),
              pickedFromAgent: activeAgent
            }
      )
    },
    [activeAgent, activeInstanceId, scopeKey, unavailable, transportEnabled]
  )

  const queuedSwitchAgent = queuedCards ? (queuedAgentSwitch(queuedCards)?.agent ?? null) : null

  return useMemo(() => {
    if (unavailable) {
      return {
        activeAgent,
        pendingSwitch: null,
        selectedAgent: activeAgent,
        switching: false,
        target,
        ...(worktreeId ? { worktreeId } : {}),
        unavailable,
        switchTo
      }
    }
    if (!supported) {
      return null
    }
    // Only picks stamped against the current agent apply; once the chat moves, stale picks stop applying.
    const sameAsActive =
      picked &&
      picked.agent === activeAgent &&
      (picked.agent !== 'antigravity' ||
        normalizeAntigravityInstanceId(picked.harnessInstanceId) ===
          normalizeAntigravityInstanceId(activeInstanceId))
    const current =
      picked && !sameAsActive && picked.pickedFromAgent === activeAgent ? picked : undefined
    const sendReleased = transportEnabled && released
    const selectedAgent = current?.agent ?? activeAgent
    const selectedInstanceId =
      selectedAgent === 'antigravity'
        ? current
          ? (current.harnessInstanceId ?? null)
          : activeInstanceId
        : null
    const defaultTargetSelection: StructuredAgentSessionTargetSelection = {
      agent: activeAgent,
      ...(activeAgent === 'antigravity' && activeInstanceId
        ? { harnessInstanceId: activeInstanceId }
        : {})
    }
    return {
      activeAgent,
      activeInstanceId,
      pendingSwitch: current ? pickedSwitchSummary(current) : null,
      queuedSwitch: queuedSwitchAgent ? { agent: queuedSwitchAgent } : null,
      selectedAgent,
      selectedInstanceId,
      switching: false,
      target,
      ...(worktreeId ? { worktreeId } : {}),
      switchTo,
      ...(sendReleased
        ? {
            targetSelection: current ? sendableTargetSelection(current) : defaultTargetSelection
          }
        : {}),
      ...(current
        ? {
            pickedTargetSelection: sendableTargetSelection(current),
            targetModelLabel: current.modelLabel
          }
        : {})
    }
  }, [
    unavailable,
    supported,
    released,
    activeAgent,
    activeInstanceId,
    picked,
    queuedSwitchAgent,
    target,
    worktreeId,
    switchTo,
    transportEnabled
  ])
}

function pickedSwitchSummary(
  picked: NativeChatComposerTargetSelection
): NativeChatComposerPickedSwitch {
  const { model, effort, fastMode, serviceTier } = picked.options ?? {}
  return {
    agent: picked.agent,
    ...(picked.harnessInstanceId ? { harnessInstanceId: picked.harnessInstanceId } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(fastMode ? { fastMode } : {}),
    ...(serviceTier ? { serviceTier } : {})
  }
}

function sendableTargetSelection(
  picked: NativeChatComposerTargetSelection
): StructuredAgentSessionTargetSelection {
  return {
    agent: picked.agent,
    ...(picked.harnessInstanceId ? { harnessInstanceId: picked.harnessInstanceId } : {}),
    ...(picked.options ? { options: picked.options } : {}),
    ...(picked.permissionMode ? { permissionMode: picked.permissionMode } : {})
  }
}
