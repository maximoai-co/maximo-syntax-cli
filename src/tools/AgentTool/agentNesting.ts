/**
 * A13: nested sub-agents with a depth limit.
 *
 * The main conversation is depth 0 and the agents it starts are depth 1.
 * `maxAgentDepth` is how deep agents may go: 1 (the default, as before)
 * means only the main conversation starts agents; 2 lets those agents start
 * one more level, and so on, up to MAX_AGENT_DEPTH_LIMIT. An agent can limit
 * which types it may start with `Agent(type-a, type-b)` in its tools.
 *
 * Setting: `maxAgentDepth`. Environment: MAXIMO_SYNTAX_MAX_AGENT_DEPTH.
 */
import { getAgentContext } from '../../utils/agentContext.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

export const DEFAULT_MAX_AGENT_DEPTH = 1
export const MAX_AGENT_DEPTH_LIMIT = 5

function clampDepth(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim())
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return undefined
  return Math.min(n, MAX_AGENT_DEPTH_LIMIT)
}

export function getMaxAgentDepth(
  settings: { maxAgentDepth?: unknown } = readSettings(),
  env: NodeJS.ProcessEnv = process.env,
): number {
  const fromEnv = env.MAXIMO_SYNTAX_MAX_AGENT_DEPTH
  if (fromEnv !== undefined && fromEnv !== '') {
    const n = clampDepth(fromEnv)
    if (n !== undefined) return n
  }
  return clampDepth(settings.maxAgentDepth) ?? DEFAULT_MAX_AGENT_DEPTH
}

/** How deep the code running now is: 0 for the main conversation. */
export function getCurrentAgentDepth(): number {
  const ctx = getAgentContext()
  if (!ctx || ctx.agentType !== 'subagent') return 0
  return ctx.depth ?? 1
}

/** Whether an agent at this depth may start agents of its own. */
export function canStartAgentsAtDepth(
  depth: number,
  maxDepth: number = getMaxAgentDepth(),
): boolean {
  return depth < maxDepth
}

function readSettings(): { maxAgentDepth?: unknown } {
  try {
    return getInitialSettings() as { maxAgentDepth?: unknown }
  } catch {
    return {}
  }
}
