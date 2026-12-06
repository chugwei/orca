import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => join(process.cwd(), '.tmp-user-data')
}))

import { acpSharedServerSpec } from '../acp/shared-server/acp-shared-server-key'
import { antigravityChatApiKeyPath } from './antigravity-chat-api-key-store'
import {
  antigravityInstanceAccountHome,
  antigravityInstanceEnvironment,
  antigravityInstanceFolderName,
  antigravityInstanceHomePath,
  antigravityInstanceTokenFilePath,
  isAntigravityInstanceAccountHome,
  resolveAntigravityInstanceByHome
} from './antigravity-instance-home'
import { scrubAgyInstanceEnvironment } from './antigravity-instance-launch-spec'

describe('antigravity instance isolation', () => {
  it('derives deterministic 16-char sha256 folder names and rejects the reserved default id', () => {
    const workFolder = antigravityInstanceFolderName('work')
    const neonFolder = antigravityInstanceFolderName('neon')

    expect(workFolder).toMatch(/^[0-9a-f]{16}$/)
    expect(neonFolder).toMatch(/^[0-9a-f]{16}$/)
    expect(workFolder).not.toBe(neonFolder)
    expect(() => antigravityInstanceFolderName('antigravity')).toThrow()
  })

  it('recognizes instance account homes without confusing them with generic homes', () => {
    const stateDir = join('C:', 'orca-state')
    const workHome = antigravityInstanceAccountHome(stateDir, 'work')
    expect(isAntigravityInstanceAccountHome(workHome)).toBe(true)
    expect(
      isAntigravityInstanceAccountHome({
        variable: 'GEMINI_HOME',
        path: join(stateDir, 'antigravity-orca-home')
      })
    ).toBe(false)

    const resolved = resolveAntigravityInstanceByHome(
      {
        work: { id: 'work', displayName: 'Work', enabled: true },
        neon: { id: 'neon', displayName: 'Neon', enabled: true }
      },
      workHome
    )
    expect(resolved?.id).toBe('work')
  })

  it('forces file storage and isolated GEMINI_HOME in environment while scrubbing inherited creds', () => {
    const homePath = antigravityInstanceHomePath('/tmp/state', 'work')
    const env = antigravityInstanceEnvironment(homePath, { EXISTING: '1' })

    expect(env.GEMINI_HOME).toBe(homePath)
    expect(env.AGY_ACP_FORCE_FILE_STORAGE).toBe('1')
    expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true')
    expect(env.SSH_CONNECTION).toBe('127.0.0.1 0 127.0.0.1 0')
    expect(antigravityInstanceTokenFilePath(homePath)).toBe(
      join(homePath, 'antigravity-acp', 'antigravity-oauth-token')
    )

    const scrubbed: Record<string, string> = {
      GEMINI_API_KEY: 'secret',
      AGY_ACP_FORCE_FILE_STORAGE: '1'
    }
    scrubAgyInstanceEnvironment(
      scrubbed,
      { GEMINI_API_KEY: 'secret' },
      { method: 'oauth-personal', gcpProject: '', gcpLocation: '' },
      'linux'
    )
    expect(scrubbed.GEMINI_API_KEY).toBeUndefined()
    expect(scrubbed.AGY_ACP_FORCE_FILE_STORAGE).toBe('1')
  })

  it('isolates per-instance API key paths from the global key file', () => {
    const globalPath = antigravityChatApiKeyPath()
    const workPath = antigravityChatApiKeyPath('instance-work')
    const neonPath = antigravityChatApiKeyPath('instance-neon')

    expect(workPath).not.toBe(globalPath)
    expect(workPath).not.toBe(neonPath)
    expect(workPath).toMatch(/gemini-api-key-[0-9a-f]{16}\.enc$/)
  })

  it('produces distinct shared ACP server keys for concurrent instances on the same workspace', async () => {
    const stateDir = join(process.cwd(), '.tmp-state')
    const workHome = antigravityInstanceHomePath(stateDir, 'work')
    const neonHome = antigravityInstanceHomePath(stateDir, 'neon')

    const [workSpec, neonSpec] = await Promise.all([
      acpSharedServerSpec({
        launch: {
          command: process.execPath,
          args: ['--version'],
          cwd: process.cwd(),
          env: antigravityInstanceEnvironment(workHome, {})
        },
        accountKey: 'instance:work',
        authSignature: 'instance:work:oauth-personal:acc-1'
      }),
      acpSharedServerSpec({
        launch: {
          command: process.execPath,
          args: ['--version'],
          cwd: process.cwd(),
          env: antigravityInstanceEnvironment(neonHome, {})
        },
        accountKey: 'instance:neon',
        authSignature: 'instance:neon:oauth-personal:acc-2'
      })
    ])

    expect(workSpec.key).not.toBe(neonSpec.key)
    expect(workSpec.launch.env?.GEMINI_HOME).toBe(workHome)
    expect(neonSpec.launch.env?.GEMINI_HOME).toBe(neonHome)
    expect(workSpec.launch.env?.AGY_ACP_FORCE_FILE_STORAGE).toBe('1')
  })
})
