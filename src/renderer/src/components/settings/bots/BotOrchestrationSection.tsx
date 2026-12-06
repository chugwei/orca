import { useContext, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useBotAgentMenu } from '@/components/bots/use-bot-agent-choices'
import {
  SettingsControlsOffContext,
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../../../shared/bot-types'
import {
  BOT_ORCHESTRATION_MAX_STAGES,
  BotOrchestrationSchema,
  formatOrchestrationTargetLabel,
  nextUniqueOrchestrationStageId,
  normalizeOrchestrationTarget,
  type BotOrchestration,
  type OrchestrationStage
} from '../../../../../shared/bots/bot-orchestration'
import {
  buildBotOrchestrationPreset,
  type BotOrchestrationPresetId
} from '../../../../../shared/bots/bot-orchestration-presets'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { OrchestrationStageCard } from './OrchestrationStageCard'
import { useBotOrchestrationCatalogs } from './use-bot-orchestration-catalogs'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

function StagePipelineConnector({
  fromStage,
  toStage
}: {
  fromStage: OrchestrationStage
  toStage: OrchestrationStage
}): React.JSX.Element {
  const t = useTranslate()
  const label =
    fromStage.executionKind === 'coordinator' && toStage.executionKind === 'worker'
      ? t('settings.bots.orchestration.flowDelegates', 'Delegates')
      : t('settings.bots.orchestration.flowNext', 'Next stage')
  return (
    <div aria-hidden className="flex flex-col items-center py-0.5 text-muted-foreground">
      <svg width="24" height="26" viewBox="0 0 24 26" fill="none">
        <path
          d="M12 1V22M12 22L7.5 17.5M12 22L16.5 17.5"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="-mt-1 rounded-full border border-border bg-background px-2 py-0.5 text-3xs font-medium text-muted-foreground">
        {label}
      </span>
    </div>
  )
}

function defaultOrchestrationForBot(
  bot: Bot,
  antigravityInstanceIds: readonly string[],
  t: (key: string, defaultValue: string) => string
): BotOrchestration {
  return buildBotOrchestrationPreset(
    'plan-code-review',
    {
      agent: bot.agent,
      harnessInstanceId: bot.harnessInstanceId,
      model: bot.launch?.model,
      effort: bot.launch?.options?.effort,
      antigravityInstanceIds
    },
    t
  )
}

export function BotOrchestrationSection({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const menu = useBotAgentMenu(bot.hostId, true, bot.agent)
  const worktreeId = folderWorkspaceKey(bot.folderWorkspaceId)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  const catalogs = useBotOrchestrationCatalogs({
    hostId: bot.hostId,
    worktreeId,
    fallbackAgent: bot.agent,
    orchestration: bot.orchestration
  })

  const enabledInstanceIds = useMemo(
    () => catalogs.antigravityInstances.filter((entry) => entry.enabled).map((entry) => entry.id),
    [catalogs.antigravityInstances]
  )

  const orchestration = useMemo(
    () => bot.orchestration ?? defaultOrchestrationForBot(bot, enabledInstanceIds, t),
    [bot, enabledInstanceIds, t]
  )
  const isEnabled = bot.orchestration?.enabled === true

  const commit = (next: BotOrchestration): void => {
    const sanitized: BotOrchestration = {
      ...next,
      stages: next.stages.map((stage) => ({
        ...stage,
        label: stage.label.trim() || stage.id,
        primary: normalizeOrchestrationTarget(stage.primary),
        fallbacks: stage.fallbacks.map((rule) => ({
          ...rule,
          target: normalizeOrchestrationTarget(rule.target)
        }))
      }))
    }
    const parsed = BotOrchestrationSchema.safeParse(sanitized)
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Invalid orchestration configuration')
      return
    }
    setValidationError(null)
    void update({ orchestration: parsed.data })
  }

  const handleToggleEnabled = (enabled: boolean): void => {
    commit({ ...orchestration, enabled })
  }

  const handleApplyPreset = (presetId: BotOrchestrationPresetId): void => {
    const built = buildBotOrchestrationPreset(
      presetId,
      {
        agent: bot.agent,
        harnessInstanceId: bot.harnessInstanceId,
        model: bot.launch?.model,
        effort: bot.launch?.options?.effort,
        antigravityInstanceIds: enabledInstanceIds
      },
      t
    )
    commit(built)
  }

  const handleAddStage = (): void => {
    if (orchestration.stages.length >= BOT_ORCHESTRATION_MAX_STAGES) {
      return
    }
    const id = nextUniqueOrchestrationStageId(orchestration.stages, 'worker')
    const nextStage: OrchestrationStage = {
      id,
      role: id,
      label: t('settings.bots.orchestration.newStageLabel', 'Stage {{n}}', {
        n: orchestration.stages.length + 1
      }),
      enabled: true,
      executionKind: 'worker',
      primary: normalizeOrchestrationTarget({
        agent: bot.agent,
        harnessInstanceId: bot.harnessInstanceId,
        model: bot.launch?.model,
        effort: bot.launch?.options?.effort
      }),
      fallbacks: []
    }
    commit({ ...orchestration, enabled: true, stages: [...orchestration.stages, nextStage] })
  }

  const updateStage = (index: number, nextStage: OrchestrationStage): void => {
    commit({
      ...orchestration,
      stages: orchestration.stages.map((stage, i) => (i === index ? nextStage : stage))
    })
  }

  const moveStage = (fromIndex: number, toIndex: number): void => {
    if (toIndex < 0 || toIndex >= orchestration.stages.length) {
      return
    }
    const nextStages = [...orchestration.stages]
    const [moved] = nextStages.splice(fromIndex, 1)
    if (!moved) {
      return
    }
    nextStages.splice(toIndex, 0, moved)
    commit({ ...orchestration, stages: nextStages })
  }

  const removeStage = (index: number): void => {
    if (orchestration.stages.length <= 1) {
      return
    }
    commit({
      ...orchestration,
      stages: orchestration.stages.filter((_, i) => i !== index)
    })
  }

  const activeStageCount = orchestration.stages.filter((stage) => stage.enabled).length

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SettingsInsetGroup
        foot={t(
          'settings.bots.orchestration.sectionFoot',
          'Enabled stages inject routing instructions and lock agent, instance, model, effort, and 429 failover when workers start with --stage.'
        )}
      >
        <SettingsInsetRow
          title={t('settings.bots.orchestration.enableTitle', 'Multi-stage orchestration')}
          detail={
            isEnabled
              ? t('settings.bots.orchestration.activeSummary', '{{count}} active stages', {
                  count: activeStageCount
                })
              : t('settings.bots.orchestration.offSummary', 'Uses the bot default agent and model.')
          }
          end={
            <Switch
              size="compact"
              checked={isEnabled}
              disabled={controlsOff}
              aria-label={t('settings.bots.orchestration.enableTitle', 'Multi-stage orchestration')}
              onCheckedChange={handleToggleEnabled}
            />
          }
        />
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
          <span className="mr-1 text-2xs font-medium text-muted-foreground">
            {t('settings.bots.orchestration.presetsLabel', 'Presets')}
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={controlsOff}
            onClick={() => handleApplyPreset('solo-default')}
          >
            {t('settings.bots.orchestration.presetSolo', 'Solo default')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={controlsOff}
            onClick={() => handleApplyPreset('plan-code-review')}
          >
            {t('settings.bots.orchestration.presetPlanCodeReview', 'Plan · Code · Review')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={controlsOff}
            onClick={() => handleApplyPreset('antigravity-multi-instance-pool')}
          >
            {t('settings.bots.orchestration.presetAntigravityPool', 'Antigravity 429 pool')}
          </Button>
        </div>
      </SettingsInsetGroup>

      {validationError ? (
        <p role="alert" className="px-1 text-xs text-destructive">
          {validationError}
        </p>
      ) : null}

      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">
            {t('settings.bots.orchestration.pipelineTitle', 'Stage pipeline')}
          </h3>
          <Badge variant="accountRuntimeTag">{orchestration.stages.length}</Badge>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={controlsOff || orchestration.stages.length >= BOT_ORCHESTRATION_MAX_STAGES}
          onClick={handleAddStage}
        >
          <Plus className="size-3" />
          {t('settings.bots.orchestration.addStage', 'Add stage')}
        </Button>
      </div>

      <div className="flex min-w-0 flex-col">
        {orchestration.stages.map((stage, index) => (
          <div key={stage.id} className="flex min-w-0 flex-col">
            {index > 0 ? (
              <StagePipelineConnector fromStage={orchestration.stages[index - 1]} toStage={stage} />
            ) : null}
            <OrchestrationStageCard
              stage={stage}
              index={index}
              total={orchestration.stages.length}
              agentChoices={menu.choices}
              catalogs={catalogs}
              disabled={controlsOff}
              onChange={(nextStage) => updateStage(index, nextStage)}
              onMoveUp={() => moveStage(index, index - 1)}
              onMoveDown={() => moveStage(index, index + 1)}
              onRemove={() => removeStage(index)}
            />
          </div>
        ))}
      </div>

      <SettingsInsetGroup>
        <button
          type="button"
          onClick={() => setPreviewOpen((open) => !open)}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {previewOpen ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
          <span>{t('settings.bots.orchestration.previewTitle', 'Routing preview')}</span>
        </button>
        {previewOpen ? (
          <div className="space-y-2 border-t border-border px-3 py-2.5 text-xs">
            <ul className="space-y-1 text-muted-foreground">
              {orchestration.stages.map((stage) => (
                <li key={stage.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-foreground">{stage.id}</span>
                  <span>({stage.executionKind})</span>
                  <span>{formatOrchestrationTargetLabel(stage.primary)}</span>
                  {stage.fallbacks.length > 0 ? (
                    <span className="text-2xs">
                      {t('settings.bots.orchestration.previewFallbacks', '+{{count}} fallback', {
                        count: stage.fallbacks.length
                      })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <pre className="scrollbar-sleek max-h-48 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-3xs text-muted-foreground">
              {JSON.stringify(orchestration, null, 2)}
            </pre>
          </div>
        ) : null}
      </SettingsInsetGroup>
    </div>
  )
}
