import {
  parseAntigravityNativeCredential,
  type AntigravityNativeCredential
} from './native-credential-codec'
import type { AntigravityAccountStore } from './native-account-store'

export async function mergeUpdatedAntigravityAccountCredential(input: {
  store: AntigravityAccountStore
  accountId: string
  credentialsText: string
  parseCredential?: (contents: string) => AntigravityNativeCredential
  now: number
}): Promise<boolean> {
  const parse = input.parseCredential ?? parseAntigravityNativeCredential
  let incoming: AntigravityNativeCredential
  try {
    incoming = parse(input.credentialsText)
  } catch {
    return false
  }
  const vault = await input.store.read()
  const index = vault.accounts.findIndex((account) => account.id === input.accountId)
  if (index === -1) {
    return false
  }
  const existingAccount = vault.accounts[index]
  if (existingAccount.credentials === input.credentialsText) {
    return false
  }
  let existingParsed: AntigravityNativeCredential | null = null
  try {
    existingParsed = parse(existingAccount.credentials)
  } catch {
    existingParsed = null
  }
  const incomingSubject = incoming.identity?.subject ?? null
  const existingSubject = existingParsed?.identity?.subject ?? null
  if (existingAccount.subject && incomingSubject && incomingSubject !== existingAccount.subject) {
    return false
  }
  if (
    !existingAccount.subject &&
    existingSubject &&
    incomingSubject &&
    incomingSubject !== existingSubject
  ) {
    return false
  }
  const existingExpires = existingParsed?.accessTokenExpiresAt ?? 0
  const incomingExpires = incoming.accessTokenExpiresAt ?? 0
  const isNewer =
    incomingExpires > existingExpires ||
    (incomingExpires >= existingExpires && incoming.accessToken !== existingParsed?.accessToken)
  if (!isNewer) {
    return false
  }
  vault.accounts[index] = {
    ...existingAccount,
    credentials: input.credentialsText,
    email: incoming.identity?.email ?? existingAccount.email,
    subject: incomingSubject ?? existingAccount.subject,
    authMethod: incoming.authMethod || existingAccount.authMethod,
    updatedAt: input.now
  }
  await input.store.write(vault)
  return true
}
