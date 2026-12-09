import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentModelCatalogRequestKey } from '../../../native-chat/agent-model-catalog/agent-model-catalog-snapshot'
import type { AgentModelCatalogServiceDeps } from '../../../native-chat/agent-model-catalog/agent-model-catalog-service-contract'
import { agentModelCatalogStore } from '../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { antigravityInstanceHomePath } from '../../../antigravity/antigravity-instance-home'
import {
  fetchAntigravityInstanceRateLimits,
  instanceHasNeonModel
} from './antigravity-instance-usage-fetcher'

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.sig`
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
  vi.unstubAllEnvs()
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('antigravity instance quota probing and model catalog isolation', () => {
  it('probes instance usage inside isolated GEMINI_HOME, sets Neon flag, and syncs refreshed token', async () => {
    const stateDir = await mkdtemp(join(testTempBase(), 'orca-agy-quota-'))
    tempRoots.push(stateDir)
    vi.stubEnv('TEMP', stateDir)
    vi.stubEnv('TMP', stateDir)
    vi.stubEnv('TMPDIR', stateDir)
    const homePath = antigravityInstanceHomePath(stateDir, 'neon')
    const creds = JSON.stringify({
      auth_method: 'oauth-personal',
      token: {
        access_token: 'at-neon',
        refresh_token: 'rt-neon',
        id_token: makeJwt({
          iss: 'https://accounts.google.com',
          sub: 'sub-neon',
          email: 'neon@example.com',
          email_verified: true
        }),
        expiry: '2026-12-06T12:00:00.000Z'
      }
    })
    const updateAccountCredentialsIfNewer = vi.fn(async () => false)
    const observedEnvs: Record<string, string | undefined>[] = []

    const usage = await fetchAntigravityInstanceRateLimits({
      instanceConfig: {
        id: 'neon',
        displayName: 'Neon',
        enabled: true,
        accountId: 'acc-neon',
        authMethod: 'oauth-personal'
      },
      stateDirectory: stateDir,
      accountService: {
        getStoredAccount: async () => ({
          id: 'acc-neon',
          email: 'neon@example.com',
          subject: 'sub-neon',
          authMethod: 'oauth-personal',
          credentials: creds,
          createdAt: 1,
          updatedAt: 1
        }),
        updateAccountCredentialsIfNewer
      },
      models: ['gemini-2.5-pro', 'gemini-3-neon'],
      dependencies: {
        now: () => 1_700_000_000_000,
        resolveCommand: async () => 'agy',
        checkCredentialPresence: async () => 'present',
        runCommand: async (spec) => {
          const args = spec.args ?? []
          if (args.includes('--version')) {
            return {
              code: 0,
              signal: null,
              stdout: '1.2.11',
              stderr: '',
              timedOut: false,
              truncated: false
            }
          }
          observedEnvs.push(spec.env ?? {})
          return {
            code: 0,
            signal: null,
            stdout: JSON.stringify({
              status: 'SUCCESS',
              command: {
                name: 'usage',
                data: {
                  groups: [
                    {
                      name: 'Gemini',
                      buckets: [
                        {
                          id: 'gemini-5h',
                          name: '5h',
                          window: '5h',
                          remaining_fraction: 0.72,
                          reset_time: '2026-12-06T15:00:00.000Z'
                        },
                        {
                          id: 'gemini-weekly',
                          name: 'Weekly',
                          window: 'weekly',
                          remaining_fraction: 0.9,
                          reset_time: '2026-12-10T00:00:00.000Z'
                        }
                      ]
                    }
                  ]
                }
              }
            }),
            stderr: '',
            timedOut: false,
            truncated: false
          }
        }
      }
    })

    expect(observedEnvs).toHaveLength(1)
    expect(observedEnvs[0]?.GEMINI_HOME).toBe(homePath)
    expect(observedEnvs[0]?.AGY_ACP_FORCE_FILE_STORAGE).toBe('1')
    expect(observedEnvs[0]?.SSH_CONNECTION).toBeTruthy()
    expect(usage.instanceId).toBe('neon')
    expect(usage.email).toBe('neon@example.com')
    expect(usage.status).toBe('ok')
    expect(usage.hasNeon).toBe(true)
    expect(usage.session?.usedPercent).toBeCloseTo(28, 5)
    expect(usage.weekly?.usedPercent).toBeCloseTo(10, 5)
    expect(updateAccountCredentialsIfNewer).toHaveBeenCalledWith('acc-neon', creds)
    expect(instanceHasNeonModel(['gemini-2.5-pro'])).toBe(false)
    expect(instanceHasNeonModel(['gemini-3-neon'])).toBe(true)
  })

  it('keeps default and custom Antigravity instances isolated in agentModelCatalogRequestKey', () => {
    const fakeDeps: Pick<AgentModelCatalogServiceDeps, 'store' | 'drivesRecord'> = {
      store: agentModelCatalogStore,
      drivesRecord: () => false
    }

    const defaultKey = agentModelCatalogRequestKey(fakeDeps, {
      agent: 'antigravity',
      workspacePath: '/repo'
    })
    const explicitDefaultKey = agentModelCatalogRequestKey(fakeDeps, {
      agent: 'antigravity',
      harnessInstanceId: 'antigravity',
      workspacePath: '/repo'
    })
    const workKey = agentModelCatalogRequestKey(fakeDeps, {
      agent: 'antigravity',
      harnessInstanceId: 'work',
      workspacePath: '/repo'
    })
    const neonKey = agentModelCatalogRequestKey(fakeDeps, {
      agent: 'antigravity',
      harnessInstanceId: 'neon',
      workspacePath: '/repo'
    })

    expect(defaultKey).toBe(explicitDefaultKey)
    expect(workKey).not.toBe(defaultKey)
    expect(workKey).not.toBe(neonKey)
  })
})
