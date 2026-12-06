import type { OrcaRuntimeService } from '../../../../../../orca-runtime'
import {
  isDefaultAntigravityInstanceId,
  parseAntigravityAgentTarget
} from '../../../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { isTuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'
import { prepareFederationAttachmentWorkerStart } from './worker-start-validation'

type WorkerAgentTarget = { repo?: string; worktree?: string }

export async function resolveWorkerConfiguredAgentParams<
  T extends { agent?: string; instance?: string }
>(
  runtime: OrcaRuntimeService,
  params: T,
  resolveTarget: () => Promise<WorkerAgentTarget>
): Promise<T> {
  if (!params.agent) {
    if (params.instance && !isDefaultAntigravityInstanceId(params.instance)) {
      throw new OrchestrationError('invalid_argument', '--instance requires --agent antigravity.')
    }
    return params
  }
  const parsed = parseAntigravityAgentTarget(params.agent, params.instance)
  if (parsed.instanceId && parsed.agent !== 'antigravity') {
    throw new OrchestrationError(
      'invalid_argument',
      '--instance applies only to --agent antigravity.'
    )
  }
  const normalizedParams: T = {
    ...params,
    agent: parsed.agent,
    ...(parsed.instanceId ? { instance: parsed.instanceId } : {})
  }
  if (isTuiAgent(parsed.agent)) {
    if (parsed.instanceId) {
      const configured = runtime.requireStore().getSettings().antigravityInstances?.[
        parsed.instanceId
      ]
      if (!configured) {
        throw new OrchestrationError(
          'agent_unconfigured',
          `Antigravity instance "${parsed.instanceId}" is not configured.`
        )
      }
      if (!configured.enabled) {
        throw new OrchestrationError(
          'agent_unconfigured',
          `Antigravity instance "${configured.displayName}" (${parsed.instanceId}) is disabled.`
        )
      }
    }
    return normalizedParams
  }
  const agent = await runtime.resolveOrchestrationAgentLauncherForTarget(
    parsed.agent,
    await resolveTarget()
  )
  if (!agent) {
    throw new OrchestrationError(
      'agent_unconfigured',
      'A configured single-executable agent alias is required.'
    )
  }
  return { ...normalizedParams, agent }
}

export async function prepareFederationConfiguredWorkerStart(
  args: Parameters<typeof prepareFederationAttachmentWorkerStart>[0]
) {
  const params = await resolveWorkerConfiguredAgentParams(args.runtime, args.params, async () =>
    args.createsWorktree ? { repo: args.params.repo } : { worktree: args.params.worktree }
  )
  return prepareFederationAttachmentWorkerStart({ ...args, params })
}
