/**
 * A12: optional thinking for sub-agents.
 *
 * Regular sub-agents always ran with thinking off to keep their cost down.
 * An agent file (`thinking: true`, or a token budget) or a single Agent call
 * (`thinking: true`) can now turn it on. The call wins over the file, and the
 * default stays off. With `true`, the thinking budget follows the agent's
 * effort; models with adaptive thinking pick their own depth (the request
 * builder decides that from the model).
 */
import type { EffortValue } from '../../utils/effort.js'
import type { ThinkingConfig } from '../../utils/thinking.js'

/** true/false, or a thinking budget in tokens. */
export type AgentThinkingSetting = boolean | number

/** Budgets used for `thinking: true`, by effort level. */
export const THINKING_BUDGET_BY_EFFORT: Record<string, number> = {
  low: 4_000,
  medium: 10_000,
  high: 20_000,
  max: 32_000,
}
export const DEFAULT_AGENT_THINKING_BUDGET = THINKING_BUDGET_BY_EFFORT.medium!

/**
 * Reads the frontmatter / JSON value. Accepts true/false (also as text:
 * on/off, yes/no) or a whole number of tokens (at least 1024). Returns
 * undefined for anything else.
 */
export function parseAgentThinking(
  raw: unknown,
): AgentThinkingSetting | undefined {
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1024 ? raw : undefined
  }
  if (typeof raw !== 'string') return undefined
  const v = raw.trim().toLowerCase()
  if (['true', 'on', 'yes'].includes(v)) return true
  if (['false', 'off', 'no'].includes(v)) return false
  if (/^\d+$/.test(v)) return parseAgentThinking(Number(v))
  return undefined
}

/** The thinking setting a sub-agent runs with. */
export function resolveAgentThinkingConfig({
  callThinking,
  definitionThinking,
  effort,
}: {
  callThinking?: boolean
  definitionThinking?: AgentThinkingSetting
  effort?: EffortValue
}): ThinkingConfig {
  // A call's `true` keeps a budget the file set; its `false` turns it off.
  const setting =
    callThinking === undefined
      ? definitionThinking
      : callThinking && typeof definitionThinking === 'number'
        ? definitionThinking
        : callThinking
  if (setting === undefined || setting === false) return { type: 'disabled' }
  if (typeof setting === 'number') {
    return { type: 'enabled', budgetTokens: setting }
  }
  const budget =
    typeof effort === 'string'
      ? (THINKING_BUDGET_BY_EFFORT[effort] ?? DEFAULT_AGENT_THINKING_BUDGET)
      : DEFAULT_AGENT_THINKING_BUDGET
  return { type: 'enabled', budgetTokens: budget }
}
