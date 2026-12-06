// The model and options a bot's new conversation starts on.
import type { Bot, BotAgent } from '../../shared/bot-types'
import {
  botLaunchFromChoices,
  botLaunchSeedOptions,
  type BotLaunch
} from '../../shared/bots/bot-launch'
import {
  findCoordinatorOrchestrationStage,
  normalizeOrchestrationTarget,
  type OrchestrationStage
} from '../../shared/bots/bot-orchestration'
import { toOptionalAntigravityInstanceId } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { explicitStructuredLaunchSeedOptions } from '../../shared/native-chat/input/session-options/native-chat-session-option-defaults'

type LaunchSettings = Parameters<typeof explicitStructuredLaunchSeedOptions>[0]

/**
 * The bot's own launch comes first. A conversation the owner opens keeps the chat defaults otherwise.
 * Background work (Look around, tidy-up, an automation's new conversation) never reads the model
 * remembered from the owner's last chat pick: without the bot's own model it takes the owner's
 * explicit default for the agent (Settings > Agents), else the agent's own default. A launch that
 * sets only options keeps them over that default.
 */
import {
  AGENT_CHAT_PERMISSION_MODE_OPTION_ID,
  newChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { supportedStructuredSeedOptions } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'

export type ResolvedBotCoordinatorTarget = {
  agent: BotAgent
  harnessInstanceId?: string
  accountId?: string
  launch?: BotLaunch
  stage: OrchestrationStage | null
}

/** Resolves the coordinator target from enabled orchestration when present, else the bot's own defaults. */
export function resolveBotCoordinatorTarget(
  bot: Pick<Bot, 'agent' | 'launch'> & Partial<Pick<Bot, 'harnessInstanceId' | 'orchestration'>>
): ResolvedBotCoordinatorTarget {
  const stage = findCoordinatorOrchestrationStage(bot.orchestration)
  if (!stage) {
    const harnessInstanceId =
      bot.agent === 'antigravity'
        ? toOptionalAntigravityInstanceId(bot.harnessInstanceId)
        : undefined
    return {
      agent: bot.agent,
      ...(harnessInstanceId ? { harnessInstanceId } : {}),
      ...(bot.launch ? { launch: bot.launch } : {}),
      stage: null
    }
  }
  const primary = normalizeOrchestrationTarget(stage.primary)
  const launch = botLaunchFromChoices({
    ...(primary.model ? { model: primary.model } : {}),
    ...(primary.effort ? { options: { effort: primary.effort } } : {})
  })
  return {
    agent: primary.agent,
    ...(primary.agent === 'antigravity' && primary.harnessInstanceId
      ? { harnessInstanceId: primary.harnessInstanceId }
      : {}),
    ...(primary.accountId ? { accountId: primary.accountId } : {}),
    ...(launch ? { launch } : {}),
    stage
  }
}

export function botStartOptions(
  settings: () => LaunchSettings,
  bot: Pick<Bot, 'agent' | 'launch'> & Partial<Pick<Bot, 'harnessInstanceId' | 'orchestration'>>,
  background: boolean
): Record<string, string> {
  const resolved = resolveBotCoordinatorTarget(bot)
  const own = botLaunchSeedOptions(resolved.launch)
  if (!background || own?.model) {
    return own ?? {}
  }
  return {
    ...explicitStructuredLaunchSeedOptions(settings(), resolved.agent),
    ...own
  }
}

export function resolveBotSessionStartOptions(
  settings: () => LaunchSettings,
  bot: Pick<Bot, 'agent' | 'launch' | 'permissionMode'> &
    Partial<Pick<Bot, 'harnessInstanceId' | 'orchestration'>>,
  background: boolean
): Record<string, string> {
  const resolved = resolveBotCoordinatorTarget(bot)
  const permissionMode =
    bot.permissionMode && newChatPermissionMode(resolved.agent, bot.permissionMode)
  const saved = botStartOptions(settings, bot, background)
  const launch = supportedStructuredSeedOptions(resolved.agent, saved)
  const dropped = Object.keys(saved).filter((key) => !(key in launch))
  if (dropped.length) {
    console.warn(
      `[bots] ${resolved.agent} no longer offers ${dropped.join(', ')}; starting without them`
    )
  }
  return {
    ...launch,
    ...(permissionMode ? { [AGENT_CHAT_PERMISSION_MODE_OPTION_ID]: permissionMode } : {})
  }
}
