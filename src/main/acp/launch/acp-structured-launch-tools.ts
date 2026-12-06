import { overlayLaunchEnvironment } from '../../../shared/shell/launch/environment-overlay'
import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AntigravityChatAuthConfig } from '../../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import type { AntigravityInstanceConfig } from '../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { acpLaunchServers } from '../../bots/bot-tools-acp'
import { botToolsOffInstruction } from '../../bots/bot-launch-tools'
import { deliverHostMcpServersBesideConfig } from '../../mcp-servers/session-host-mcp-delivery'
import { withSessionMcpToolsEnv } from '../../mcp-servers/session-mcp-tools'
import type { SavedProviderTurnReads } from '../../native-chat/agent-session-journal/journal-provider-turn-saved'
import {
  LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV,
  NATIVE_CHAT_SCRATCH_DIR_ENV,
  withNativeChatVisualsEnv,
  type NativeChatVisualsLaunch
} from '../../native-chat/conversation-files/native-chat-visuals-delivery'
import {
  linkedSkillsSection,
  type NativeChatSkillRoot
} from '../../native-chat/native-chat-skill-roots'
import type { McpServer } from '../generated/acp-protocol.generated'
import { acpSpecRelays } from '../process/acp-relay-work-markers'
import { resolveAcpLaunchResume } from '../session/start/acp-session-reopen-failure'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import type { AcpKeptLaunch, AcpLaunchSpec } from './acp-launch-contract'
import type { AcpSkillRootsLaunch } from './acp-skill-roots'
import { childEnvironmentView } from './acp-structured-launch-skill-roots'
import {
  acpInstructionsLaunchFields,
  acpInstructionsWithVisuals,
  type AcpInstructionsLaunchFields
} from './acp-visuals-instructions'

export async function assembleAcpLaunchToolsAndInstructions(input: {
  basis: StructuredAgentLaunchBasis
  spec: AcpLaunchSpec
  sessionId: string
  cwd: string
  afterSkill: { env: Record<string, string>; envToDelete: string[] }
  inherited: NodeJS.ProcessEnv
  launchedVersion: string | null
  probedVersion: string | null
  loaded: readonly NativeChatSkillRoot[]
  linked: Awaited<ReturnType<StructuredAgentLaunchBasis['linkedSkills']>>
  linkedRoot: NativeChatSkillRoot | null
  visuals: NativeChatVisualsLaunch | null
  skillLoaded: NativeChatVisualsLaunch | null
  dataDirectory: string
  deps: Parameters<typeof acpInstructionsWithVisuals>[1]
}) {
  const {
    basis,
    spec,
    sessionId,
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
    dataDirectory,
    deps
  } = input
  const ownServers = basis.readOnly
    ? []
    : ((await spec.ownMcpServers?.({
        cwd,
        env: childEnvironmentView(afterSkill.env, inherited, afterSkill.envToDelete),
        version: launchedVersion
      })) ?? [])
  const also = ownServers.map((one) => one.name)
  const named = {
    env: afterSkill.env,
    cwd,
    also,
    hostOff: !!spec.botToolsOff,
    relays: acpSpecRelays(spec)
  }
  const tools = await deliverHostMcpServersBesideConfig(basis, spec.agent, named)
  const toolsOff = tools.servers.length > 0 ? spec.botToolsOff : undefined
  const unloaded = linkedRoot && loaded.includes(linkedRoot) ? [] : linked.projects
  const own = await basis.instructions(linkedSkillsSection(linked.projects, unloaded))
  const delivered = await acpInstructionsWithVisuals(
    spec,
    deps,
    {
      sessionId,
      text: toolsOff ? [own, botToolsOffInstruction(toolsOff)].filter(Boolean).join('\n\n') : own,
      env: childEnvironmentView(afterSkill.env, inherited, afterSkill.envToDelete),
      cwd,
      version: probedVersion ?? undefined
    },
    visuals && !skillLoaded ? visuals : null
  )
  const instructions = delivered.launch
  const visualsLoaded = skillLoaded ?? (delivered.visuals ? visuals : null)
  const launched = overlayLaunchEnvironment(afterSkill, process.platform, instructions?.env)
  const ownRead = !spec.ownMcpServers || (launchedVersion ?? null) !== null
  const { mcpServers, toolsKey } = await acpLaunchServers(tools, ownServers, toolsOff, ownRead, {
    agent: spec.agent,
    dataDirectory
  })
  return {
    tools,
    instructions,
    visualsLoaded,
    launched,
    mcpServers,
    toolsKey,
    instructionLaunchFields: acpInstructionsLaunchFields(instructions)
  }
}

export async function finalizeAcpStructuredLaunchResult(input: {
  spec: AcpLaunchSpec
  effectiveSpec: AcpLaunchSpec
  antigravityChatAuth?: AntigravityChatAuthConfig
  antigravityInstanceConfig?: AntigravityInstanceConfig
  command: string
  prefixArgs: string[]
  userArgs: string[]
  skill: AcpSkillRootsLaunch | null
  instructions: Awaited<ReturnType<typeof acpInstructionsWithVisuals>>['launch']
  instructionLaunchFields: AcpInstructionsLaunchFields
  mcpServers: McpServer[]
  toolsKey?: string
  appBound: boolean
  fullAccess: boolean
  launchedVersion?: string | null
  accountHome?: AgentSessionAccountHome
  movedHome?: AgentSessionAccountHome | null
  kept?: AcpKeptLaunch
  head: unknown
  savedOptionsModel?: string
  sessionId: string
  providerHandleChain: Parameters<typeof resolveAcpLaunchResume>[0]['providerHandleChain']
  savedSession: SavedProviderTurnReads
  launched: { env: Record<string, string>; envToDelete: string[] }
  tools: Awaited<ReturnType<typeof deliverHostMcpServersBesideConfig>>
  visualsLoaded: NativeChatVisualsLaunch | null
}) {
  const model = input.spec.launchesWithModel && !input.head ? input.savedOptionsModel : undefined
  const args = [
    ...input.spec.args({
      fullAccess: input.fullAccess,
      pluginDirs: input.skill?.pluginDirs ?? [],
      model
    }),
    ...input.userArgs,
    ...(input.skill?.args ?? []),
    ...(input.instructions?.args ?? [])
  ]
  const launch = {
    spec: input.effectiveSpec,
    ...(input.antigravityChatAuth ? { antigravityChatAuth: input.antigravityChatAuth } : {}),
    ...(input.antigravityInstanceConfig
      ? { antigravityInstanceConfig: input.antigravityInstanceConfig }
      : {}),
    command: input.command,
    prefixArgs: input.prefixArgs,
    args: [...input.prefixArgs, ...args],
    fullAccess: input.fullAccess,
    ...input.instructionLaunchFields,
    ...(input.mcpServers.length > 0 ? { mcpServers: input.mcpServers } : {}),
    ...(input.toolsKey ? { toolsKey: input.toolsKey } : {}),
    ...(input.appBound ? { appBoundGrants: true as const } : {}),
    ...(model ? { launchModel: model } : {}),
    ...(input.launchedVersion ? { version: input.launchedVersion } : {}),
    accountHome: input.accountHome,
    ...(input.movedHome ? { launchedAccountHome: input.movedHome } : {}),
    ...(input.kept ? { kept: input.kept } : {}),
    resume: await resolveAcpLaunchResume({
      agent: input.spec.agent,
      sessionId: input.sessionId,
      dialect: input.spec.dialect,
      providerHandleChain: input.providerHandleChain,
      savedSession: input.savedSession
    })
  }
  return {
    launch,
    env: withNativeChatVisualsEnv(
      withSessionMcpToolsEnv(input.launched.env, input.tools),
      input.visualsLoaded
    ),
    inheritedEnvToDelete: [
      ...input.launched.envToDelete,
      ...(input.visualsLoaded ? [] : [NATIVE_CHAT_SCRATCH_DIR_ENV]),
      LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV
    ]
  }
}
