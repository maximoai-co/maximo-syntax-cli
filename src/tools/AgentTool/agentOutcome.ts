/**
 * A1: an honest account of how a sub-agent run ended and what it used.
 *
 * - outcome: completed, partial_max_turns (stopped at its turn limit; the work
 *   so far is returned and can be continued), partial_budget (stopped at a
 *   time, token or cost budget from A2), partial_stuck (stopped because its
 *   steps brought nothing new, see stuckCheck.ts), error (failed after
 *   producing some output) or cancelled.
 * - turns: model responses the agent received.
 * - totals summed over every response (each response is counted once, even
 *   though its content blocks arrive as separate messages), and a cost
 *   estimate from the same price table as /cost.
 */
import { continueInstruction } from './agentContinuation.js'
import { calculateUSDCost } from '../../utils/modelCost.js'
import { describeBudgetStop, type BudgetStop } from './agentLimits.js'
import { describeStuck, type StuckStop } from './stuckCheck.js'

export type AgentOutcome = 'completed' | 'partial_max_turns' | 'partial_budget' | 'partial_stuck' | 'error' | 'cancelled'

export type AgentUsageTotals = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  /** Everything above added up: what the run consumed in total. */
  total_tokens: number
}

const maxTurnsReached = new Map<string, number>()

/** Called by runAgent when the query loop stops at the agent's turn limit. */
export function markMaxTurnsReached(agentId: string, maxTurns: number): void {
  maxTurnsReached.set(agentId, maxTurns)
}

/** Read and clear the turn-limit mark for one run. */
export function takeMaxTurnsReached(agentId: string): number | undefined {
  const v = maxTurnsReached.get(agentId)
  maxTurnsReached.delete(agentId)
  return v
}

// Structural: only the fields read here (the full message types live in a
// module this build doesn't ship type declarations for).
type UsageLike = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}
type AssistantLike = {
  type: 'assistant'
  uuid: string
  message: { id?: string; model?: string; usage?: UsageLike }
}
type MessageType = { type: string }

/** One entry per model response (content blocks share the response id). */
function uniqueResponses(messages: MessageType[]): AssistantLike[] {
  const seen = new Set<string>()
  const out: AssistantLike[] = []
  for (const m of messages) {
    if (m.type !== 'assistant') continue
    const a = m as unknown as AssistantLike
    const key = a.message?.id ?? a.uuid
    if (seen.has(key)) continue
    seen.add(key)
    out.push(a)
  }
  return out
}

export function countAgentTurns(messages: MessageType[]): number {
  return uniqueResponses(messages).length
}

export function sumAgentUsage(messages: MessageType[]): AgentUsageTotals {
  const t: AgentUsageTotals = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    total_tokens: 0,
  }
  for (const r of uniqueResponses(messages)) {
    const u = r.message?.usage
    if (!u) continue
    t.input_tokens += u.input_tokens ?? 0
    t.output_tokens += u.output_tokens ?? 0
    t.cache_read_input_tokens += u.cache_read_input_tokens ?? 0
    t.cache_creation_input_tokens += u.cache_creation_input_tokens ?? 0
  }
  t.total_tokens = t.input_tokens + t.output_tokens + t.cache_read_input_tokens + t.cache_creation_input_tokens
  return t
}

/** Estimated cost in USD, priced per response with that response's model. */
export function estimateAgentCostUSD(messages: MessageType[], fallbackModel: string): number {
  let cost = 0
  for (const r of uniqueResponses(messages)) {
    const u = r.message?.usage
    if (!u) continue
    try {
      cost += calculateUSDCost(r.message.model || fallbackModel, u as Parameters<typeof calculateUSDCost>[1])
    } catch {
      // A model with no price entry adds nothing rather than failing the result.
    }
  }
  return Math.round(cost * 1e6) / 1e6
}

/** Total length of the text the agent returned (not the number of blocks). */
export function textLength(content: Array<{ type: string; text?: string }>): number {
  return content.reduce((n, b) => n + (b.type === 'text' ? (b.text?.length ?? 0) : 0), 0)
}

/** Extra lines for the parent model; empty for a plain completed run. */
export function outcomeNote(
  outcome: AgentOutcome | undefined,
  maxTurns: number | undefined,
  agentId: string,
  budgetStop?: BudgetStop,
  stuck?: StuckStop,
): string {
  switch (outcome) {
    case 'partial_budget':
      return `status: partial (stopped at ${budgetStop ? describeBudgetStop(budgetStop) : 'its budget'} before finishing; the text above is its work so far. ${continueInstruction(agentId)}, or treat the result as incomplete.)`
    case 'partial_stuck':
      return `status: paused before finishing: ${describeStuck(stuck)}. The text above is its work so far. ${continueInstruction(agentId)} and say what to do differently, do the rest yourself, or treat the result as incomplete.`
    case 'partial_max_turns':
      return `status: partial (stopped at its ${maxTurns ?? ''}-turn limit before finishing; the text above is its work so far. ${continueInstruction(agentId)}, or treat the result as incomplete.)`.replace('its -turn', 'its turn')
    case 'error':
      return 'status: error (the agent failed after the output above; treat it as incomplete)'
    case 'cancelled':
      return 'status: cancelled (the agent was stopped before finishing)'
    default:
      return ''
  }
}
