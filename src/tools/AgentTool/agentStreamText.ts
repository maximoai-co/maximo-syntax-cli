/**
 * A9: stream a sub-agent's text.
 *
 * By default only a sub-agent's tool calls and results reach the parent's
 * output (the stream-json events with `parent_tool_use_id`, and the progress
 * lines in the terminal). With this option on, the agent's own text messages
 * are forwarded too, and in print mode with `--include-partial-messages`
 * its streaming deltas arrive as `stream_event` lines that carry the Agent
 * call's `parent_tool_use_id`. Off by default because it makes output much
 * busier. Applies to foreground agents started by the main conversation.
 *
 * Setting: `agentStreamText` (default false).
 * Environment: MAXIMO_SYNTAX_STREAM_AGENT_TEXT=1 turns it on, =0 off.
 */
import { isEnvDefinedFalsy, isEnvTruthy } from '../../utils/envUtils.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

/** Progress data type used to carry a sub-agent's stream event. */
export const AGENT_STREAM_EVENT = 'agent_stream_event'

export function isAgentStreamTextOn(
  settings: { agentStreamText?: unknown } = readSettings(),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env.MAXIMO_SYNTAX_STREAM_AGENT_TEXT
  if (isEnvTruthy(raw)) return true
  if (isEnvDefinedFalsy(raw)) return false
  return settings.agentStreamText === true
}

function readSettings(): { agentStreamText?: unknown } {
  try {
    return getInitialSettings() as { agentStreamText?: unknown }
  } catch {
    return {}
  }
}

/** True for a progress payload that carries a sub-agent's stream event. */
export function isAgentStreamEventProgress(data: unknown): data is {
  type: typeof AGENT_STREAM_EVENT
  event: unknown
  agentId?: string
} {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: unknown }).type === AGENT_STREAM_EVENT
  )
}
