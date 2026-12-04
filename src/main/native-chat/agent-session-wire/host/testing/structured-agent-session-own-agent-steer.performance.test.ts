import { afterEach, expect, it, vi } from 'vitest'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import { HOST_TEST_SESSION as SESSION } from './structured-agent-session-host-test-data.test-fixture'

vi.mock(
  '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release',
  () => ({ isAgentSessionProviderSwitchReleased: () => true })
)

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  await rig?.dispose()
  rig = undefined
})

// #56553: every desktop send names the chat's own agent; a steer naming it reads the turn no more
// than a steer naming nothing.
it.each([false, true])(
  'reads the turn as often for a steer naming its own agent=%s',
  async (names) => {
    rig = await createQueuedMessageTestRig({
      agent: 'claude',
      restartable: true,
      hostDeps: { isProviderSwitchReleased: () => true }
    })
    await rig.workingSend()
    const journal = rig.host.collaboratorsForTests().sessions.get(SESSION)!.journal
    const reads = vi.spyOn(journal, 'readWork')
    const sent = rig.send(
      'Also check the tests',
      undefined,
      names ? { targetSelection: { agent: 'claude' } } : undefined
    )
    expect(await sent.result).toMatchObject({ ok: true })
    expect(reads).toHaveBeenCalledTimes(2)
  }
)
