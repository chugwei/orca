import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { useTranslate } from '@/i18n/use-translate'
import { structuredSessionOperationId } from '../../structured/writes/structured-agent-session-operation-id'
import { structuredAgentSessionPayloadFingerprint } from '../../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import type {
  AgentSessionMutationResult,
  AgentSessionPendingProviderSwitchSummary,
  AgentSessionSwitchProviderResult
} from '../../../../../../../shared/agent-session/agent-session-wire'
import { toOptionalAntigravityInstanceId } from '../../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'

export type NativeChatHarnessSwitchControl = {
  /** Currently active harness of this chat on the host. */
  activeAgent: string
  /** Currently bound Antigravity instance id for the active chat, if non-default. */
  activeInstanceId?: string | null
  /** Staged harness while a running turn finishes on `activeAgent`, or null. */
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | null
  /** Effective harness displayed in the composer switcher pill. */
  selectedAgent: string
  /** Effective Antigravity instance id displayed in the composer switcher pill. */
  selectedInstanceId?: string | null
  /** True while a switchProvider RPC is in flight. */
  switching: boolean
  /** Worktree owning this chat; used to load multi-agent inventory only when the popover opens. */
  worktreeId?: string
  /** Execution target owning this chat; used for remote detection when no worktreeId exists. */
  target?: RuntimeClientTarget
  /** Supplied entries for fixtures/tests; production loads lazily on popover open. */
  entries?: AgentPickerEntry[]
  /** Requests an in-chat harness switch (immediate if idle, staged if a turn is running). */
  switchTo: (
    agent: string,
    options?: Readonly<Record<string, string>>,
    harnessInstanceId?: string
  ) => Promise<boolean>
}

async function requestHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  fence: number | null
  agent: string
  harnessInstanceId?: string
  options?: Readonly<Record<string, string>>
  fallbackError: string
}): Promise<boolean> {
  try {
    const cleanOptions =
      args.options && Object.keys(args.options).length > 0 ? args.options : undefined
    const harnessInstanceId =
      args.agent === 'antigravity'
        ? toOptionalAntigravityInstanceId(args.harnessInstanceId)
        : undefined
    const fields: Record<string, unknown> = {
      agent: args.agent,
      ...(harnessInstanceId ? { harnessInstanceId } : {}),
      ...(cleanOptions ? { options: cleanOptions } : {})
    }
    const payloadFingerprint = structuredAgentSessionPayloadFingerprint({
      method: 'agentSession.switchProvider',
      sessionId: args.sessionId,
      fields
    })
    const result = await callRuntimeRpc<
      AgentSessionMutationResult<AgentSessionSwitchProviderResult>
    >(args.target, 'agentSession.switchProvider', {
      envelope: {
        sessionId: args.sessionId,
        clientOperationId: structuredSessionOperationId(),
        expectedRuntimeFence: args.fence,
        payloadFingerprint
      },
      agent: args.agent,
      ...(harnessInstanceId ? { harnessInstanceId } : {}),
      ...(cleanOptions ? { options: cleanOptions } : {})
    })
    if (!result.ok) {
      toast.error(result.refusal.message || args.fallbackError)
      return false
    }
    return true
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : args.fallbackError)
    return false
  }
}

export function useNativeChatHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  activeAgent: string
  activeInstanceId?: string | null
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | null
  fence: number | null
  worktreeId?: string
  transportEnabled: boolean
  onSwitched?: () => void
}): NativeChatHarnessSwitchControl | null {
  const {
    sessionId,
    target,
    activeAgent,
    activeInstanceId = null,
    pendingSwitch,
    fence,
    worktreeId,
    transportEnabled,
    onSwitched
  } = args
  const t = useTranslate()
  // Pass requireCurrentContact=true so closed remote chats read existing host status with 0 probes.
  const remoteSupported =
    useStructuredAgentSessionHostCapabilityState(
      target.kind === 'local' ? null : target,
      AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY,
      true
    ) === 'supported'
  const supported = target.kind === 'local' || remoteSupported
  const [switching, setSwitching] = useState(false)
  const inFlightRef = useRef(0)

  const switchTo = useCallback(
    async (
      agent: string,
      options?: Readonly<Record<string, string>>,
      harnessInstanceId?: string
    ): Promise<boolean> => {
      if (!transportEnabled || !isAgentSessionProviderSwitchReleased()) {
        return false
      }
      const token = ++inFlightRef.current
      setSwitching(true)
      const ok = await requestHarnessSwitch({
        sessionId,
        target,
        fence,
        agent,
        harnessInstanceId,
        options,
        fallbackError: t('components.native-chat.harnessSwitch.failed', 'Could not switch agent')
      })
      if (inFlightRef.current === token) {
        setSwitching(false)
      }
      if (ok) {
        onSwitched?.()
      }
      return ok
    },
    [sessionId, target, fence, transportEnabled, onSwitched, t]
  )

  return useMemo(() => {
    if (!supported) {
      return null
    }
    const selectedAgent = pendingSwitch?.agent ?? activeAgent
    const selectedInstanceId =
      selectedAgent === 'antigravity'
        ? pendingSwitch
          ? (pendingSwitch.harnessInstanceId ?? null)
          : activeInstanceId
        : null
    return {
      activeAgent,
      activeInstanceId,
      pendingSwitch,
      selectedAgent,
      selectedInstanceId,
      switching,
      target,
      ...(worktreeId ? { worktreeId } : {}),
      switchTo
    }
  }, [
    supported,
    activeAgent,
    activeInstanceId,
    pendingSwitch,
    switching,
    target,
    worktreeId,
    switchTo
  ])
}
