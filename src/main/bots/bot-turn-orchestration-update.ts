import type { BotOrchestration } from '../../shared/bot-types'
import { botOrchestrationFingerprint } from '../../shared/bots/bot-orchestration'
import { botOrchestrationUpdateText } from './bot-preamble'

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
