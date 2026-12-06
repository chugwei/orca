import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  isDefaultAntigravityInstanceId,
  normalizeAntigravityInstanceId,
  type AntigravityInstanceConfig
} from '../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { getResetCountdownNextTickDelay } from '../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  antigravityInstanceAccentDotClass,
  enabledAntigravityInstances,
  formatInstanceWindowSummary
} from '../settings/accounts/providers/antigravity-instance-display'

export function useAntigravityInstanceOptions(): AntigravityInstanceConfig[] {
  const rawInstances = useAppStore((s) => s.settings?.antigravityInstances)
  return useMemo(() => enabledAntigravityInstances(rawInstances), [rawInstances])
}

export function AntigravityInstancePickerStrip({
  selectedInstanceId,
  onSelectInstance,
  disabled,
  className
}: {
  selectedInstanceId?: string | null
  onSelectInstance: (instanceId: string | undefined) => void
  disabled?: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const instances = useAntigravityInstanceOptions()
  const usages = useAppStore((s) => s.rateLimits.antigravityInstances)
  const antigravityUsage = useAppStore((s) => s.rateLimits.antigravity)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (instances.length === 0) {
      return
    }
    const resetTimes = [
      ...(antigravityUsage?.session?.resetsAt ? [antigravityUsage.session.resetsAt] : []),
      ...instances.flatMap((instance) => {
        const item = usages?.[instance.id]
        return [
          ...(item?.session?.resetsAt ? [item.session.resetsAt] : []),
          ...(item?.weekly?.resetsAt ? [item.weekly.resetsAt] : [])
        ]
      })
    ]
    const delay = getResetCountdownNextTickDelay(now, resetTimes)
    if (delay === null) {
      return
    }
    const timer = window.setTimeout(() => setNow(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [instances, usages, antigravityUsage?.session?.resetsAt, now])

  if (instances.length === 0) {
    return null
  }

  const normalized = normalizeAntigravityInstanceId(selectedInstanceId)
  const defaultSession = formatInstanceWindowSummary(antigravityUsage?.session ?? null, now)

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5',
        className
      )}
      role="radiogroup"
      aria-label={t('accounts.antigravity.instances.title', 'Antigravity instances')}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            role="radio"
            aria-checked={normalized === DEFAULT_ANTIGRAVITY_INSTANCE_ID}
            disabled={disabled}
            onClick={() => onSelectInstance(undefined)}
            className={cn(
              'inline-flex h-6 max-w-40 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
              normalized === DEFAULT_ANTIGRAVITY_INSTANCE_ID
                ? 'border-border bg-accent font-medium text-foreground'
                : 'border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
          >
            <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
            <span className="truncate">
              {t('accounts.antigravity.instances.defaultShort', 'Default')}
            </span>
            {defaultSession ? (
              <span className="shrink-0 tabular-nums text-2xs text-muted-foreground">
                {defaultSession.remainingPercent}%
              </span>
            ) : null}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          <div className="space-y-0.5 text-xs">
            <div className="font-medium">
              {t('accounts.antigravity.instances.defaultTitle', 'Default Antigravity')}
            </div>
            {defaultSession ? (
              <div>
                {t('accounts.antigravity.instances.sessionLeftSummary', '5h: {{percent}}% left', {
                  percent: defaultSession.remainingPercent
                })}
                {defaultSession.resetDuration ? (
                  <>
                    {' '}
                    {t('accounts.antigravity.instances.resetsIn', '· resets in {{duration}}', {
                      duration: defaultSession.resetDuration
                    })}
                  </>
                ) : null}
              </div>
            ) : (
              <div>
                {t(
                  'accounts.antigravity.instances.defaultAccountHint',
                  'Standard Antigravity account'
                )}
              </div>
            )}
          </div>
        </TooltipContent>
      </Tooltip>

      {instances.map((instance) => {
        const usage = usages?.[instance.id]
        const selected = normalized === instance.id
        const sessionSummary = formatInstanceWindowSummary(usage?.session ?? null, now)
        const weeklySummary = formatInstanceWindowSummary(usage?.weekly ?? null, now)
        const dotClass = antigravityInstanceAccentDotClass(instance.accentColor)

        return (
          <Tooltip key={instance.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onSelectInstance(instance.id)}
                className={cn(
                  'inline-flex h-6 max-w-48 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
                  selected
                    ? 'border-border bg-accent font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                )}
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', dotClass)} />
                <span className="truncate">{instance.displayName}</span>
                {sessionSummary ? (
                  <span className="shrink-0 tabular-nums text-2xs text-muted-foreground">
                    {sessionSummary.remainingPercent}%
                  </span>
                ) : null}
                {usage?.hasNeon ? (
                  <span className="shrink-0 rounded bg-foreground/10 px-1 py-px text-3xs font-medium text-foreground">
                    {t('accounts.antigravity.instances.neonTag', 'Neon')}
                  </span>
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              <div className="space-y-0.5 text-xs">
                <div className="font-medium">
                  {instance.displayName} ({instance.id})
                </div>
                {usage?.email ? <div className="text-muted-foreground">{usage.email}</div> : null}
                {sessionSummary ? (
                  <div>
                    {t(
                      'accounts.antigravity.instances.sessionLeftSummary',
                      '5h: {{percent}}% left',
                      { percent: sessionSummary.remainingPercent }
                    )}
                    {sessionSummary.resetDuration ? (
                      <>
                        {' '}
                        {t('accounts.antigravity.instances.resetsIn', '· resets in {{duration}}', {
                          duration: sessionSummary.resetDuration
                        })}
                      </>
                    ) : null}
                  </div>
                ) : null}
                {weeklySummary ? (
                  <div>
                    {t(
                      'accounts.antigravity.instances.weeklyLeftSummary',
                      'Weekly: {{percent}}% left',
                      { percent: weeklySummary.remainingPercent }
                    )}
                    {weeklySummary.resetDuration ? (
                      <>
                        {' '}
                        {t('accounts.antigravity.instances.resetsIn', '· resets in {{duration}}', {
                          duration: weeklySummary.resetDuration
                        })}
                      </>
                    ) : null}
                  </div>
                ) : null}
                {usage?.status === 'error' && usage.error ? (
                  <div className="text-destructive">{usage.error}</div>
                ) : null}
              </div>
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}

export function useAntigravityInstanceCatalogEntry(
  baseEntry: AgentPickerEntry | null,
  instanceId: string | undefined,
  target: RuntimeClientTarget | null | undefined,
  worktree: string | undefined,
  enabled = true
): AgentPickerEntry | null {
  const normalized = normalizeAntigravityInstanceId(instanceId)
  const isCustom = !isDefaultAntigravityInstanceId(normalized)
  const shouldFetch = Boolean(enabled && baseEntry?.agent === 'antigravity' && isCustom && target)
  const scopeKey = shouldFetch ? `${JSON.stringify(target)}::${worktree ?? ''}::${normalized}` : ''
  const [loaded, setLoaded] = useState<{
    key: string
    catalog?: AgentSessionModelCatalogResult
    failed?: boolean
  } | null>(null)

  useEffect(() => {
    if (!shouldFetch || !target) {
      return
    }
    let cancelled = false
    void callStructuredAgentSession<AgentSessionModelCatalogResult>(
      target,
      'agentSession.modelCatalog',
      {
        agent: 'antigravity',
        harnessInstanceId: normalized,
        ...(worktree ? { worktree } : {}),
        waitForListing: true
      }
    )
      .then((catalog) => {
        if (!cancelled) {
          setLoaded({ key: scopeKey, catalog })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded({ key: scopeKey, failed: true })
        }
      })
    return () => {
      cancelled = true
    }
  }, [shouldFetch, scopeKey, normalized, worktree, target])

  return useMemo(() => {
    if (!baseEntry) {
      return null
    }
    if (baseEntry.agent !== 'antigravity' || !isCustom) {
      return baseEntry
    }
    if (!shouldFetch) {
      return baseEntry
    }
    if (loaded?.key === scopeKey) {
      if (loaded.catalog) {
        return {
          ...baseEntry,
          catalog: loaded.catalog,
          catalogRead: 'settled' as const
        }
      }
      if (loaded.failed) {
        return {
          ...baseEntry,
          catalog: { origin: 'unknown' },
          catalogRead: 'failed' as const
        }
      }
    }
    return {
      ...baseEntry,
      catalog: { origin: 'unknown' },
      catalogRead: 'pending' as const
    }
  }, [baseEntry, isCustom, shouldFetch, loaded, scopeKey])
}

export function useAntigravityLaunchPanelSetup(
  entry: AgentPickerEntry,
  harnessInstanceId: string | undefined,
  showAntigravityInstances: boolean
): AgentPickerEntry {
  const executionHostId = entry.draftTarget?.executionHostId
    ? parseExecutionHostId(entry.draftTarget.executionHostId)?.id
    : undefined
  const instanceTarget = executionHostId
    ? structuredAgentSessionTargetForHost(executionHostId)
    : null
  const worktreeIdForCatalog = entry.draftTarget?.worktreeId ?? entry.worktreeId
  const worktreeSelector = worktreeIdForCatalog ? `id:${worktreeIdForCatalog}` : undefined
  return (
    useAntigravityInstanceCatalogEntry(
      entry,
      harnessInstanceId,
      instanceTarget,
      worktreeSelector,
      showAntigravityInstances
    ) ?? entry
  )
}
