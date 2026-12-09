import type { BotOrchestration } from '../../shared/bot-types'
import {
  enabledOrchestrationStages,
  formatOrchestrationTargetLabel
} from '../../shared/bots/bot-orchestration'
import { ORCA_CLI_SHELL_LAUNCHER } from '../../shared/cli/orca-cli-display-command'

const BOT_ORCA_CLI = process.platform === 'win32' ? 'orca' : ORCA_CLI_SHELL_LAUNCHER

export function renderBotOrchestrationPlan(
  orchestration: BotOrchestration | undefined
): string | null {
  const stages = enabledOrchestrationStages(orchestration)
  if (stages.length === 0) {
    return null
  }
  const lines: string[] = [
    '## Orchestration Plan',
    '',
    'Follow these configured stage routes by default unless your owner explicitly asks for a different agent, instance, or model for the current turn.',
    ''
  ]
  stages.forEach((stage, index) => {
    const primaryLabel = formatOrchestrationTargetLabel(stage.primary)
    const fallbackSummary =
      stage.fallbacks.length > 0
        ? ` · Fallbacks: ${stage.fallbacks
            .map((rule) => `${rule.on.join('/')} -> ${formatOrchestrationTargetLabel(rule.target)}`)
            .join(' ; ')}`
        : ''
    const detail = stage.description?.trim() ? ` — ${stage.description.trim()}` : ''
    lines.push(
      `${index + 1}. **${stage.label}** (\`--stage ${stage.id}\`, role: \`${stage.role}\`, ${stage.executionKind}): \`${primaryLabel}\`${fallbackSummary}${detail}`
    )
    if (stage.executionKind === 'worker') {
      lines.push(
        `   Dispatch: \`${BOT_ORCA_CLI} orchestration worker-start --stage ${stage.id} --worktree new-child --repo <project> --spec '...'\``
      )
    }
  })
  lines.push(
    '',
    'When starting a worker for a configured stage, pass `--stage <stage_id>`. Orca locks that stage’s agent, instance, model, effort, and automatic 429/failure fallback chain on the host; omit manual `--agent`, `--instance`, `--model`, and `--effort` unless your owner explicitly asks to override.'
  )
  return lines.join('\n')
}

export function botOrchestrationUpdateText(orchestration: BotOrchestration | undefined): string {
  const plan = renderBotOrchestrationPlan(orchestration)
  if (!plan) {
    return '[Orca orchestration update: multi-stage orchestration is now disabled. Follow your default agent rules for subsequent dispatches.]'
  }
  return `[Orca orchestration update: your routing plan changed. Follow the updated Orchestration Plan below for subsequent dispatches.]\n\n${plan}`
}
