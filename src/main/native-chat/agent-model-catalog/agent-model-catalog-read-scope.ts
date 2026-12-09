import type {
  AgentModelCatalogReadParams,
  AgentModelCatalogServiceDeps
} from './agent-model-catalog-service-contract'
import type { AgentModelCatalogReadRecords } from './agent-model-catalog-running-account'
import { toOptionalAntigravityInstanceId } from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'

export function agentModelCatalogReadRecords(
  deps: Pick<AgentModelCatalogServiceDeps, 'drivesRecord' | 'getConversation' | 'getRecord'>,
  params: AgentModelCatalogReadParams
): AgentModelCatalogReadRecords | null {
  const existing = params.sessionId ? deps.getConversation(params.sessionId) : undefined
  if (existing && (existing.provider !== params.agent || !deps.drivesRecord(existing))) {
    return null
  }
  const instanceMatches =
    params.harnessInstanceId === undefined ||
    !existing ||
    toOptionalAntigravityInstanceId(existing.harnessInstanceId) ===
      toOptionalAntigravityInstanceId(params.harnessInstanceId)
  const record = instanceMatches ? existing : undefined
  if (params.records !== undefined) {
    return params.records
  }
  return {
    record,
    scoped: record,
    savedOnly: !!params.savedOnly || !!(record && !deps.getRecord(record.sessionId)),
    live: false
  }
}

export function agentModelCatalogScopedRecord(
  deps: Pick<AgentModelCatalogServiceDeps, 'drivesRecord'> &
    Partial<Pick<AgentModelCatalogServiceDeps, 'getConversation' | 'getRecord'>>,
  params: AgentModelCatalogReadParams
) {
  if (!deps.getConversation || !deps.getRecord) {
    return undefined
  }
  const fullDeps: Pick<
    AgentModelCatalogServiceDeps,
    'drivesRecord' | 'getConversation' | 'getRecord'
  > = {
    drivesRecord: deps.drivesRecord,
    getConversation: deps.getConversation,
    getRecord: deps.getRecord
  }
  const records = agentModelCatalogReadRecords(fullDeps, params)
  const stored = params.sessionId ? deps.getConversation(params.sessionId) : undefined
  return records?.scoped && stored ? { ...stored, accountHome: records.scoped.accountHome } : stored
}
