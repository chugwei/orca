import {
  antigravityChatAuthEnvironment,
  launchAntigravityChatAuth
} from '../../antigravity/antigravity-chat-auth-environment'
import { resolveAcpVersionedSpec } from './acp-launch-version'
import type { McpServer } from '../generated/acp-protocol.generated'
import { acpSpecRelays } from '../process/acp-relay-work-markers'
import {
  overlayEnvironmentVariables,
  overlayLaunchEnvironment
} from '../../../shared/shell/launch/environment-overlay'

import {
  assertStructuredAgentResolutionCurrent,
  resolveAgainAfterRefreshOnMissingProgram,
  type StructuredAgentCommand
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
// Launch from durable record values for the working directory, pinned account and resume session.

import type { AntigravityChatAuthConfig } from '../../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import {
  resolveAntigravityInstanceChatAuth,
  type AntigravityInstanceConfig
} from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { resolveAntigravityInstanceByHome } from '../../antigravity/antigravity-instance-home'
import { agentSessionProviderHandleChainHead } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { resolveCliCommand } from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import type { AgentCliVersionReader } from '../../agent-launch/preflight/agent-cli-version-probe'
import type { StructuredAgentLaunchPartResolver } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import type { AcpKeptLaunch, AcpLaunchSpec, AcpPreparedAccount } from './acp-launch-contract'
import { acpLaunchSpecForAccount, resolveAcpLaunchCommand } from './acp-launch-command'
import { keptRunningProviderRelayPid } from '../../provider-relay/app-provider-relays'
import { homeBeforeFirstTurn } from './acp-launch-home-before-first-turn'
import type { SavedProviderTurnReads } from '../../native-chat/agent-session-journal/journal-provider-turn-saved'
import { loadAcpSkillRoots, type AcpLaunchVisualsDeps } from './acp-structured-launch-skill-roots'
import {
  assembleAcpLaunchToolsAndInstructions,
  finalizeAcpStructuredLaunchResult
} from './acp-structured-launch-tools'
import { noteManagedServerUse } from '../../node-runtime/managed-runtime-release'
import { visualsByInstructions, type AcpInstructionsLaunchFields } from './acp-visuals-instructions'
import { withAcpToolFreeFolder } from '../session/acp-tool-free-run'
import { withoutCallerIdentity } from '../../runtime/agent-session/environment/structured-session-child-env'

/** The environment a launch's process gets; see `AcpLaunchSpec.sharedToolProcess`. */
export function acpProcessEnvironment(
  launch: Pick<AcpStructuredLaunch, 'spec' | 'env' | 'envToDelete'>
): { env: Record<string, string>; envToDelete: string[] } {
  return launch.spec.sharedToolProcess
    ? withoutCallerIdentity(launch.env, launch.envToDelete)
    : { env: launch.env, envToDelete: launch.envToDelete }
}

export type AcpStructuredLaunch = StructuredAgentCommand &
  AcpInstructionsLaunchFields & {
    spec: AcpLaunchSpec
    antigravityChatAuth?: AntigravityChatAuthConfig
    antigravityInstanceConfig?: AntigravityInstanceConfig
    args: string[]
    cwd: string
    /** Sealed for spawns; recovery reads use the unsealed agent environment. */
    env: Record<string, string>
    envToDelete: string[]
    fullAccess: boolean
    /** A tool-free run (`StructuredAgentLaunchBasis.toolFree`) and the empty folder it starts in. */
    toolFree?: { cwd: string }
    /** The bot's own tools and `spec.ownMcpServers`, opened with each session; absent: none. */
    mcpServers?: McpServer[]
    /** Carries grants that end with this app (a bot's tool-relay token), so it can't outlive it. */
    appBoundGrants?: true
    /** `mcpServerSetKey` of the servers Orca delivered, not the agent's own (its config's). */
    toolsKey?: string
    /** The saved model the launch line carries. */
    launchModel?: string
    /** See `AcpLaunchInvocation.kept`; `only` also when the login couldn't be prepared for it. */
    kept?: AcpKeptLaunch
    /** Set by the account's preparation (`prepareAcpLaunch`). */
    preparedAccount?: AcpPreparedAccount
    /** The launched program's version, when its check or managed release names it. */
    version?: string
    /** The home this launch runs on (moved home before first turn, else the record's home). */
    accountHome?: AgentSessionAccountHome
    /** The home this launch moved the chat to, which the chat keeps from now on. */
    launchedAccountHome?: AgentSessionAccountHome
    resume: {
      sessionId: string
      key: string
      cursor?: string
      /** True when the chat journal durably recorded this provider session as poisoned. */
      poisoned?: boolean
      /** A chat-created session with no exchanged turn may never have been saved. */
      mayBeUnsaved: () => Promise<boolean>
      /** The writer decides which lost conversations still need warning rows. */
      lossKeys: readonly { key: string; reason: string }[]
    } | null
  }

export type AcpStructuredLaunchPartDeps = {
  savedSession: SavedProviderTurnReads
  resolveCommand?: typeof resolveCliCommand
  resolveLaunchArgs?: () => Promise<string[]> | string[]
  homePath?: string
  inheritedEnv?: NodeJS.ProcessEnv
  probeVersion?: AgentCliVersionReader
  dataDirectory: string
} & Pick<AcpLaunchVisualsDeps, 'logger'>

export type {
  AcpLaunchInvocation,
  AcpLaunchInvocationDeps,
  AcpLaunchSettings
} from './acp-launch-invocation'
import {
  resolveAcpLaunchUserOverrides,
  type AcpLaunchInvocation,
  type AcpLaunchInvocationDeps
} from './acp-launch-invocation'

/** Resolve chats and probes consistently; optionally refresh once after a missing-program lookup. */
export function resolveAcpLaunchInvocation(
  spec: AcpLaunchSpec,
  accountHome: AgentSessionAccountHome,
  deps: AcpLaunchInvocationDeps
): Promise<AcpLaunchInvocation> {
  return resolveAgainAfterRefreshOnMissingProgram(
    () => readAcpLaunchInvocation(spec, accountHome, deps),
    deps.refreshEnvironmentAfterMiss,
    { env: ({ env }) => env, cwd: deps.resolveWorkingDirectory },
    deps.operation
  )
}

async function readAcpLaunchInvocation(
  agentSpec: AcpLaunchSpec,
  accountHome: AgentSessionAccountHome,
  deps: AcpLaunchInvocationDeps
): Promise<AcpLaunchInvocation> {
  const baseSpec = acpLaunchSpecForAccount(agentSpec, accountHome)
  assertStructuredAgentResolutionCurrent(deps.operation)
  const base = await deps.resolveEnvironment()
  assertStructuredAgentResolutionCurrent(deps.operation)
  const env: Record<string, string> = baseSpec.account.environment(
    accountHome,
    overlayEnvironmentVariables(base, deps.resolveLaunchEnv?.(baseSpec.agent), process.platform)
  )
  const commandSettings = deps.resolveCommandSettings?.()
  const antigravityInstanceConfig =
    resolveAntigravityInstanceByHome(commandSettings?.antigravityInstances, accountHome) ??
    undefined
  const auth = launchAntigravityChatAuth(
    baseSpec,
    antigravityInstanceConfig
      ? resolveAntigravityInstanceChatAuth(antigravityInstanceConfig)
      : commandSettings?.antigravityChatAuth
  )
  const spec = baseSpec.dialectForAuth
    ? { ...baseSpec, dialect: baseSpec.dialectForAuth(auth) }
    : baseSpec
  const scrubbed = spec.scrubEnvironment?.(env, deps.inheritedEnv ?? process.env, auth) ?? []
  const authEnv = auth
    ? await antigravityChatAuthEnvironment(auth, env, antigravityInstanceConfig?.apiKeyRef)
    : undefined
  if (auth) {
    assertStructuredAgentResolutionCurrent(deps.operation)
  }
  const resolved = overlayLaunchEnvironment(
    { env, envToDelete: scrubbed },
    process.platform,
    authEnv,
    spec.env
  )
  const kept =
    deps.chat !== undefined &&
    acpSpecRelays(spec) &&
    keptRunningProviderRelayPid(deps.chat) !== null
  let invocation: StructuredAgentCommand & { version?: string; kept?: AcpKeptLaunch }
  try {
    invocation = {
      ...resolveAcpLaunchCommand(spec, resolved.env, { ...deps, commandSettings }),
      ...(kept ? { kept: 'running' } : {})
    }
  } catch (error) {
    if (!kept) {
      throw error
    }
    invocation = { command: spec.command, prefixArgs: [], kept: 'only' }
  }
  return {
    ...invocation,
    ...resolved,
    spec,
    ...(auth ? { antigravityChatAuth: auth } : {}),
    ...(antigravityInstanceConfig ? { antigravityInstanceConfig } : {})
  }
}

export function acpStructuredLaunchPart(
  agentSpec: AcpLaunchSpec,
  deps: AcpStructuredLaunchPartDeps
): StructuredAgentLaunchPartResolver<AcpStructuredLaunch> {
  return withAcpToolFreeFolder(deps, async (basis, identity) => {
    const { record } = basis
    const movedHome = await homeBeforeFirstTurn(agentSpec, record, basis, deps.dataDirectory)
    const accountHome = movedHome ?? record.accountHome
    const invocation = await resolveAcpLaunchInvocation(agentSpec, accountHome, {
      chat: identity.sessionId,
      resolveEnvironment: basis.baseEnvironment,
      resolveLaunchEnv: () => basis.launchEnv(),
      resolveCommandSettings: basis.commandSettings,
      refreshEnvironmentAfterMiss: basis.refreshAfterMissingProgram,
      resolveWorkingDirectory: basis.launchDirectory,
      ...(deps.resolveCommand ? { resolveCommand: deps.resolveCommand } : {}),
      ...(deps.homePath ? { homePath: deps.homePath } : {}),
      ...(deps.inheritedEnv ? { inheritedEnv: deps.inheritedEnv } : {}),
      dataDirectory: deps.dataDirectory
    })
    const {
      env,
      envToDelete,
      command,
      prefixArgs,
      spec,
      antigravityChatAuth,
      antigravityInstanceConfig,
      version
    } = invocation
    noteManagedServerUse(spec.agent, spec.managedRuntime, version)
    const cwd = await basis.launchDirectory()
    const visuals = spec.skillRoots || visualsByInstructions(spec) ? await basis.visuals() : null
    const linked = await basis.linkedSkills()
    // Only a folder with skills: these agents read it once, so a later link reaches them as a list.
    const linkedRoot = linked.projects.length > 0 ? linked.root : null
    const roots = [...(visuals ? [visuals.skill] : []), ...(linkedRoot ? [linkedRoot] : [])]
    // PATH may have changed since chat creation; a kept-only reattach never runs the program.
    const versioned = await resolveAcpVersionedSpec(
      invocation,
      basis,
      { cwd, chat: identity.sessionId, wantVersion: roots.length > 0 },
      deps.probeVersion
    )
    const { probedVersion, launchedVersion, spec: effectiveSpec } = versioned
    const { userArgs, kept, fullAccess } = await resolveAcpLaunchUserOverrides(
      invocation,
      basis,
      deps.resolveLaunchArgs,
      cwd
    )
    const inherited = deps.inheritedEnv ?? process.env
    const skill = await loadAcpSkillRoots(spec, deps, {
      sessionId: identity.sessionId,
      roots,
      visualsRoot: visuals?.skill ?? null,
      version: probedVersion,
      env,
      envToDelete,
      inherited
    })
    const loaded = skill?.loaded ?? []
    const skillLoaded = visuals && loaded.includes(visuals.skill) ? visuals : null
    const afterSkill = overlayLaunchEnvironment({ env, envToDelete }, process.platform, skill?.env)
    // The agent's own servers leave matching host servers running; read-only sessions get none.
    const {
      tools,
      instructions,
      visualsLoaded,
      launched,
      mcpServers,
      toolsKey,
      instructionLaunchFields
    } = await assembleAcpLaunchToolsAndInstructions({
      basis,
      spec,
      sessionId: identity.sessionId,
      cwd,
      afterSkill,
      inherited,
      launchedVersion,
      probedVersion,
      loaded,
      linked,
      linkedRoot,
      visuals,
      skillLoaded,
      dataDirectory: deps.dataDirectory,
      deps
    })
    const head = agentSessionProviderHandleChainHead(record.providerHandleChain)
    return finalizeAcpStructuredLaunchResult({
      spec,
      effectiveSpec,
      antigravityChatAuth,
      antigravityInstanceConfig,
      command,
      prefixArgs,
      userArgs,
      skill,
      instructions,
      instructionLaunchFields,
      mcpServers,
      toolsKey,
      appBound: Boolean(tools.appBound),
      fullAccess,
      launchedVersion,
      accountHome,
      movedHome,
      kept,
      head,
      savedOptionsModel: record.options?.model,
      sessionId: identity.sessionId,
      providerHandleChain: record.providerHandleChain,
      savedSession: deps.savedSession,
      launched,
      tools,
      visualsLoaded
    })
  })
}
