import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import {
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  isDefaultAntigravityInstanceId,
  normalizeAntigravityInstanceId,
  type AntigravityInstanceConfig
} from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import {
  isLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'

export const ANTIGRAVITY_INSTANCES_FOLDER = 'antigravity-instances'
export const ANTIGRAVITY_INSTANCE_APP_DATA_DIR = 'antigravity-acp'
export const ANTIGRAVITY_INSTANCE_ENV_VAR = 'GEMINI_HOME'
export const ANTIGRAVITY_INSTANCE_TOKEN_FILE = 'antigravity-oauth-token'
const ANTIGRAVITY_INSTANCE_SSH_CONNECTION_FALLBACK = '127.0.0.1 0 127.0.0.1 0'
const INSTANCE_FOLDER_HASH_PATTERN = /^[0-9a-f]{16}$/

/** Uses a 16-char hash to stay well below Windows MAX_PATH limits inside stateDirectory. */
export function antigravityInstanceFolderName(instanceId: string): string {
  const normalized = normalizeAntigravityInstanceId(instanceId)
  if (normalized === DEFAULT_ANTIGRAVITY_INSTANCE_ID) {
    throw new Error('Default Antigravity instance uses the global host home')
  }
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16)
}

export function antigravityInstanceHomePath(stateDirectory: string, instanceId: string): string {
  return join(
    stateDirectory,
    ANTIGRAVITY_INSTANCES_FOLDER,
    antigravityInstanceFolderName(instanceId)
  )
}

export function antigravityInstanceAppDataPath(instanceHomePath: string): string {
  return join(instanceHomePath, ANTIGRAVITY_INSTANCE_APP_DATA_DIR)
}

export function antigravityInstanceTokenFilePath(instanceHomePath: string): string {
  return join(instanceHomePath, ANTIGRAVITY_INSTANCE_APP_DATA_DIR, ANTIGRAVITY_INSTANCE_TOKEN_FILE)
}

export function antigravityInstanceAccountHome(
  stateDirectory: string,
  instanceId: string
): AgentSessionAccountHome {
  return {
    variable: ANTIGRAVITY_INSTANCE_ENV_VAR,
    path: antigravityInstanceHomePath(stateDirectory, instanceId)
  }
}

export function isAntigravityInstanceAccountHome(home: AgentSessionAccountHome): boolean {
  if (!isLegacyAgentSessionAccountHome(home) || home.variable !== ANTIGRAVITY_INSTANCE_ENV_VAR) {
    return false
  }
  const folder = basename(home.path)
  const parent = basename(dirname(home.path))
  return parent === ANTIGRAVITY_INSTANCES_FOLDER && INSTANCE_FOLDER_HASH_PATTERN.test(folder)
}

export function resolveAntigravityInstanceByHome(
  instances: Readonly<Record<string, AntigravityInstanceConfig>> | undefined,
  home: AgentSessionAccountHome
): AntigravityInstanceConfig | null {
  if (
    !instances ||
    !isAntigravityInstanceAccountHome(home) ||
    !isLegacyAgentSessionAccountHome(home)
  ) {
    return null
  }
  const folder = basename(home.path)
  for (const entry of Object.values(instances)) {
    if (
      !isDefaultAntigravityInstanceId(entry.id) &&
      antigravityInstanceFolderName(entry.id) === folder
    ) {
      return entry
    }
  }
  return null
}

/** Forces agy into file-backed token storage inside `instanceHomePath`, avoiding OS keyring collisions. */
export function antigravityInstanceEnvironment(
  instanceHomePath: string,
  baseEnv: Readonly<Record<string, string>>
): Record<string, string> {
  return {
    ...baseEnv,
    [ANTIGRAVITY_INSTANCE_ENV_VAR]: instanceHomePath,
    AGY_ACP_FORCE_FILE_STORAGE: '1',
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    SSH_CONNECTION: baseEnv.SSH_CONNECTION || ANTIGRAVITY_INSTANCE_SSH_CONNECTION_FALLBACK
  }
}
