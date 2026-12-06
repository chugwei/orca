import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { botAgentLabel } from '@/components/bots/bot-presentation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  normalizeAntigravityInstanceId
} from '../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  isBotAgent,
  type BotAgent,
  type OrchestrationTarget
} from '../../../../../shared/bot-types'
import { normalizeOrchestrationTarget } from '../../../../../shared/bots/bot-orchestration'
import { antigravityInstanceAccentDotClass } from '../accounts/providers/antigravity-instance-display'
import type { BotOrchestrationCatalogs } from './use-bot-orchestration-catalogs'

const DEFAULT_VALUE = '__default__'

export function OrchestrationTargetPicker({
  target,
  agentChoices,
  catalogs,
  disabled,
  compact,
  onChange
}: {
  target: OrchestrationTarget
  agentChoices: readonly BotAgent[]
  catalogs: BotOrchestrationCatalogs
  disabled?: boolean
  compact?: boolean
  onChange: (next: OrchestrationTarget) => void
}): React.JSX.Element {
  const t = useTranslate()
  const normalized = normalizeOrchestrationTarget(target)
  const agents = agentChoices.includes(normalized.agent)
    ? agentChoices
    : [normalized.agent, ...agentChoices]
  const instanceChoices = catalogs.instanceChoicesFor(normalized.agent)
  const catalog = catalogs.modelCatalogFor(normalized.agent, normalized.harnessInstanceId)

  const selectedInstanceValue =
    normalized.agent === 'antigravity'
      ? normalizeAntigravityInstanceId(normalized.harnessInstanceId)
      : (normalized.accountId ?? 'default')

  const selectedModel = catalog.models.find((entry) => entry.id === normalized.model)
  const modelEffortChoices = selectedModel
    ? [...selectedModel.efforts, ...(selectedModel.chatEfforts ?? [])].filter(
        (choice, index, list) => list.findIndex((item) => item.value === choice.value) === index
      )
    : []
  const fallbackEffortChoices = [
    { value: 'none', label: t('settings.bots.orchestration.effortNone', 'None') },
    { value: 'low', label: t('settings.bots.orchestration.effortLow', 'Low') },
    { value: 'medium', label: t('settings.bots.orchestration.effortMedium', 'Medium') },
    { value: 'high', label: t('settings.bots.orchestration.effortHigh', 'High') },
    { value: 'xhigh', label: t('settings.bots.orchestration.effortXHigh', 'Extra high') },
    { value: 'max', label: t('settings.bots.orchestration.effortMax', 'Max') }
  ]
  const effortChoices = modelEffortChoices.length > 0 ? modelEffortChoices : fallbackEffortChoices

  const handleAgentChange = (nextAgentRaw: string): void => {
    if (!isBotAgent(nextAgentRaw) || nextAgentRaw === normalized.agent) {
      return
    }
    onChange({ agent: nextAgentRaw })
  }

  const handleInstanceChange = (value: string): void => {
    if (normalized.agent === 'antigravity') {
      const nextInstance = value === DEFAULT_ANTIGRAVITY_INSTANCE_ID ? undefined : value
      onChange(
        normalizeOrchestrationTarget({
          ...normalized,
          harnessInstanceId: nextInstance,
          accountId: undefined
        })
      )
      return
    }
    const nextAccount = value === 'default' ? undefined : value
    onChange(
      normalizeOrchestrationTarget({
        ...normalized,
        harnessInstanceId: undefined,
        accountId: nextAccount
      })
    )
  }

  const handleModelChange = (value: string): void => {
    const nextModel = value === DEFAULT_VALUE ? undefined : value
    onChange(
      normalizeOrchestrationTarget({
        ...normalized,
        model: nextModel,
        effort: nextModel === normalized.model ? normalized.effort : undefined
      })
    )
  }

  const handleEffortChange = (value: string): void => {
    const nextEffort = value === DEFAULT_VALUE ? undefined : value
    onChange(normalizeOrchestrationTarget({ ...normalized, effort: nextEffort }))
  }

  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-2 @min-[420px]/settings-view:grid-cols-2',
        compact && 'gap-1.5'
      )}
    >
      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-2xs font-medium text-muted-foreground">
          {t('settings.bots.orchestration.fieldAgent', 'Agent')}
        </span>
        <Select value={normalized.agent} onValueChange={handleAgentChange} disabled={disabled}>
          <SelectTrigger size="xs" className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {agents.map((agent) => (
              <SelectItem key={agent} value={agent}>
                <AgentIcon agent={agent} size={13} className="shrink-0" />
                <span className="truncate">{botAgentLabel(agent)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-2xs font-medium text-muted-foreground">
          {t('settings.bots.orchestration.fieldInstance', 'Instance / Account')}
        </span>
        <Select
          value={selectedInstanceValue}
          onValueChange={handleInstanceChange}
          disabled={disabled || instanceChoices.length <= 1}
        >
          <SelectTrigger size="xs" className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {instanceChoices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.accentColor ? (
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      antigravityInstanceAccentDotClass(choice.accentColor)
                    )}
                  />
                ) : null}
                <span className="truncate">{choice.label}</span>
                {choice.detail ? (
                  <span className="truncate text-2xs text-muted-foreground">{choice.detail}</span>
                ) : null}
                {typeof choice.remainingPercent === 'number' ? (
                  <span className="ml-auto shrink-0 tabular-nums text-2xs text-muted-foreground">
                    {choice.remainingPercent}%
                  </span>
                ) : null}
                {choice.disabled ? (
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {t('settings.bots.orchestration.disabledSuffix', '(disabled)')}
                  </span>
                ) : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <label className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-1 text-2xs font-medium text-muted-foreground">
          <span>{t('settings.bots.orchestration.fieldModel', 'Model')}</span>
          {catalog.loading ? <Loader2 className="size-3 animate-spin" /> : null}
        </span>
        <Select
          value={normalized.model ?? DEFAULT_VALUE}
          onValueChange={handleModelChange}
          disabled={disabled}
        >
          <SelectTrigger size="xs" className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value={DEFAULT_VALUE}>
              {t('settings.bots.orchestration.agentDefault', 'Agent default')}
            </SelectItem>
            {normalized.model && !selectedModel ? (
              <SelectItem value={normalized.model}>{normalized.model}</SelectItem>
            ) : null}
            {catalog.models.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                <span className="truncate">{model.label}</span>
                {model.isDefault ? (
                  <span className="ml-auto shrink-0 text-2xs text-muted-foreground">
                    {t('settings.bots.orchestration.defaultTag', 'Default')}
                  </span>
                ) : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-2xs font-medium text-muted-foreground">
          {t('settings.bots.orchestration.fieldEffort', 'Thinking / Effort')}
        </span>
        <Select
          value={normalized.effort ?? DEFAULT_VALUE}
          onValueChange={handleEffortChange}
          disabled={disabled}
        >
          <SelectTrigger size="xs" className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value={DEFAULT_VALUE}>
              {t('settings.bots.orchestration.modelDefault', 'Model default')}
            </SelectItem>
            {normalized.effort &&
            !effortChoices.some((choice) => choice.value === normalized.effort) ? (
              <SelectItem value={normalized.effort}>{normalized.effort}</SelectItem>
            ) : null}
            {effortChoices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
    </div>
  )
}
