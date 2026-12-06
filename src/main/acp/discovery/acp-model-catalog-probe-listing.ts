import { join } from 'node:path'
import type { AntigravityChatAuthConfig } from '../../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import { usesModelSpecificAcpEfforts } from '../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import {
  assertStructuredAgentResolutionCurrent,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { AgentModelCatalogProgress } from '../../native-chat/agent-model-catalog/agent-model-catalog-discovery'
import {
  runAgentModelCatalogListing,
  runAgentModelCatalogSession
} from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import type { ProviderAcquisitionConnection } from '../../provider-process/provider-acquisition-starts'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { observeAcpForkSupport } from '../capabilities/acp-fork-support'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import { acpRunFolder } from '../launch/acp-private-temp'
import {
  createAcpAgentConnection,
  type AcpAgentConnectionOptions
} from '../process/acp-agent-connection'
import { AcpAgentExitedError } from '../transport/acp-errors'
import type { AcpModelListing } from './acp-model-discovery-policy'
import type { enterAcpListingGate } from './acp-listing-launch-gate'

type AcpListingGate = Awaited<ReturnType<typeof enterAcpListingGate>>
import { cleanupAcpListingSession } from './acp-listing-session-discard'
import {
  readSessionModels,
  type AcpModelCatalogConnection,
  type AcpModelCatalogSessionConnection
} from './acp-listing-session-models'

type AcpListingConnect<C> = (
  launch: ProviderProcessLaunch,
  options: AcpAgentConnectionOptions
) => C & ProviderAcquisitionConnection

export async function runAcpListingCommandOrSession(input: {
  spec: AcpLaunchSpec
  listing: AcpModelListing
  launch: {
    command: string
    prefixArgs: string[]
    workspace: string
    cwd: string
    env: Record<string, string>
    envToDelete: string[]
    sessionLaunch: ProviderProcessLaunch
  }
  accountHome: AgentSessionAccountHome
  antigravityChatAuth?: AntigravityChatAuthConfig
  operation?: StructuredAgentResolutionOperation
  gate: AcpListingGate
  connectionOptions: AcpAgentConnectionOptions
  selectedModels?: readonly string[]
  publish?: AgentModelCatalogProgress
  dataDirectory: string
  deps: {
    connect?: AcpListingConnect<AcpModelCatalogConnection>
    connectSession?: AcpListingConnect<AcpModelCatalogSessionConnection>
    runListing?: typeof runAgentModelCatalogListing
    discardExitWaitMs?: number
  }
}): Promise<{ models: AgentSessionModelOption[]; attemptedModels?: string[] }> {
  const { spec, listing, launch, accountHome, antigravityChatAuth, operation, gate, deps } = input
  const run = { label: spec.agent, signal: gate.signal, timeoutMs: null }
  const launchedModel =
    spec.launchesWithModel && usesModelSpecificAcpEfforts(spec.agent)
      ? input.selectedModels?.[0]
      : undefined
  if (listing.kind === 'command') {
    const stdout = await (deps.runListing ?? runAgentModelCatalogListing)(
      {
        command: launch.command,
        args: [...launch.prefixArgs, ...listing.args],
        cwd: launch.workspace || launch.cwd,
        env: launch.env,
        envToDelete: launch.envToDelete
      },
      { site: `${spec.agent}-model-catalog-probe`, signal: gate.signal, timeoutMs: null }
    )
    return { models: listing.parse(stdout) }
  }
  if (listing.kind === 'session') {
    const folderArgs = listing.argsInSessionFolder
    const inPrivateFolder = listing.inPrivateFolder || !launch.workspace
    const listInSession = async (model: string | undefined) => {
      const folder =
        folderArgs || inPrivateFolder
          ? await (listing.createSessionFolder?.(input.dataDirectory) ??
              acpRunFolder(join(input.dataDirectory, 'acp-listing-sessions', spec.agent)))
          : null
      const sessionCwd = inPrivateFolder && folder ? folder.path : launch.workspace
      const started: string[] = []
      let listingProcess: ProviderAcquisitionConnection | undefined
      try {
        assertStructuredAgentResolutionCurrent(operation)
        const base = spec.args({ fullAccess: false, pluginDirs: [], model })
        const args = [
          ...launch.prefixArgs,
          ...(folderArgs && folder ? await folderArgs(folder.path, base, launch.env) : base)
        ]
        assertStructuredAgentResolutionCurrent(operation)
        return await runAgentModelCatalogSession<
          AcpModelCatalogSessionConnection,
          Awaited<ReturnType<typeof readSessionModels>>
        >(
          () =>
            (listingProcess = gate.retain(
              (deps.connectSession ?? createAcpAgentConnection)(
                { ...launch.sessionLaunch, args },
                input.connectionOptions
              )
            )),
          (connection, ready) =>
            readSessionModels(
              spec,
              listing,
              connection,
              sessionCwd,
              operation,
              input.selectedModels,
              model,
              spec.dialect.effortChangesModel ? ready : undefined,
              (result) =>
                input.publish?.(
                  {
                    ...result,
                    models: [...result.models],
                    attemptedModels: [...result.attemptedModels],
                    origin: 'probe',
                    complete: false
                  },
                  true
                ),
              input.publish?.defer && input.publish.demanded
                ? {
                    defer: (read, known) =>
                      input.publish?.defer?.(
                        () => ({ ...read(), origin: 'probe', complete: false }),
                        known
                      ),
                    demanded: input.publish.demanded
                  }
                : undefined,
              gate.onSession(started),
              { env: launch.env, antigravityChatAuth }
            ),
          run
        )
      } finally {
        await cleanupAcpListingSession({
          agent: spec.agent,
          listing,
          accountHome,
          sessionCwd,
          launch: { ...launch.sessionLaunch, prefixArgs: launch.prefixArgs },
          runListing: deps.runListing,
          sessionIds: started,
          listingProcess,
          folder,
          hasExited: gate.hasExited,
          exitWaitMs: deps.discardExitWaitMs,
          shouldRunDeferred: () => !gate.signal?.aborted
        })
      }
    }
    try {
      return await listInSession(launchedModel)
    } catch (error) {
      if (launchedModel === undefined || !(error instanceof AcpAgentExitedError)) {
        throw error
      }
      assertStructuredAgentResolutionCurrent(operation)
      return { ...(await listInSession(undefined)), attemptedModels: [launchedModel] }
    }
  }
  const models = await runAgentModelCatalogSession(
    () =>
      gate.retain(
        (deps.connect ?? createAcpAgentConnection)(launch.sessionLaunch, input.connectionOptions)
      ),
    async (connection) => {
      const initialized = await connection.initialize()
      assertStructuredAgentResolutionCurrent(operation)
      observeAcpForkSupport(spec.agent, initialized)
      gate.sessionStarted()
      return listing.read(initialized, connection)
    },
    run
  )
  return { models }
}
