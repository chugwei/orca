import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { botHostTarget } from '@/lib/bot-hosts'
import { readModelMenuCatalog } from '@/runtime/native-chat/model-catalogs/model-menu-catalog-read'
import { callAntigravityAccounts } from '@/runtime/provider-accounts/sign-in/runtime-antigravity-accounts-client'
import { watchProviderAccounts } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { AntigravityAccountSummary } from '../../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  normalizeAntigravityInstanceId,
  type AntigravityInstanceConfig
} from '../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import type { AgentSessionModelOption } from '../../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { BotAgent, BotOrchestration } from '../../../../../shared/bot-types'
import {
  antigravityInstanceAuthSummary,
  formatInstanceWindowSummary,
  sortAntigravityInstances
} from '../accounts/providers/antigravity-instance-display'

export type OrchestrationInstanceChoice = {
  value: string
  kind: 'default' | 'antigravity-instance' | 'provider-account'
  label: string
  detail?: string
  accentColor?: string
  remainingPercent?: number | null
  disabled?: boolean
}

export type OrchestrationModelCatalogEntry = {
  loading: boolean
  models: AgentSessionModelOption[]
}

export type BotOrchestrationCatalogs = {
  antigravityInstances: AntigravityInstanceConfig[]
  antigravityAccounts: AntigravityAccountSummary[]
  instanceChoicesFor: (agent: BotAgent) => OrchestrationInstanceChoice[]
  modelCatalogFor: (agent: BotAgent, harnessInstanceId?: string) => OrchestrationModelCatalogEntry
}

export function orchestrationCatalogScopeKey(agent: BotAgent, harnessInstanceId?: string): string {
  const normalized =
    agent === 'antigravity' ? normalizeAntigravityInstanceId(harnessInstanceId) : 'default'
  return `${agent}::${normalized}`
}

function collectTargetScopes(orchestration: BotOrchestration | undefined, fallbackAgent: BotAgent) {
  const scopes = new Map<string, { agent: BotAgent; harnessInstanceId?: string }>()
  const add = (agent: BotAgent, harnessInstanceId?: string) => {
    const normalized =
      agent === 'antigravity'
        ? harnessInstanceId && harnessInstanceId !== DEFAULT_ANTIGRAVITY_INSTANCE_ID
          ? harnessInstanceId
          : undefined
        : undefined
    const key = orchestrationCatalogScopeKey(agent, normalized)
    if (!scopes.has(key)) {
      scopes.set(key, { agent, harnessInstanceId: normalized })
    }
  }
  add(fallbackAgent)
  for (const stage of orchestration?.stages ?? []) {
    add(stage.primary.agent, stage.primary.harnessInstanceId)
    for (const fallback of stage.fallbacks) {
      add(fallback.target.agent, fallback.target.harnessInstanceId)
    }
  }
  return [...scopes.entries()]
}

export function useBotOrchestrationCatalogs(args: {
  hostId: ExecutionHostId
  worktreeId: string
  fallbackAgent: BotAgent
  orchestration: BotOrchestration | undefined
}): BotOrchestrationCatalogs {
  const t = useTranslate()
  const { hostId, worktreeId, fallbackAgent, orchestration } = args
  const rawInstances = useAppStore((s) => s.settings?.antigravityInstances)
  const antigravityUsage = useAppStore((s) => s.rateLimits.antigravity)
  const antigravityInstanceUsages = useAppStore((s) => s.rateLimits.antigravityInstances)
  const antigravityInstances = useMemo(() => sortAntigravityInstances(rawInstances), [rawInstances])

  const [antigravityAccounts, setAntigravityAccounts] = useState<AntigravityAccountSummary[]>([])
  const [antigravityDefaultEmail, setAntigravityDefaultEmail] = useState<string | null>(null)
  const [claudeAccounts, setClaudeAccounts] = useState<{ id: string; label: string }[]>([])
  const [codexAccounts, setCodexAccounts] = useState<{ id: string; label: string }[]>([])
  const [catalogs, setCatalogs] = useState<Record<string, OrchestrationModelCatalogEntry>>({})

  const target = useMemo(() => botHostTarget(hostId), [hostId])

  useEffect(() => {
    let active = true
    void callAntigravityAccounts(target, { runtime: 'host' }, 'List')
      .then((state) => {
        if (active) {
          setAntigravityAccounts(state.accounts)
          const activeAccount = state.activeAccountId
            ? state.accounts.find((entry) => entry.id === state.activeAccountId)
            : undefined
          setAntigravityDefaultEmail(activeAccount?.email ?? state.currentAccount?.email ?? null)
        }
      })
      .catch(() => undefined)
    const watcher = watchProviderAccounts(target, {
      onSnapshot: (snapshot) => {
        if (!active) {
          return
        }
        if (!snapshot.failedProviders?.includes('claude')) {
          setClaudeAccounts(
            snapshot.claude.accounts.map((account) => ({
              id: account.id,
              label: account.displayName?.trim() || account.email
            }))
          )
        }
        if (!snapshot.failedProviders?.includes('codex')) {
          setCodexAccounts(
            snapshot.codex.accounts.map((account) => ({
              id: account.id,
              label: account.displayName?.trim() || account.email
            }))
          )
        }
      },
      onClosedAfterSnapshot: () => undefined,
      onError: () => undefined
    })
    return () => {
      active = false
      watcher.close()
    }
  }, [target])

  const scopesKey = useMemo(
    () =>
      collectTargetScopes(orchestration, fallbackAgent)
        .map(([key]) => key)
        .sort()
        .join('|'),
    [orchestration, fallbackAgent]
  )

  useEffect(() => {
    const entries = collectTargetScopes(orchestration, fallbackAgent)
    const controller = new AbortController()
    const worktree = `id:${worktreeId}`

    for (const [key, scope] of entries) {
      setCatalogs((current) =>
        current[key] ? current : { ...current, [key]: { loading: true, models: [] } }
      )
      void readModelMenuCatalog(
        {
          target,
          agent: scope.agent,
          ...(scope.harnessInstanceId ? { harnessInstanceId: scope.harnessInstanceId } : {}),
          worktree
        },
        true,
        controller.signal
      )
        .then((result) => {
          if (controller.signal.aborted) {
            return
          }
          const models = result && result.origin !== 'unknown' ? result.models : []
          setCatalogs((current) => ({ ...current, [key]: { loading: false, models } }))
        })
        .catch(() => {
          if (controller.signal.aborted) {
            return
          }
          setCatalogs((current) => ({
            ...current,
            [key]: { loading: false, models: current[key]?.models ?? [] }
          }))
        })
    }

    return () => {
      controller.abort()
    }
    // scopesKey captures every unique (agent, harnessInstanceId) tuple across stages and fallbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopesKey, target, worktreeId])

  const [now] = useState(() => Date.now())

  const instanceChoicesFor = useMemo(() => {
    const defaultSession = formatInstanceWindowSummary(antigravityUsage?.session ?? null, now)

    const defaultAntigravityLabel = t(
      'settings.bots.orchestration.defaultAntigravity',
      'Default Antigravity'
    )
    const activeAccountLabel = t('settings.bots.orchestration.activeAccount', 'Active account')
    const hostDefaultLabel = t('settings.bots.orchestration.hostDefault', 'Host default')

    return (agent: BotAgent): OrchestrationInstanceChoice[] => {
      if (agent === 'antigravity') {
        const choices: OrchestrationInstanceChoice[] = [
          {
            value: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
            kind: 'default',
            label: defaultAntigravityLabel,
            detail: antigravityDefaultEmail ?? undefined,
            remainingPercent: defaultSession?.remainingPercent ?? null
          }
        ]
        for (const instance of antigravityInstances) {
          const usage = antigravityInstanceUsages?.[instance.id]
          const summary = formatInstanceWindowSummary(usage?.session ?? null, now)
          choices.push({
            value: instance.id,
            kind: 'antigravity-instance',
            label: instance.displayName,
            detail: antigravityInstanceAuthSummary(instance, antigravityAccounts, usage),
            accentColor: instance.accentColor,
            remainingPercent: summary?.remainingPercent ?? null,
            disabled: !instance.enabled
          })
        }
        return choices
      }
      if (agent === 'claude') {
        return [
          { value: 'default', kind: 'default', label: activeAccountLabel },
          ...claudeAccounts.map((account) => ({
            value: account.id,
            kind: 'provider-account' as const,
            label: account.label
          }))
        ]
      }
      if (agent === 'codex') {
        return [
          { value: 'default', kind: 'default', label: activeAccountLabel },
          ...codexAccounts.map((account) => ({
            value: account.id,
            kind: 'provider-account' as const,
            label: account.label
          }))
        ]
      }
      return [{ value: 'default', kind: 'default', label: hostDefaultLabel }]
    }
  }, [
    antigravityAccounts,
    antigravityDefaultEmail,
    antigravityInstanceUsages,
    antigravityInstances,
    antigravityUsage?.session,
    claudeAccounts,
    codexAccounts,
    now,
    t
  ])

  const modelCatalogFor = useMemo(
    () =>
      (agent: BotAgent, harnessInstanceId?: string): OrchestrationModelCatalogEntry => {
        const key = orchestrationCatalogScopeKey(agent, harnessInstanceId)
        return catalogs[key] ?? { loading: false, models: [] }
      },
    [catalogs]
  )

  return {
    antigravityInstances,
    antigravityAccounts,
    instanceChoicesFor,
    modelCatalogFor
  }
}
