/**
 * A9: opt-in OpenTelemetry traces for agents and tools.
 *
 * Off by default. When on (and telemetry export is set up with
 * MAXIMO_SYNTAX_ENABLE_TELEMETRY=1 and OTEL_TRACES_EXPORTER), each sub-agent
 * run gets an `invoke_agent <name>` span with the OpenTelemetry GenAI
 * attributes (agent name and id, model, tokens) plus its cost, tool calls and
 * how it ended; model requests and tool calls made by the agent nest under it.
 *
 * Setting: `agentTracing` (default false).
 * Environment: MAXIMO_SYNTAX_AGENT_TRACING=1 turns it on, =0 turns it off.
 */
import { isEnvDefinedFalsy, isEnvTruthy } from '../envUtils.js'
import { getInitialSettings } from '../settings/settings.js'

export function isAgentTracingSettingOn(
  settings: { agentTracing?: unknown } = readSettings(),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env.MAXIMO_SYNTAX_AGENT_TRACING
  if (isEnvTruthy(raw)) return true
  if (isEnvDefinedFalsy(raw)) return false
  return settings.agentTracing === true
}

function readSettings(): { agentTracing?: unknown } {
  try {
    return getInitialSettings() as { agentTracing?: unknown }
  } catch {
    return {}
  }
}

let cached: boolean | undefined

/** Cached for the process: telemetry is set up once at startup. */
export function isAgentTracingEnabled(): boolean {
  cached ??= isAgentTracingSettingOn()
  return cached
}

export function resetAgentTracingForTests(): void {
  cached = undefined
}
