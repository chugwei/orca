import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  prepareAntigravityInstanceHome,
  syncRefreshedInstanceCredentialsToVault
} from './antigravity-instance-credentials'
import {
  antigravityInstanceAppDataPath,
  antigravityInstanceHomePath,
  antigravityInstanceTokenFilePath
} from './antigravity-instance-home'

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.sig`
}

function makeCredentialJson(opts: {
  subject: string
  email: string
  accessToken: string
  refreshToken: string
  expiryIso: string
}): string {
  return JSON.stringify({
    auth_method: 'oauth-personal',
    token: {
      access_token: opts.accessToken,
      refresh_token: opts.refreshToken,
      id_token: makeJwt({
        iss: 'https://accounts.google.com',
        sub: opts.subject,
        email: opts.email,
        email_verified: true
      }),
      expiry: opts.expiryIso
    }
  })
}

const tempRoots: string[] = []

function testTempBase(): string {
  const sysTemp = tmpdir()
  if (
    process.platform === 'win32' &&
    sysTemp.toLowerCase().includes(`${join('appdata', 'roaming', 'orca').toLowerCase()}`) &&
    process.env.LOCALAPPDATA
  ) {
    return join(process.env.LOCALAPPDATA, 'Temp')
  }
  return sysTemp
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('antigravity instance credential delivery and vault writeback', () => {
  it('delivers bound Vault OAuth token into isolated instance home and removes stale token for API-key auth', async () => {
    const stateDir = await mkdtemp(join(testTempBase(), 'orca-agy-inst-'))
    tempRoots.push(stateDir)
    const homePath = antigravityInstanceHomePath(stateDir, 'work')
    const vaultCreds = makeCredentialJson({
      subject: 'sub-work',
      email: 'work@example.com',
      accessToken: 'at-vault-1',
      refreshToken: 'rt-work',
      expiryIso: '2026-12-10T10:00:00.000Z'
    })
    const updateAccountCredentialsIfNewer = vi.fn(async () => false)

    const prepared = await prepareAntigravityInstanceHome({
      instanceHomePath: homePath,
      instanceConfig: {
        id: 'work',
        displayName: 'Work',
        enabled: true,
        accountId: 'acc-work',
        authMethod: 'oauth-personal'
      },
      auth: { method: 'oauth-personal', gcpProject: '', gcpLocation: '' },
      env: {},
      linkSkillsAndRules: false,
      accountService: {
        getStoredAccount: async (accountId) =>
          accountId === 'acc-work'
            ? {
                id: 'acc-work',
                email: 'work@example.com',
                subject: 'sub-work',
                authMethod: 'oauth-personal',
                credentials: vaultCreds,
                createdAt: 1,
                updatedAt: 1
              }
            : null,
        updateAccountCredentialsIfNewer
      }
    })

    expect(prepared.accountId).toBe('acc-work')
    const tokenPath = antigravityInstanceTokenFilePath(homePath)
    expect(await readFile(tokenPath, 'utf8')).toBe(vaultCreds)

    const settingsRaw = await readFile(
      join(antigravityInstanceAppDataPath(homePath), 'settings.json'),
      'utf8'
    )
    expect(JSON.parse(settingsRaw)).toMatchObject({
      auth: { type: 'oauth-personal' }
    })

    // Switching the same instance to gemini-api-key must clear the cached OAuth token.
    await prepareAntigravityInstanceHome({
      instanceHomePath: homePath,
      instanceConfig: {
        id: 'work',
        displayName: 'Work',
        enabled: true,
        authMethod: 'gemini-api-key'
      },
      auth: { method: 'gemini-api-key', gcpProject: '', gcpLocation: '' },
      env: {},
      linkSkillsAndRules: false,
      accountService: {
        getStoredAccount: async () => null,
        updateAccountCredentialsIfNewer
      }
    })
    await expect(readFile(tokenPath, 'utf8')).rejects.toThrow()
  })

  it('promotes newer on-disk token back to Vault on prepare and sync without clobbering mismatching subjects', async () => {
    const stateDir = await mkdtemp(join(testTempBase(), 'orca-agy-sync-'))
    tempRoots.push(stateDir)
    const homePath = antigravityInstanceHomePath(stateDir, 'neon')
    const vaultCreds = makeCredentialJson({
      subject: 'sub-neon',
      email: 'neon@example.com',
      accessToken: 'at-old',
      refreshToken: 'rt-neon',
      expiryIso: '2026-12-06T08:00:00.000Z'
    })
    const fresherDiskCreds = makeCredentialJson({
      subject: 'sub-neon',
      email: 'neon@example.com',
      accessToken: 'at-refreshed',
      refreshToken: 'rt-neon',
      expiryIso: '2026-12-06T12:00:00.000Z'
    })

    const updateAccountCredentialsIfNewer = vi.fn(async () => true)
    const accountService = {
      getStoredAccount: async () => ({
        id: 'acc-neon',
        email: 'neon@example.com',
        subject: 'sub-neon',
        authMethod: 'oauth-personal',
        credentials: vaultCreds,
        createdAt: 1,
        updatedAt: 1
      }),
      updateAccountCredentialsIfNewer
    }

    await prepareAntigravityInstanceHome({
      instanceHomePath: homePath,
      instanceConfig: {
        id: 'neon',
        displayName: 'Neon',
        enabled: true,
        accountId: 'acc-neon',
        authMethod: 'oauth-personal'
      },
      auth: { method: 'oauth-personal', gcpProject: '', gcpLocation: '' },
      env: {},
      linkSkillsAndRules: false,
      accountService
    })

    const tokenPath = antigravityInstanceTokenFilePath(homePath)
    await writeFile(tokenPath, fresherDiskCreds, 'utf8')

    // Another account on disk with a different subject should be overwritten by Vault, NOT promoted.
    const alienDiskCreds = makeCredentialJson({
      subject: 'sub-alien',
      email: 'alien@example.com',
      accessToken: 'at-alien',
      refreshToken: 'rt-alien',
      expiryIso: '2026-12-20T00:00:00.000Z'
    })
    await writeFile(tokenPath, alienDiskCreds, 'utf8')
    await prepareAntigravityInstanceHome({
      instanceHomePath: homePath,
      instanceConfig: {
        id: 'neon',
        displayName: 'Neon',
        enabled: true,
        accountId: 'acc-neon',
        authMethod: 'oauth-personal'
      },
      auth: { method: 'oauth-personal', gcpProject: '', gcpLocation: '' },
      env: {},
      linkSkillsAndRules: false,
      accountService
    })
    expect(updateAccountCredentialsIfNewer).not.toHaveBeenCalled()
    expect(await readFile(tokenPath, 'utf8')).toBe(vaultCreds)

    // Same-identity fresher disk token promotes back to Vault on prepare and explicit sync.
    await writeFile(tokenPath, fresherDiskCreds, 'utf8')
    await prepareAntigravityInstanceHome({
      instanceHomePath: homePath,
      instanceConfig: {
        id: 'neon',
        displayName: 'Neon',
        enabled: true,
        accountId: 'acc-neon',
        authMethod: 'oauth-personal'
      },
      auth: { method: 'oauth-personal', gcpProject: '', gcpLocation: '' },
      env: {},
      linkSkillsAndRules: false,
      accountService
    })
    expect(updateAccountCredentialsIfNewer).toHaveBeenCalledWith('acc-neon', fresherDiskCreds)

    updateAccountCredentialsIfNewer.mockClear()
    const synced = await syncRefreshedInstanceCredentialsToVault(
      homePath,
      'acc-neon',
      accountService
    )
    expect(synced).toBe(true)
    expect(updateAccountCredentialsIfNewer).toHaveBeenCalledWith('acc-neon', fresherDiskCreds)
  })
})
