import { DirectRpcClient } from './direct-rpc-client'
import {
  DECISIVE_PROBE_TIMEOUT_MS,
  type RpcSessionIdentity,
  type RpcSessionLivenessWatchdog
} from './rpc-session-liveness-watchdog'
import type { ConnectionLogSink } from '../../diagnostics/connection/connection-log-types'
import type { ConnectionState, ForegroundNudgeReason } from '../connection/connection-state'
import type { RpcClient } from './rpc-client-contract'

// Tailscale sockets survive Wi-Fi/cellular roams and direct<->DERP switches, which can pause traffic past one 4s window.
const TAILNET_NETWORK_CHANGE_PROBE_LIMIT = 2

export function probeConnectedDirectForeground(
  liveness: RpcSessionLivenessWatchdog,
  session: RpcSessionIdentity,
  reason: ForegroundNudgeReason,
  tailnetEndpoint: boolean
): void {
  if (reason === 'app-resume') {
    liveness.probeAfterBackground(session)
    return
  }
  const networkChange = reason === 'network-change'
  liveness.probeNow(
    session,
    networkChange ? DECISIVE_PROBE_TIMEOUT_MS : null,
    networkChange && tailnetEndpoint ? TAILNET_NETWORK_CHANGE_PROBE_LIMIT : 1
  )
}

export type ConnectOptions = {
  onStateChange?: (state: ConnectionState) => void
  onLog?: ConnectionLogSink
  /** The paired host, so the capabilities its loaded page declares are advertised too. */
  hostId?: string
  /** True when this host already connected in the current app session (survives manual Retry). */
  previouslyConnected?: boolean
}

export function connect(
  endpoint: string,
  deviceToken: string,
  serverPublicKeyB64: string,
  optionsOrLegacy?: ConnectOptions | ((state: ConnectionState) => void)
): RpcClient {
  const options: ConnectOptions =
    typeof optionsOrLegacy === 'function'
      ? { onStateChange: optionsOrLegacy }
      : (optionsOrLegacy ?? {})
  return new DirectRpcClient(endpoint, deviceToken, serverPublicKeyB64, options)
}
