import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BACKGROUND_RESUME_PROBE_MISSED_LIMIT,
  DECISIVE_PROBE_TIMEOUT_MS,
  RpcSessionLivenessWatchdog,
  type RpcSessionIdentity
} from './rpc-session-liveness-watchdog'

describe('RpcSessionLivenessWatchdog background resume tolerance', () => {
  afterEach(() => vi.useRealTimers())

  it('tolerates a single 4s probe miss on background return and terminates only after two misses', () => {
    vi.useFakeTimers()
    const sendProbe = vi.fn((_identity: RpcSessionIdentity, _id: string) => true)
    const terminate = vi.fn()
    const watchdog = new RpcSessionLivenessWatchdog({
      transport: 'relay',
      sendProbe,
      terminate
    })
    const identity = {}
    watchdog.start(identity)

    watchdog.probeAfterBackground(identity)
    expect(sendProbe).toHaveBeenCalledTimes(1)

    // First 4s window expires without reply: tolerated, re-probes instead of killing the socket.
    vi.advanceTimersByTime(DECISIVE_PROBE_TIMEOUT_MS)
    expect(terminate).not.toHaveBeenCalled()
    expect(sendProbe).toHaveBeenCalledTimes(BACKGROUND_RESUME_PROBE_MISSED_LIMIT)

    // A reply on the second probe saves the connection.
    const secondProbeId = sendProbe.mock.calls[1]?.[1]
    expect(secondProbeId).toBeTypeOf('string')
    watchdog.noteProbeReply(identity, secondProbeId!)
    vi.advanceTimersByTime(DECISIVE_PROBE_TIMEOUT_MS)
    expect(terminate).not.toHaveBeenCalled()

    // Two consecutive misses after another background return still terminate the dead link.
    watchdog.probeAfterBackground(identity)
    vi.advanceTimersByTime(DECISIVE_PROBE_TIMEOUT_MS * BACKGROUND_RESUME_PROBE_MISSED_LIMIT)
    expect(terminate).toHaveBeenCalledTimes(1)

    watchdog.stop(identity)
  })
})
