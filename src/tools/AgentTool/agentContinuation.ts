/**
 * A7: continuing a sub-agent.
 *
 * Every agent result tells the model it can continue the agent with
 * SendMessage. That tool used to exist only with agent teams on, so the hint
 * led to a tool that wasn't there. Now SendMessage is available for
 * continuing sub-agents even without teams (on by default; it only lists the
 * tool by name until it's needed). With it turned off, results no longer
 * mention it and say to start a new agent instead.
 *
 * Setting: `agentContinuation` (default true).
 * Environment: MAXIMO_SYNTAX_AGENT_CONTINUATION=0 turns it off.
 */
import { isAgentSwarmsEnabled } from '../../utils/agentSwarmsEnabled.js'
import { isEnvDefinedFalsy, isEnvTruthy } from '../../utils/envUtils.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

export function isAgentContinuationSettingOn(
  settings: { agentContinuation?: unknown } = readSettings(),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env.MAXIMO_SYNTAX_AGENT_CONTINUATION
  if (isEnvTruthy(raw)) return true
  if (isEnvDefinedFalsy(raw)) return false
  return settings.agentContinuation !== false
}

function readSettings(): { agentContinuation?: unknown } {
  try {
    return getInitialSettings() as { agentContinuation?: unknown }
  } catch {
    return {}
  }
}

/** True when the model can continue a finished sub-agent with SendMessage. */
export function canContinueAgents(): boolean {
  return isAgentSwarmsEnabled() || isAgentContinuationSettingOn()
}

/** The sentence a result uses to say how to follow up on an agent. */
export function continueInstruction(agentId: string): string {
  return canContinueAgents()
    ? `Continue it with SendMessage to: '${agentId}'`
    : 'To follow up, start a new agent with the full context'
}
