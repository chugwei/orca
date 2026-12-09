import type {
  AntigravityAccountStore,
  AntigravityAccountVault,
  StoredAntigravityAccount
} from './native-account-store'
import type { AntigravityNativeCredential } from './native-credential-codec'
import type { AntigravityCredentialBackend } from './native-account-selection-commit'
import * as stateHelpers from './native-account-state'
import { mergeUpdatedAntigravityAccountCredential } from './native-credential-freshness'

export async function findStoredAntigravityAccount(
  store: AntigravityAccountStore,
  accountId: string
): Promise<StoredAntigravityAccount | null> {
  const vault = await store.read()
  return vault.accounts.find((account) => account.id === accountId) ?? null
}

export function mergeAntigravityInstanceCredential(
  store: AntigravityAccountStore,
  accountId: string,
  credentialsText: string,
  parseCredential: AntigravityCredentialBackend['parse'],
  now: number
): Promise<boolean> {
  return mergeUpdatedAntigravityAccountCredential({
    store,
    accountId,
    credentialsText,
    parseCredential,
    now
  })
}

export async function removeSavedAntigravityAccount(
  id: string,
  vault: AntigravityAccountVault,
  current: AntigravityNativeCredential | null,
  matches: (account: StoredAntigravityAccount, current: AntigravityNativeCredential) => boolean,
  withVaultWrite: <T>(operation: () => Promise<T>) => Promise<T>,
  store: AntigravityAccountStore
): Promise<{ vault: AntigravityAccountVault; current: AntigravityNativeCredential | null }> {
  const account = vault.accounts.find((entry) => entry.id === id)
  if (!account) {
    throw new Error('Antigravity account was not found.')
  }
  if (current && matches(account, current)) {
    throw new Error('Switch agy to another account before removing the one it is signed in to.')
  }
  const nextVault = await withVaultWrite(() =>
    stateHelpers.removeAntigravityVaultAccount(store, id)
  )
  return { vault: nextVault, current }
}

export function assertSelectedAntigravityAccount(
  vault: AntigravityAccountVault,
  selectedId: string | undefined,
  parseCredential: (credentials: string) => unknown
): void {
  if (selectedId === undefined) {
    return
  }
  const selected = vault.accounts.find((account) => account.id === selectedId)
  if (!selected) {
    throw new Error('Antigravity account was not found.')
  }
  parseCredential(selected.credentials)
}

export async function identifyUnmatchedAntigravityLogin(
  vault: AntigravityAccountVault,
  current: AntigravityNativeCredential | null,
  matches: (account: StoredAntigravityAccount, current: AntigravityNativeCredential) => boolean,
  identify: (
    login: AntigravityNativeCredential,
    accounts: readonly StoredAntigravityAccount[],
    matcher: (account: StoredAntigravityAccount, login: AntigravityNativeCredential) => boolean
  ) => Promise<AntigravityNativeCredential | null>,
  readVault: () => Promise<AntigravityAccountVault>
): Promise<{
  vault: AntigravityAccountVault
  current: AntigravityNativeCredential | null
  identifiedByLookup: boolean
}> {
  if (
    !current ||
    current.identity ||
    !vault.accounts.some((account) => account.subject) ||
    vault.accounts.some((account) => matches(account, current))
  ) {
    return { vault, current, identifiedByLookup: false }
  }
  const identified = await identify(current, vault.accounts, matches)
  // Re-read after network identity lookup so a delayed read never restores an older vault.
  return { vault: await readVault(), current: identified, identifiedByLookup: true }
}

export function createAntigravityMutationSerializer() {
  let mutation: Promise<unknown> = Promise.resolve()
  let pending = 0
  let prompting = 0
  return {
    get pending() {
      return pending
    },
    get prompting() {
      return prompting
    },
    run: <T>(operation: () => Promise<T>, mayPrompt = true): Promise<T> => {
      const prompts = Number(mayPrompt)
      pending += 1
      prompting += prompts
      const next = mutation.then(operation, operation).finally(() => {
        pending -= 1
        prompting -= prompts
      })
      mutation = next.catch(() => undefined)
      return next
    }
  }
}
