import { chmod, lstat, mkdir, readFile, rm } from 'node:fs/promises'
import type { AntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import type { AntigravityInstanceConfig } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { instanceAuthMethodUsesOAuth } from '../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import { writeAntigravityChatSettings } from './antigravity-chat-account'
import {
  antigravityInstanceAppDataPath,
  antigravityInstanceTokenFilePath
} from './antigravity-instance-home'
import { parseAntigravityNativeCredential } from './native-credential-codec'
import type { AntigravityAccountService } from './native-account-service'
import type { StoredAntigravityAccount } from './native-account-store'
import {
  AGY_HOME_SKILL_FOLDERS,
  antigravityUserHome,
  copyAntigravityUserRules,
  linkAntigravityUserSkills
} from './antigravity-chat-user-skills'

function sameGoogleIdentity(
  account: Pick<StoredAntigravityAccount, 'credentials' | 'subject'>,
  diskContents: string
): boolean {
  try {
    const disk = parseAntigravityNativeCredential(diskContents)
    const diskSubject = disk.identity?.subject
    if (account.subject && diskSubject) {
      return diskSubject === account.subject
    }
    const vault = parseAntigravityNativeCredential(account.credentials)
    const vaultSubject = vault.identity?.subject
    if (vaultSubject && diskSubject) {
      return vaultSubject === diskSubject
    }
    if (vault.refreshToken && disk.refreshToken) {
      return vault.refreshToken === disk.refreshToken
    }
    return false
  } catch {
    return false
  }
}

function diskTokenExpiresAfterVault(vaultCredentials: string, diskContents: string): boolean {
  try {
    const vault = parseAntigravityNativeCredential(vaultCredentials)
    const disk = parseAntigravityNativeCredential(diskContents)
    const vaultExpiry = vault.accessTokenExpiresAt ?? 0
    const diskExpiry = disk.accessTokenExpiresAt ?? 0
    return diskExpiry > vaultExpiry
  } catch {
    return false
  }
}

/**
 * Syncs refreshed OAuth credentials from an isolated instance home back into Vault when newer.
 */
export async function syncRefreshedInstanceCredentialsToVault(
  instanceHomePath: string,
  accountId: string | undefined,
  accountService: Pick<AntigravityAccountService, 'updateAccountCredentialsIfNewer'>
): Promise<boolean> {
  const trimmedAccountId = accountId?.trim()
  if (!trimmedAccountId) {
    return false
  }
  const tokenPath = antigravityInstanceTokenFilePath(instanceHomePath)
  const diskContents = await readFile(tokenPath, 'utf8').catch(() => null)
  if (!diskContents) {
    return false
  }
  return accountService.updateAccountCredentialsIfNewer(trimmedAccountId, diskContents)
}

/**
 * Prepares `<instanceHome>/antigravity-acp` with shared skills/rules, settings.json, and atomic
 * OAuth credentials for `instanceConfig.accountId` from Vault without touching `~/.gemini`.
 */
export async function prepareAntigravityInstanceHome(args: {
  instanceHomePath: string
  instanceConfig: AntigravityInstanceConfig | null
  auth: AntigravityChatAuthConfig
  env: Readonly<Record<string, string>>
  accountService: Pick<
    AntigravityAccountService,
    'getStoredAccount' | 'updateAccountCredentialsIfNewer'
  >
  linkSkillsAndRules?: boolean
  assertCurrent?: () => void
}): Promise<{ accountId?: string }> {
  const {
    instanceHomePath,
    instanceConfig,
    auth,
    env,
    accountService,
    linkSkillsAndRules = true,
    assertCurrent
  } = args
  const appDataDir = antigravityInstanceAppDataPath(instanceHomePath)
  const tokenPath = antigravityInstanceTokenFilePath(instanceHomePath)
  await mkdir(appDataDir, { recursive: true, mode: 0o700 })

  const userHome = antigravityUserHome(env)
  if (linkSkillsAndRules) {
    await linkAntigravityUserSkills(
      instanceHomePath,
      userHome,
      process.platform,
      AGY_HOME_SKILL_FOLDERS
    )
    await copyAntigravityUserRules(instanceHomePath, userHome)
  }

  await writeAntigravityChatSettings(instanceHomePath, auth, env, assertCurrent)

  const usesOAuth = instanceAuthMethodUsesOAuth(instanceConfig?.authMethod)
  const accountId = instanceConfig?.accountId?.trim()
  if (!usesOAuth || !accountId) {
    // Non-OAuth or unbound instances must not keep stale token files from prior bindings.
    await rm(tokenPath, { force: true })
    return {}
  }

  const stored = await accountService.getStoredAccount(accountId)
  if (!stored) {
    throw new Error(
      `Bound Antigravity account "${accountId}" was not found in Orca's account vault.`
    )
  }

  // If agy refreshed this account's token on disk more recently than Vault, promote it to Vault first.
  const entry = await lstat(tokenPath).catch(() => null)
  if (entry?.isFile()) {
    const existingDisk = await readFile(tokenPath, 'utf8').catch(() => null)
    if (
      existingDisk &&
      sameGoogleIdentity(stored, existingDisk) &&
      diskTokenExpiresAfterVault(stored.credentials, existingDisk)
    ) {
      await accountService.updateAccountCredentialsIfNewer(accountId, existingDisk)
      await chmod(tokenPath, 0o600).catch(() => undefined)
      return { accountId }
    }
    if (existingDisk === stored.credentials) {
      await chmod(tokenPath, 0o600).catch(() => undefined)
      return { accountId }
    }
  } else if (entry) {
    await rm(tokenPath, { recursive: true, force: true })
  }

  // Atomic rename ensures concurrent agy reads never see a truncated token file.
  await writeFileDurable(durableWriteTempPath(tokenPath), tokenPath, stored.credentials, 0o600)
  return { accountId }
}
