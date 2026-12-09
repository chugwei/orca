import {
  DECISIVE_PROBE_TIMEOUT_MS,
  LAN_RESUME_PROBE_TIMEOUT_MS,
  type RpcSessionIdentity,
  type RpcSessionLivenessWatchdog
} from './rpc-session-liveness-watchdog'
import type { ForegroundNudgeReason } from '../connection/connection-state'

// Tailscale sockets survive Wi-Fi/cellular roams and direct<->DERP switches, which can pause traffic past one 4s window.
const TAILNET_NETWORK_CHANGE_PROBE_LIMIT = 2

export function probeConnectedDirectForeground(
  liveness: RpcSessionLivenessWatchdog,
  session: RpcSessionIdentity,
  reason: ForegroundNudgeReason,
  tailnetEndpoint: boolean
): void {
  if (reason === 'app-resume') {
    liveness.probeAfterBackground(
      session,
      tailnetEndpoint ? DECISIVE_PROBE_TIMEOUT_MS : LAN_RESUME_PROBE_TIMEOUT_MS
    )
    return
  }
  const networkChange = reason === 'network-change'
  liveness.probeNow(
    session,
    networkChange ? DECISIVE_PROBE_TIMEOUT_MS : null,
    networkChange && tailnetEndpoint ? TAILNET_NETWORK_CHANGE_PROBE_LIMIT : 1
  )
}
