import { DirectRpcClient } from './direct-rpc-client'
import type { ConnectionState } from '../connection/connection-state'
import type { ConnectOptions, RpcClient } from './rpc-client-contract'

export type { ConnectOptions }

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
