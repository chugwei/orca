import type { BotOrchestration } from '../../shared/bot-types'
import { botOrchestrationFingerprint } from '../../shared/bots/bot-orchestration'
import { botContextNoteBody, type BotContextChange } from '../../shared/bots/bot-context-note'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { withNoteGiven, type BotTurnNote } from './bot-active-work'
import { botOrchestrationUpdateText, type BotHomeFiles } from './bot-preamble'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotTurnGiven } from './bot-turn-given'
import { linkedSkillsUpdate } from './bot-turn-linked-skills'
import {
  botMemoryKnown,
  botMemoryTopicsUpdateText,
  botMemoryUpdateText,
  botSoulUpdateText,
  type BotMemoryTopics
} from './bot-turn-memory-update'

export function botTurnOrchestrationUpdate(
  currentBotOrchestration: ((botId: string) => BotOrchestration | undefined) | undefined,
  botId: string,
  heldKey: string | null
): { text: string; key: string } | null {
  if (!currentBotOrchestration) {
    return null
  }
  const orchestration = currentBotOrchestration(botId)
  const key = botOrchestrationFingerprint(orchestration)
  return key === heldKey ? null : { text: botOrchestrationUpdateText(orchestration), key }
}

export function buildBotTurnLaunchPlan(args: {
  entry: BotTurnGiven
  rules: string | null
  unanswered: BotTurnNote | null
  currentBotOrchestration?: (botId: string) => BotOrchestration | undefined
  applyUpdate: (fields: Partial<Omit<BotTurnGiven, 'botId' | 'folder'>>) => void
}): TurnPlan | null {
  const { entry, rules, unanswered, currentBotOrchestration, applyUpdate } = args
  const skillsNow = linkedSkillsUpdate(entry)
  const orchNow = botTurnOrchestrationUpdate(
    currentBotOrchestration,
    entry.botId,
    entry.orchestrationKey
  )
  const text = [rules, skillsNow?.text, orchNow?.text, unanswered?.text].filter(Boolean)
  if (text.length === 0) {
    return null
  }
  const taken = withNoteGiven(unanswered, () => {
    if (skillsNow || orchNow) {
      applyUpdate({
        ...(skillsNow ? { skills: skillsNow.skills } : {}),
        ...(orchNow ? { orchestrationKey: orchNow.key } : {})
      })
    }
  })
  return { text: text.join('\n\n'), given: taken }
}

export function buildBotTurnContextPlan(args: {
  entry: BotTurnGiven
  files: BotHomeFiles
  soul: string
  memory: string
  memoryRecord: number
  topics: BotMemoryTopics
  recent: BotRecentChatsSection | null
  work: string | null
  unanswered: BotTurnNote | null
  rules: string | null
  currentBotOrchestration?: (botId: string) => BotOrchestration | undefined
  applyUpdate: (fields: Partial<Omit<BotTurnGiven, 'botId' | 'folder'>>) => void
}): TurnPlan | null {
  const {
    entry,
    files,
    soul,
    memory,
    memoryRecord,
    topics,
    recent,
    work,
    unanswered,
    rules,
    currentBotOrchestration,
    applyUpdate
  } = args
  const skillsNow = linkedSkillsUpdate(entry)
  const orchNow = botTurnOrchestrationUpdate(
    currentBotOrchestration,
    entry.botId,
    entry.orchestrationKey
  )
  const memoryNow =
    memory !== entry.memory ? botMemoryUpdateText(entry.memoryText, files.memory) : null
  const topicsNow = entry.topics ? botMemoryTopicsUpdateText(entry.topics, topics) : null
  const others = recent && recent.key !== entry.recentChats ? recent.text : null
  const soulNow = soul !== entry.soul ? botSoulUpdateText(files.soul) : null
  const hadSoul = entry.soul ?? entry.lastHad.soul
  const hadMemory = entry.memory ?? entry.lastHad.memory
  const changed: BotContextChange[] = [
    ...(soul !== hadSoul ? ['soul' as const] : []),
    ...((memoryNow && memory !== hadMemory) || topicsNow ? ['memory' as const] : [])
  ]
  const workNotes = [work, unanswered?.text].filter(Boolean)
  const updates = [soulNow, memoryNow, topicsNow, skillsNow?.text, orchNow?.text, others].filter(
    Boolean
  )
  if (updates.length === 0 && !rules && workNotes.length === 0) {
    return null
  }
  return {
    text: [...(rules ? [rules] : []), ...updates, ...workNotes].join('\n\n'),
    ...(changed.length > 0 ? { note: botContextNoteBody({ botId: entry.botId, changed }) } : {}),
    given: withNoteGiven(unanswered, () =>
      applyUpdate({
        soul,
        memory,
        memoryText: botMemoryKnown(entry.memoryText, files.memory),
        memoryRecord,
        topics,
        ...(recent ? { recentChats: recent.key } : {}),
        ...(skillsNow ? { skills: skillsNow.skills } : {}),
        ...(orchNow ? { orchestrationKey: orchNow.key } : {})
      })
    )
  }
}
