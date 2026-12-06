import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  formatAgentCatalogInstanceKey,
  normalizeAntigravityInstances,
  parseAntigravityAgentTarget,
  resolveAntigravityInstanceChatAuth,
  resolveAntigravityInstanceConfig,
  type AntigravityInstanceConfig
} from './antigravity-instance-types'

describe('antigravity-instance-types', () => {
  it('normalizes instance maps, preserving valid custom instances and dropping invalid or reserved ids', () => {
    const normalized = normalizeAntigravityInstances({
      antigravity: {
        id: 'antigravity',
        displayName: 'Should Be Ignored',
        enabled: true
      },
      work: {
        id: 'work',
        displayName: '  Work Neon  ',
        accentColor: 'emerald',
        enabled: true,
        accountId: 'acc-1',
        authMethod: 'oauth-personal'
      },
      'bad id!': {
        id: 'bad id!',
        displayName: 'Invalid',
        enabled: true
      },
      mismatched: {
        id: 'other',
        displayName: 'Mismatched Key',
        enabled: true
      }
    })

    expect(Object.keys(normalized)).toEqual(['work'])
    expect(normalized.work).toEqual({
      id: 'work',
      displayName: 'Work Neon',
      accentColor: 'emerald',
      enabled: true,
      accountId: 'acc-1',
      authMethod: 'oauth-personal'
    })
  })

  it('resolves only enabled non-default instance configs and falls back safely for legacy callers', () => {
    const instances: Record<string, AntigravityInstanceConfig> = {
      work: {
        id: 'work',
        displayName: 'Work',
        enabled: true,
        accountId: 'acc-work',
        authMethod: 'oauth-business'
      },
      disabled: {
        id: 'disabled',
        displayName: 'Disabled',
        enabled: false,
        accountId: 'acc-disabled'
      }
    }

    expect(resolveAntigravityInstanceConfig(undefined, undefined)).toBeNull()
    expect(resolveAntigravityInstanceConfig(instances, DEFAULT_ANTIGRAVITY_INSTANCE_ID)).toBeNull()
    expect(resolveAntigravityInstanceConfig(instances, 'disabled')?.enabled).toBe(false)
    expect(resolveAntigravityInstanceConfig(instances, 'work')?.accountId).toBe('acc-work')
  })

  it('parses antigravity:<id> targets and formats instance catalog keys', () => {
    expect(parseAntigravityAgentTarget('antigravity')).toEqual({ agent: 'antigravity' })
    expect(parseAntigravityAgentTarget('antigravity:work-1')).toEqual({
      agent: 'antigravity',
      instanceId: 'work-1'
    })
    expect(parseAntigravityAgentTarget('antigravity:antigravity')).toEqual({ agent: 'antigravity' })
    expect(parseAntigravityAgentTarget('claude')).toEqual({ agent: 'claude' })
    expect(parseAntigravityAgentTarget('antigravity:bad space')).toEqual({ agent: 'antigravity' })

    expect(formatAgentCatalogInstanceKey('antigravity', undefined)).toBe('antigravity:antigravity')
    expect(formatAgentCatalogInstanceKey('antigravity', 'work')).toBe('antigravity:work')
    expect(formatAgentCatalogInstanceKey('claude', 'work')).toBe('claude')
  })

  it('derives AntigravityChatAuthConfig from instance auth settings', () => {
    const platformInstance: AntigravityInstanceConfig = {
      id: 'vertex',
      displayName: 'Vertex',
      enabled: true,
      authMethod: 'agent-platform',
      gcpProject: 'proj-123',
      gcpLocation: 'us-east1'
    }

    expect(resolveAntigravityInstanceChatAuth(platformInstance)).toEqual({
      method: 'agent-platform',
      gcpProject: 'proj-123',
      gcpLocation: 'us-east1'
    })
    expect(resolveAntigravityInstanceChatAuth({ authMethod: 'oauth-business' })).toEqual({
      method: 'oauth-personal'
    })
  })
})
