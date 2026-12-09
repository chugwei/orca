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
import {
  explicitStructuredLaunchSeedOptions,
  STRUCTURED_LAUNCH_SEED_OPTION_IDS
} from '../../shared/native-chat/input/session-options/native-chat-session-option-defaults'
import { unpickedFastModeIsOff } from '../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import {
  AGENT_CHAT_PERMISSION_MODE_OPTION_ID,
  newChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { supportedStructuredSeedOptions } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'

type LaunchSettings = Parameters<typeof explicitStructuredLaunchSeedOptions>[0]

/**
 * The bot's own launch comes first. A conversation the owner opens keeps the chat defaults otherwise.
 * Background work (Look around, tidy-up, an automation's new conversation) never reads the model
 * remembered from the owner's last chat pick: without the bot's own model it takes the owner's
 * explicit default for the agent (Settings > Agents), else the agent's own default. A launch that
 * sets only options keeps them over that default.
 */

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

export function botEffectiveLaunchOptions(
  settings: LaunchSettings,
  bot: Pick<Bot, 'agent' | 'launch'> & Partial<Pick<Bot, 'harnessInstanceId' | 'orchestration'>>
): Record<string, string> {
  const resolved = resolveBotCoordinatorTarget(bot)
  return supportedStructuredSeedOptions(
    resolved.agent,
    botStartOptions(() => settings, bot, true)
  )
}

export function botLaunchOptionsMatch(
  agent: string,
  recordOptions: Readonly<Record<string, string>> | undefined,
  expectedOptions: Readonly<Record<string, string>>
): boolean {
  const saved = supportedStructuredSeedOptions(agent, recordOptions)
  const expected = supportedStructuredSeedOptions(agent, expectedOptions)
  const fastOff = unpickedFastModeIsOff(agent)
  const norm = (opts: Record<string, string>, k: string) =>
    k === 'fastMode' && opts[k] === 'false' && fastOff ? undefined : opts[k]
  return STRUCTURED_LAUNCH_SEED_OPTION_IDS.every((key) => norm(saved, key) === norm(expected, key))
}

type ReusableChatStore = {
  isSessionInBackground?: (sessionId: string) => boolean
  getRecord: (id: string) => {
    provider: string
    harnessInstanceId?: string
    options?: Readonly<Record<string, string>>
  } | null
} | null

export function findReusableEmptyBotChat(
  chats: readonly { chatId: string; empty: boolean }[],
  tabbed: ReadonlySet<string>,
  store: ReusableChatStore,
  bot: Pick<Bot, 'agent' | 'launch'> & Partial<Pick<Bot, 'harnessInstanceId' | 'orchestration'>>,
  reusable: (chatId: string) => boolean,
  launchOptions?: (bot: Pick<Bot, 'agent' | 'launch'>) => Readonly<Record<string, string>>
): string | null {
  const resolved = resolveBotCoordinatorTarget(bot)
  const expected =
    launchOptions?.(bot) ??
    supportedStructuredSeedOptions(resolved.agent, botLaunchSeedOptions(resolved.launch))
  return (
    chats.find((c) => {
      const open = tabbed.has(c.chatId) || store?.isSessionInBackground?.(c.chatId) === true
      const record = c.empty && open ? store?.getRecord(c.chatId) : null
      return (
        record?.provider === resolved.agent &&
        toOptionalAntigravityInstanceId(record.harnessInstanceId) ===
          toOptionalAntigravityInstanceId(resolved.harnessInstanceId) &&
        botLaunchOptionsMatch(resolved.agent, record.options, expected) &&
        reusable(c.chatId)
      )
    })?.chatId ?? null
  )
}
