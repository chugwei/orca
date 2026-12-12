import { useEffect, useMemo, useState } from 'react'
import { Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AntigravityAccountSummary } from '../../../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import {
  instanceAuthMethodUsesOAuth,
  type AntigravityInstanceConfig
} from '../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { getResetCountdownNextTickDelay } from '../../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import type { AntigravityInstanceUsage } from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { cn } from '@/lib/class-names'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { Switch } from '../../../ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { AccountCardPlaceholder } from '../account-card'
import { AntigravityInstanceDialog } from './AntigravityInstanceDialog'
import {
  antigravityInstanceAccentDotClass,
  antigravityInstanceAuthSummary,
  formatInstanceWindowSummary,
  sortAntigravityInstances
} from './antigravity-instance-display'

function QuotaWindowMeter({
  label,
  remainingPercent,
  resetDuration
}: {
  label: string
  remainingPercent: number
  resetDuration: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
      <span className="w-11 shrink-0 font-medium text-foreground/80">{label}</span>
      <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-foreground/75 transition-[width]"
          style={{ width: `${remainingPercent}%` }}
        />
      </div>
      <span className="tabular-nums">
        {t('accounts.antigravity.instances.percentLeft', '{{percent}}% left', {
          percent: remainingPercent
        })}
      </span>
      {resetDuration ? (
        <span className="truncate">
          {t('accounts.antigravity.instances.resetsIn', '· resets in {{duration}}', {
            duration: resetDuration
          })}
        </span>
      ) : null}
    </div>
  )
}

function AntigravityInstanceRow({
  instance,
  usage,
  accounts,
  now,
  refreshing,
  onToggleEnabled,
  onRefresh,
  onEdit,
  onDelete
}: {
  instance: AntigravityInstanceConfig
  usage?: AntigravityInstanceUsage
  accounts: readonly AntigravityAccountSummary[]
  now: number
  refreshing: boolean
  onToggleEnabled: (enabled: boolean) => void
  onRefresh: () => void
  onEdit: () => void
  onDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const authSummary = antigravityInstanceAuthSummary(instance, accounts, usage)
  const usesOAuth = instanceAuthMethodUsesOAuth(instance.authMethod)
  const sessionSummary = usesOAuth ? formatInstanceWindowSummary(usage?.session ?? null, now) : null
  const weeklySummary = usesOAuth ? formatInstanceWindowSummary(usage?.weekly ?? null, now) : null
  const isFetching = refreshing || usage?.status === 'fetching'

  return (
    <div
      data-settings-row=""
      className={cn(
        'flex items-start justify-between gap-4 py-3',
        !instance.enabled && 'opacity-65'
      )}
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              antigravityInstanceAccentDotClass(instance.accentColor)
            )}
          />
          <span className="truncate text-sm font-medium">{instance.displayName}</span>
          <Badge variant="accountRuntimeTag">{instance.id}</Badge>
          {usage?.hasNeon ? (
            <Badge variant="accountTag">
              {t('accounts.antigravity.instances.neonTag', 'Neon')}
            </Badge>
          ) : null}
          {!instance.enabled ? (
            <Badge variant="comingSoon">
              {t('accounts.antigravity.instances.disabledTag', 'Disabled')}
            </Badge>
          ) : null}
        </div>
        <div className="text-xs text-muted-foreground">{authSummary}</div>
        {sessionSummary || weeklySummary ? (
          <div className="flex flex-col gap-1 pt-0.5">
            {sessionSummary ? (
              <QuotaWindowMeter
                label={t('accounts.antigravity.instances.sessionWindow', '5h')}
                remainingPercent={sessionSummary.remainingPercent}
                resetDuration={sessionSummary.resetDuration}
              />
            ) : null}
            {weeklySummary ? (
              <QuotaWindowMeter
                label={t('accounts.antigravity.instances.weeklyWindow', 'Weekly')}
                remainingPercent={weeklySummary.remainingPercent}
                resetDuration={weeklySummary.resetDuration}
              />
            ) : null}
          </div>
        ) : null}
        {usage?.status === 'error' && usage.error ? (
          <div role="alert" className="text-2xs text-destructive">
            {usage.error}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
        {usesOAuth ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={isFetching}
                aria-label={t('accounts.antigravity.instances.refreshOne', 'Refresh quota')}
                onClick={onRefresh}
              >
                {isFetching ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('accounts.antigravity.instances.refreshOne', 'Refresh quota')}
            </TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('accounts.antigravity.instances.edit', 'Edit instance')}
              onClick={onEdit}
            >
              <Pencil className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('accounts.antigravity.instances.edit', 'Edit instance')}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('accounts.antigravity.instances.delete', 'Delete instance')}
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('accounts.antigravity.instances.delete', 'Delete instance')}
          </TooltipContent>
        </Tooltip>
        <Switch
          checked={instance.enabled}
          aria-label={t('accounts.antigravity.instances.toggle', 'Enable {{name}}', {
            name: instance.displayName
          })}
          onCheckedChange={onToggleEnabled}
        />
      </div>
    </div>
  )
}

export function AntigravityInstancesSection({
  owner,
  accounts
}: {
  owner: RuntimeClientTarget
  accounts: readonly AntigravityAccountSummary[]
}): React.JSX.Element {
  const t = useTranslate()
  const rawInstances = useAppStore((s) => s.settings?.antigravityInstances)
  const updateSettings = appStoreActions.updateSettings
  const localInstanceUsages = useAppStore((s) => s.rateLimits.antigravityInstances)
  const [remoteUsages, setRemoteUsages] = useState<Record<string, AntigravityInstanceUsage>>({})
  const [refreshingIds, setRefreshingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<AntigravityInstanceConfig | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const instances = useMemo(() => sortAntigravityInstances(rawInstances), [rawInstances])
  const existingIds = useMemo(() => new Set(instances.map((item) => item.id)), [instances])
  const usages = useMemo(
    () => (owner.kind === 'local' ? (localInstanceUsages ?? {}) : remoteUsages),
    [owner.kind, localInstanceUsages, remoteUsages]
  )

  useEffect(() => {
    const resetTimes = Object.values(usages).flatMap((item) => [
      ...(item.session?.resetsAt ? [item.session.resetsAt] : []),
      ...(item.weekly?.resetsAt ? [item.weekly.resetsAt] : [])
    ])
    const delay = getResetCountdownNextTickDelay(now, resetTimes)
    if (delay === null) {
      return
    }
    const timer = window.setTimeout(() => setNow(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [usages, now])

  const saveInstancesMap = async (nextMap: Record<string, AntigravityInstanceConfig>) => {
    await (owner.kind === 'local'
      ? updateSettings({ antigravityInstances: nextMap })
      : callRuntimeRpc(owner, 'settings.update', { antigravityInstances: nextMap }))
  }

  const handleSaveInstance = async (instance: AntigravityInstanceConfig) => {
    const nextMap = { ...rawInstances, [instance.id]: instance }
    await saveInstancesMap(nextMap)
    if (
      instance.enabled &&
      instanceAuthMethodUsesOAuth(instance.authMethod) &&
      instance.accountId
    ) {
      void refreshInstance(instance.id)
    }
  }

  const handleToggleEnabled = async (instance: AntigravityInstanceConfig, enabled: boolean) => {
    const nextMap = { ...rawInstances, [instance.id]: { ...instance, enabled } }
    await saveInstancesMap(nextMap)
  }

  const handleDelete = async (instance: AntigravityInstanceConfig) => {
    const nextMap = { ...rawInstances }
    delete nextMap[instance.id]
    await saveInstancesMap(nextMap)
    if (instance.apiKeyRef) {
      await callRuntimeRpc(owner, 'accounts.antigravityInstanceApiKeyClear', {
        apiKeyRef: instance.apiKeyRef
      }).catch(() => undefined)
    }
  }

  const refreshInstance = async (instanceId: string) => {
    setRefreshingIds((prev) => new Set(prev).add(instanceId))
    try {
      if (owner.kind === 'local') {
        await window.api.rateLimits.refreshAntigravityInstance(instanceId)
      } else {
        const usage = await callRuntimeRpc<AntigravityInstanceUsage>(
          owner,
          'accounts.antigravityInstanceRefresh',
          { instanceId }
        )
        setRemoteUsages((prev) => ({ ...prev, [instanceId]: usage }))
      }
      setNow(Date.now())
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev)
        next.delete(instanceId)
        return next
      })
    }
  }

  const refreshAll = async () => {
    if (owner.kind === 'local') {
      const ids = instances.filter((item) => item.enabled).map((item) => item.id)
      setRefreshingIds(new Set(ids))
      try {
        await window.api.rateLimits.refreshAntigravityInstances()
        setNow(Date.now())
      } finally {
        setRefreshingIds(new Set())
      }
    } else {
      await Promise.all(
        instances.filter((item) => item.enabled).map((item) => refreshInstance(item.id))
      )
    }
  }

  return (
    <>
      <SettingsGroup
        title={t('accounts.antigravity.instances.title', 'Antigravity instances')}
        description={t(
          'accounts.antigravity.instances.description',
          'Run concurrent Antigravity harnesses with isolated accounts, quotas, and model access.'
        )}
        action={
          <div className="flex items-center gap-1.5">
            {instances.length > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={refreshingIds.size > 0}
                onClick={() => void refreshAll()}
              >
                {refreshingIds.size > 0 ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                {t('accounts.antigravity.instances.refreshAll', 'Refresh quotas')}
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => {
                setEditing(null)
                setDialogOpen(true)
              }}
            >
              <Plus className="size-3.5" />
              {t('accounts.antigravity.instances.add', 'Add instance')}
            </Button>
          </div>
        }
      >
        {instances.length === 0 ? (
          <div data-settings-row="" className="py-3">
            <AccountCardPlaceholder>
              {t(
                'accounts.antigravity.instances.empty',
                'No custom Antigravity instances configured yet.'
              )}
            </AccountCardPlaceholder>
          </div>
        ) : (
          instances.map((instance) => (
            <AntigravityInstanceRow
              key={instance.id}
              instance={instance}
              usage={usages[instance.id]}
              accounts={accounts}
              now={now}
              refreshing={refreshingIds.has(instance.id)}
              onToggleEnabled={(enabled) => void handleToggleEnabled(instance, enabled)}
              onRefresh={() => void refreshInstance(instance.id)}
              onEdit={() => {
                setEditing(instance)
                setDialogOpen(true)
              }}
              onDelete={() => void handleDelete(instance)}
            />
          ))
        )}
      </SettingsGroup>

      <AntigravityInstanceDialog
        open={dialogOpen}
        owner={owner}
        editing={editing}
        existingIds={existingIds}
        accounts={accounts}
        onOpenChange={setDialogOpen}
        onSave={handleSaveInstance}
      />
    </>
  )
}
