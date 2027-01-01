/**
 * A9: usage per agent.
 *
 * Cost and tokens were only kept per model, so a session that used several
 * sub-agents on the same model could not say which agent spent what. This
 * module keeps the same numbers per agent run (by agent id) and adds them up
 * per agent name ("main" for the top-level conversation). /cost prints a
 * "Usage by agent" block and the stream-json result carries `agentUsage`
 * whenever at least one sub-agent ran.
 *
 * API usage is attributed through the agent context (AsyncLocalStorage), so
 * nothing has to pass an agent id down to the API layer.
 */
import { getAgentContext } from './agentContext.js'

export type AgentUsageTotals = {
  runs: number
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  costUSD: number
  toolUses: number
}

export type AgentRunUsage = AgentUsageTotals & {
  name: string
  model?: string
}

type UsageLike = {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

export const MAIN_AGENT_NAME = 'main'

const runs = new Map<string, AgentRunUsage>()
const main: AgentRunUsage = emptyRun(MAIN_AGENT_NAME)

function emptyRun(name: string, model?: string): AgentRunUsage {
  return {
    name,
    model,
    runs: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    costUSD: 0,
    toolUses: 0,
  }
}

/** Register an agent run so its usage is reported under `name`. */
export function recordAgentStart(
  agentId: string,
  name: string,
  model?: string,
): void {
  const existing = runs.get(agentId)
  if (existing) {
    // A resumed agent keeps its totals.
    existing.model = model ?? existing.model
    return
  }
  runs.set(agentId, emptyRun(name, model))
}

function currentRun(): AgentRunUsage {
  const context = getAgentContext()
  if (!context) return main
  const existing = runs.get(context.agentId)
  if (existing) return existing
  const name =
    context.agentType === 'subagent'
      ? context.subagentName || 'agent'
      : context.agentName || 'teammate'
  const created = emptyRun(name)
  runs.set(context.agentId, created)
  return created
}

/** Add one API response's cost and tokens to the agent that made it. */
export function recordAgentApiUsage(cost: number, usage: UsageLike): void {
  const run = currentRun()
  run.inputTokens += usage.input_tokens ?? 0
  run.outputTokens += usage.output_tokens ?? 0
  run.cacheReadInputTokens += usage.cache_read_input_tokens ?? 0
  run.cacheCreationInputTokens += usage.cache_creation_input_tokens ?? 0
  run.costUSD += cost
}

/** Count one tool call for whichever agent is running it. */
export function recordToolUseForCurrentAgent(): void {
  currentRun().toolUses += 1
}

export function getAgentRunUsage(agentId: string): AgentRunUsage | undefined {
  return runs.get(agentId)
}

export function hasSubAgentUsage(): boolean {
  return runs.size > 0
}

/** Totals per agent name, "main" first. Empty when no sub-agent ran. */
export function getAgentUsageByName(): Record<string, AgentUsageTotals> {
  if (runs.size === 0) return {}
  const out: Record<string, AgentUsageTotals> = {}
  const add = (run: AgentRunUsage) => {
    const totals = (out[run.name] ??= {
      runs: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      costUSD: 0,
      toolUses: 0,
    })
    totals.runs += 1
    totals.inputTokens += run.inputTokens
    totals.outputTokens += run.outputTokens
    totals.cacheReadInputTokens += run.cacheReadInputTokens
    totals.cacheCreationInputTokens += run.cacheCreationInputTokens
    totals.costUSD += run.costUSD
    totals.toolUses += run.toolUses
  }
  add(main)
  for (const run of runs.values()) add(run)
  return out
}

/** Lines for /cost. Empty string when no sub-agent ran. */
export function formatAgentUsage(
  formatCost: (n: number) => string,
  formatNumber: (n: number) => string,
): string {
  const byName = getAgentUsageByName()
  const names = Object.keys(byName)
  if (names.length === 0) return ''
  let result = 'Usage by agent:'
  for (const name of names) {
    const u = byName[name]!
    const label = name === MAIN_AGENT_NAME ? name : `${name} (${u.runs}x)`
    result +=
      '\n' +
      `${label}:`.padStart(21) +
      `  ${formatNumber(u.inputTokens)} input, ` +
      `${formatNumber(u.outputTokens)} output, ` +
      `${formatNumber(u.toolUses)} tool ${u.toolUses === 1 ? 'use' : 'uses'}` +
      ` (${formatCost(u.costUSD)})`
  }
  return result
}

export function resetAgentUsage(): void {
  runs.clear()
  Object.assign(main, emptyRun(MAIN_AGENT_NAME))
}
