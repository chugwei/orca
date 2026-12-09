import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type {
  AgentModelCatalogLookup,
  AgentModelCatalogProbe,
  AgentModelCatalogProgress
} from '../../native-chat/agent-model-catalog/agent-model-catalog-discovery'
import type { StructuredAgentResolutionOperation } from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import { runAgentModelCatalogListing } from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { signedOutAsUnavailable } from './acp-listing-signed-out'
import * as discoveryPolicy from './acp-model-discovery-policy'

export function bindAcpModelCatalogProbe<
  R extends {
    answerSignIn?: Parameters<typeof signedOutAsUnavailable>[1]
    run: (
      signal?: AbortSignal,
      operation?: StructuredAgentResolutionOperation,
      selectedModels?: readonly string[],
      publish?: AgentModelCatalogProgress
    ) => Promise<Awaited<ReturnType<AgentModelCatalogProbe>>>
  }
>(
  dialect: AcpLaunchSpec['dialect'],
  resolve: (
    accountHome: Parameters<AgentModelCatalogProbe>[0],
    workspace: string,
    lookup?: AgentModelCatalogLookup,
    operation?: StructuredAgentResolutionOperation
  ) => Promise<R>
): AgentModelCatalogProbe {
  const probe: AgentModelCatalogProbe = (home, options) =>
    resolve(home, options?.workspacePath ?? '', 'recover', options?.operation).then((r) =>
      r
        .run(options?.signal, options?.operation, options?.selectedModels, options?.publish)
        .catch(signedOutAsUnavailable(dialect, r.answerSignIn))
    )
  return Object.assign(probe, {
    resolve: async (...args: Parameters<typeof resolve>) => {
      const { answerSignIn, ...resolved } = await resolve(...args)
      const wrap = signedOutAsUnavailable(dialect, answerSignIn)
      return {
        ...resolved,
        run: (
          signal?: AbortSignal,
          operation?: StructuredAgentResolutionOperation,
          selectedModels?: readonly string[],
          publish?: AgentModelCatalogProgress
        ) => resolved.run(signal, operation, selectedModels, publish).catch(wrap)
      }
    }
  })
}

export async function runAcpCommandModelListing(input: {
  spec: AcpLaunchSpec
  command: string
  prefixArgs: readonly string[]
  listingArgs: readonly string[]
  parse: (stdout: string) => AgentSessionModelOption[]
  cwd: string
  env: Record<string, string>
  envToDelete: string[]
  signal?: AbortSignal
  runListing?: typeof runAgentModelCatalogListing
  current: () => void
  configEffortsInput: Parameters<typeof discoveryPolicy.applyLazyCommandConfigModelEfforts>[2]
}): Promise<AgentSessionModelOption[]> {
  const stdout = await (input.runListing ?? runAgentModelCatalogListing)(
    {
      command: input.command,
      args: [...input.prefixArgs, ...input.listingArgs],
      cwd: input.cwd,
      env: input.env,
      envToDelete: input.envToDelete
    },
    { site: `${input.spec.agent}-model-catalog-probe`, signal: input.signal, timeoutMs: null }
  )
  input.current()
  return discoveryPolicy.applyLazyCommandConfigModelEfforts(
    input.parse(stdout),
    input.spec.modelConfigEfforts,
    input.configEffortsInput
  )
}
