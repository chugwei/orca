import { Copy, Plus, Trash2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  normalizeAntigravityInstanceId
} from '../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  BOT_ORCHESTRATION_MAX_FALLBACKS,
  isOrchestrationFallbackTrigger,
  normalizeOrchestrationTarget,
  type OrchestrationFallbackRule,
  type OrchestrationFallbackTrigger,
  type OrchestrationTarget
} from '../../../../../shared/bots/bot-orchestration'
import type { BotAgent } from '../../../../../shared/bot-types'
import { OrchestrationTargetPicker } from './OrchestrationTargetPicker'
import type { BotOrchestrationCatalogs } from './use-bot-orchestration-catalogs'

function FallbackFlowArrow(): React.JSX.Element {
  return (
    <div aria-hidden className="flex items-center justify-center py-0.5 text-muted-foreground/70">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path
          d="M8 1.5V13M8 13L4.75 9.75M8 13L11.25 9.75"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  )
}

function nextFallbackId(fallbacks: readonly OrchestrationFallbackRule[]): string {
  const used = new Set(fallbacks.map((rule) => rule.id))
  for (let index = 1; index < 100; index += 1) {
    const candidate = `fallback-${index}`
    if (!used.has(candidate)) {
      return candidate
    }
  }
  return `fallback-${Date.now().toString(36)}`
}

function pickNextAlternateInstanceTarget(
  primary: OrchestrationTarget,
  fallbacks: readonly OrchestrationFallbackRule[],
  catalogs: BotOrchestrationCatalogs
): OrchestrationTarget {
  const choices = catalogs.instanceChoicesFor(primary.agent).filter((choice) => !choice.disabled)
  if (primary.agent === 'antigravity') {
    const used = new Set<string>([
      normalizeAntigravityInstanceId(primary.harnessInstanceId),
      ...fallbacks
        .filter((rule) => rule.target.agent === 'antigravity')
        .map((rule) => normalizeAntigravityInstanceId(rule.target.harnessInstanceId))
    ])
    const candidate = choices.find((choice) => !used.has(choice.value)) ?? choices[0]
    const nextInstance =
      candidate && candidate.value !== DEFAULT_ANTIGRAVITY_INSTANCE_ID ? candidate.value : undefined
    return normalizeOrchestrationTarget({
      ...primary,
      harnessInstanceId: nextInstance,
      accountId: undefined
    })
  }
  const usedAccounts = new Set<string>([
    primary.accountId ?? 'default',
    ...fallbacks
      .filter((rule) => rule.target.agent === primary.agent)
      .map((rule) => rule.target.accountId ?? 'default')
  ])
  const candidate = choices.find((choice) => !usedAccounts.has(choice.value))
  return normalizeOrchestrationTarget({
    ...primary,
    accountId: candidate && candidate.value !== 'default' ? candidate.value : undefined
  })
}

export function OrchestrationFallbackChain({
  primary,
  fallbacks,
  agentChoices,
  catalogs,
  disabled,
  onChange
}: {
  primary: OrchestrationTarget
  fallbacks: readonly OrchestrationFallbackRule[]
  agentChoices: readonly BotAgent[]
  catalogs: BotOrchestrationCatalogs
  disabled?: boolean
  onChange: (next: OrchestrationFallbackRule[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const atLimit = fallbacks.length >= BOT_ORCHESTRATION_MAX_FALLBACKS
  const canCloneSwitchInstance =
    catalogs.instanceChoicesFor(primary.agent).filter((choice) => !choice.disabled).length > 1

  const triggerLabel = (trigger: OrchestrationFallbackTrigger): string => {
    switch (trigger) {
      case 'rate_limit':
        return t('settings.bots.orchestration.triggerRateLimit', '429 / Quota limit')
      case 'launch_error':
        return t('settings.bots.orchestration.triggerLaunchError', 'Launch error')
      case 'timeout':
        return t('settings.bots.orchestration.triggerTimeout', 'Timeout')
      case 'any':
        return t('settings.bots.orchestration.triggerAny', 'Any failure')
    }
  }

  const addFallback = (
    target: OrchestrationTarget,
    trigger: OrchestrationFallbackTrigger
  ): void => {
    if (atLimit) {
      return
    }
    onChange([
      ...fallbacks,
      {
        id: nextFallbackId(fallbacks),
        on: [trigger],
        target: normalizeOrchestrationTarget(target)
      }
    ])
  }

  const updateRule = (index: number, patch: Partial<OrchestrationFallbackRule>): void => {
    onChange(fallbacks.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)))
  }

  const removeRule = (index: number): void => {
    onChange(fallbacks.filter((_, i) => i !== index))
  }

  return (
    <div className="space-y-2 border-t border-border pt-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-foreground">
            {t('settings.bots.orchestration.fallbackTitle', 'Fallback chain')}
          </span>
          {fallbacks.length > 0 ? (
            <Badge variant="accountRuntimeTag">{fallbacks.length}</Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canCloneSwitchInstance ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled || atLimit}
              onClick={() =>
                addFallback(
                  pickNextAlternateInstanceTarget(primary, fallbacks, catalogs),
                  'rate_limit'
                )
              }
            >
              <Copy className="size-3" />
              {t('settings.bots.orchestration.cloneSwitchInstance', 'Clone · switch instance')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled || atLimit}
            onClick={() => addFallback(primary, 'rate_limit')}
          >
            <Plus className="size-3" />
            {t('settings.bots.orchestration.addFallback', 'Add fallback')}
          </Button>
        </div>
      </div>

      {fallbacks.length > 0 ? (
        <div className="space-y-0.5">
          {fallbacks.map((rule, index) => {
            const primaryTrigger = rule.on[0] ?? 'rate_limit'
            return (
              <div key={rule.id}>
                {index > 0 ? <FallbackFlowArrow /> : null}
                <div className="space-y-2 rounded-lg border border-border bg-background/60 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Badge variant="accountRuntimeTag">
                        {t('settings.bots.orchestration.fallbackStep', 'Fallback {{n}}', {
                          n: index + 1
                        })}
                      </Badge>
                      <Select
                        value={primaryTrigger}
                        onValueChange={(value) => {
                          if (isOrchestrationFallbackTrigger(value)) {
                            updateRule(index, { on: [value] })
                          }
                        }}
                        disabled={disabled}
                      >
                        <SelectTrigger size="xs" className="h-6 min-w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper">
                          {(['rate_limit', 'launch_error', 'timeout', 'any'] as const).map(
                            (trigger) => (
                              <SelectItem key={trigger} value={trigger}>
                                {triggerLabel(trigger)}
                              </SelectItem>
                            )
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={disabled}
                          aria-label={t(
                            'settings.bots.orchestration.removeFallback',
                            'Remove fallback'
                          )}
                          onClick={() => removeRule(index)}
                        >
                          <Trash2 className="size-3.5 text-muted-foreground" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t('settings.bots.orchestration.removeFallback', 'Remove fallback')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <OrchestrationTargetPicker
                    target={rule.target}
                    agentChoices={agentChoices}
                    catalogs={catalogs}
                    disabled={disabled}
                    compact
                    onChange={(nextTarget) => updateRule(index, { target: nextTarget })}
                  />
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
