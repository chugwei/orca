import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { BotAgent } from '../../../../../shared/bot-types'
import type { OrchestrationStage } from '../../../../../shared/bots/bot-orchestration'
import { OrchestrationFallbackChain } from './OrchestrationFallbackChain'
import { OrchestrationTargetPicker } from './OrchestrationTargetPicker'
import type { BotOrchestrationCatalogs } from './use-bot-orchestration-catalogs'

export function OrchestrationStageCard({
  stage,
  index,
  total,
  agentChoices,
  catalogs,
  disabled,
  onChange,
  onMoveUp,
  onMoveDown,
  onRemove
}: {
  stage: OrchestrationStage
  index: number
  total: number
  agentChoices: readonly BotAgent[]
  catalogs: BotOrchestrationCatalogs
  disabled?: boolean
  onChange: (next: OrchestrationStage) => void
  onMoveUp: () => void
  onMoveDown: () => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [notesOpen, setNotesOpen] = useState(Boolean(stage.description?.trim()))

  const handleLabelChange = (value: string): void => {
    const trimmed = value.slice(0, 80)
    onChange({ ...stage, label: trimmed })
  }

  const handleKindChange = (value: string): void => {
    if (value === 'coordinator' || value === 'worker') {
      onChange({ ...stage, executionKind: value })
    }
  }

  return (
    <div
      data-slot="orchestration-stage-card"
      className={cn(
        'space-y-3 rounded-[10px] border border-border bg-card p-3 shadow-xs transition-opacity',
        !stage.enabled && 'opacity-60'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-3xs font-semibold tabular-nums text-foreground">
          {index + 1}
        </span>
        <Input
          density="compact"
          value={stage.label}
          disabled={disabled}
          aria-label={t('settings.bots.orchestration.stageNameLabel', 'Stage name')}
          placeholder={t('settings.bots.orchestration.stageNamePlaceholder', 'Stage name')}
          onChange={(event) => handleLabelChange(event.target.value)}
          className="min-w-28 flex-1"
        />
        <Badge variant="accountRuntimeTag">{stage.id}</Badge>
        <Select value={stage.executionKind} onValueChange={handleKindChange} disabled={disabled}>
          <SelectTrigger size="xs" className="w-28 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="coordinator">
              {t('settings.bots.orchestration.kindCoordinator', 'Coordinator')}
            </SelectItem>
            <SelectItem value="worker">
              {t('settings.bots.orchestration.kindWorker', 'Worker')}
            </SelectItem>
          </SelectContent>
        </Select>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Switch
            size="compact"
            checked={stage.enabled}
            disabled={disabled}
            aria-label={t('settings.bots.orchestration.toggleStage', 'Enable stage {{label}}', {
              label: stage.label || stage.id
            })}
            onCheckedChange={(enabled) => onChange({ ...stage, enabled })}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={disabled || index === 0}
                aria-label={t('settings.bots.orchestration.moveUp', 'Move stage up')}
                onClick={onMoveUp}
              >
                <ArrowUp className="size-3.5 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('settings.bots.orchestration.moveUp', 'Move stage up')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={disabled || index === total - 1}
                aria-label={t('settings.bots.orchestration.moveDown', 'Move stage down')}
                onClick={onMoveDown}
              >
                <ArrowDown className="size-3.5 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('settings.bots.orchestration.moveDown', 'Move stage down')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={disabled || total <= 1}
                aria-label={t('settings.bots.orchestration.removeStage', 'Remove stage')}
                onClick={onRemove}
              >
                <Trash2 className="size-3.5 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('settings.bots.orchestration.removeStage', 'Remove stage')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="space-y-1.5">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setNotesOpen((open) => !open)}
        >
          {notesOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          <span>{t('settings.bots.orchestration.stageGuidance', 'Routing guidance')}</span>
        </button>
        {notesOpen ? (
          <Input
            density="compact"
            value={stage.description ?? ''}
            disabled={disabled}
            aria-label={t('settings.bots.orchestration.stageGuidance', 'Routing guidance')}
            placeholder={t(
              'settings.bots.orchestration.stageGuidancePlaceholder',
              'When to route work to this stage'
            )}
            onChange={(event) =>
              onChange({
                ...stage,
                description: event.target.value.slice(0, 400) || undefined
              })
            }
          />
        ) : null}
      </div>

      <div className="space-y-1.5">
        <div className="text-2xs font-medium text-muted-foreground">
          {t('settings.bots.orchestration.primaryTarget', 'Primary target')}
        </div>
        <OrchestrationTargetPicker
          target={stage.primary}
          agentChoices={agentChoices}
          catalogs={catalogs}
          disabled={disabled}
          onChange={(primary) => onChange({ ...stage, primary })}
        />
      </div>

      <OrchestrationFallbackChain
        primary={stage.primary}
        fallbacks={stage.fallbacks}
        agentChoices={agentChoices}
        catalogs={catalogs}
        disabled={disabled}
        onChange={(fallbacks) => onChange({ ...stage, fallbacks })}
      />
    </div>
  )
}
