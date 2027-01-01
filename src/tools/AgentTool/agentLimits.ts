/**
 * A2: limits that stop runaway sub-agent cost.
 *
 * - One overall cap on sub-agents running at once (foreground, background and
 *   those started from Code Mode). A sub-agent started by another sub-agent
 *   doesn't take a slot, so a parent waiting on its child can never deadlock.
 * - No turn limit by default: a number of steps can't tell a long job from a
 *   stuck one. StuckCheck (stuckCheck.ts) ends a run that goes in circles.
 * - Optional time, token and cost budgets per agent, checked after each step.
 *
 * Every limit is generous by default and can be changed with the agentLimits
 * setting or an environment variable (the variable wins).
 */
import { AbortError } from '../../utils/errors.js'
import { isEnvDefinedFalsy, isEnvTruthy } from '../../utils/envUtils.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import { calculateUSDCost } from '../../utils/modelCost.js'

export const DEFAULT_MAX_CONCURRENT_AGENTS = 20
/** 0: no limit. */
export const DEFAULT_AGENT_MAX_TURNS = 0

export type AgentLimitSettings = {
  maxConcurrent?: number
  defaultMaxTurns?: number
  stuckCheck?: boolean
  timeoutMinutes?: number
  maxTokens?: number
  maxCostUSD?: number
}

export type AgentLimits = {
  /** 0 means no cap. */
  maxConcurrent: number
  /** 0 means no default limit. */
  defaultMaxTurns: number
  /** End a run whose steps stop bringing anything new. */
  stuckCheck: boolean
  timeoutMinutes?: number
  maxTokens?: number
  maxCostUSD?: number
}

export type AgentBudget = Pick<AgentLimits, 'timeoutMinutes' | 'maxTokens' | 'maxCostUSD'>

export type BudgetStop = { kind: 'time' | 'tokens' | 'cost'; limit: number }

function num(raw: unknown, { allowZero, int }: { allowZero: boolean; int: boolean }): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isFinite(n)) return undefined
  if (n < 0 || (!allowZero && n === 0)) return undefined
  if (int && !Number.isInteger(n)) return undefined
  return n
}

/** Settings first, then MAXIMO_SYNTAX_* variables on top. */
export function resolveAgentLimits(
  settings: AgentLimitSettings | undefined,
  env: Record<string, string | undefined> = process.env,
): AgentLimits {
  const s = settings ?? {}
  const pick = (envName: string, setting: unknown, opts: { allowZero: boolean; int: boolean }) =>
    num(env[envName], opts) ?? num(setting, opts)
  return {
    maxConcurrent:
      pick('MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS', s.maxConcurrent, { allowZero: true, int: true }) ??
      DEFAULT_MAX_CONCURRENT_AGENTS,
    defaultMaxTurns:
      pick('MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS', s.defaultMaxTurns, { allowZero: true, int: true }) ??
      DEFAULT_AGENT_MAX_TURNS,
    stuckCheck: isEnvTruthy(env.MAXIMO_SYNTAX_AGENT_STUCK_CHECK)
      ? true
      : isEnvDefinedFalsy(env.MAXIMO_SYNTAX_AGENT_STUCK_CHECK)
        ? false
        : s.stuckCheck !== false,
    timeoutMinutes: pick('MAXIMO_SYNTAX_AGENT_TIMEOUT_MINUTES', s.timeoutMinutes, { allowZero: false, int: false }),
    maxTokens: pick('MAXIMO_SYNTAX_AGENT_MAX_TOKENS', s.maxTokens, { allowZero: false, int: true }),
    maxCostUSD: pick('MAXIMO_SYNTAX_AGENT_MAX_COST_USD', s.maxCostUSD, { allowZero: false, int: false }),
  }
}

export function getAgentLimits(): AgentLimits {
  let settings: AgentLimitSettings | undefined
  try {
    settings = (getInitialSettings() as { agentLimits?: AgentLimitSettings }).agentLimits
  } catch {
    settings = undefined
  }
  return resolveAgentLimits(settings)
}

/** The agent's own limit wins; otherwise the default (0 turns it off). */
export function resolveMaxTurns(
  explicit: number | undefined,
  fromDefinition: number | undefined,
  defaultMaxTurns: number,
): number | undefined {
  return explicit ?? fromDefinition ?? (defaultMaxTurns > 0 ? defaultMaxTurns : undefined)
}

/** The agent file's budget wins over the global one, field by field. */
export function resolveBudget(own: AgentBudget | undefined, global: AgentBudget): AgentBudget {
  return {
    timeoutMinutes: own?.timeoutMinutes ?? global.timeoutMinutes,
    maxTokens: own?.maxTokens ?? global.maxTokens,
    maxCostUSD: own?.maxCostUSD ?? global.maxCostUSD,
  }
}

/** A counting semaphore whose waiters can be cancelled. */
export class AgentSlots {
  private running = 0
  private readonly waiters: Array<() => void> = []

  get active(): number {
    return this.running
  }

  get waiting(): number {
    return this.waiters.length
  }

  /** Resolves with a release function once a slot is free. */
  async acquire(max: number, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw new AbortError()
    if (max <= 0 || this.running < max) {
      this.running++
      return this.releaser()
    }
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        const i = this.waiters.indexOf(wake)
        if (i >= 0) this.waiters.splice(i, 1)
        reject(new AbortError())
      }
      this.waiters.push(wake)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    // The slot was handed over by release(): running was not decremented.
    return this.releaser()
  }

  private releaser(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.waiters.shift()
      if (next) next()
      else this.running--
    }
  }
}

/** Shared by every sub-agent in this process. */
export const agentSlots = new AgentSlots()

type UsageLike = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

/**
 * Tracks one run against its budget. observe() takes every message the run
 * yields and returns the limit it crossed, if any.
 */
export class BudgetTracker {
  private readonly started: number
  // Latest message per response: usage can be filled in after a message is
  // first seen (some providers report it at the end of the stream), so the
  // totals are summed afresh from these on every check.
  private readonly responses = new Map<string, { model?: string; usage?: UsageLike }>()

  constructor(
    private readonly budget: AgentBudget,
    private readonly fallbackModel: string,
    private readonly now: () => number = Date.now,
  ) {
    this.started = now()
  }

  get enabled(): boolean {
    return (
      this.budget.timeoutMinutes !== undefined ||
      this.budget.maxTokens !== undefined ||
      this.budget.maxCostUSD !== undefined
    )
  }

  get tokens(): number {
    let n = 0
    for (const r of this.responses.values()) {
      const u = r.usage
      if (!u) continue
      n +=
        (u.input_tokens ?? 0) +
        (u.output_tokens ?? 0) +
        (u.cache_read_input_tokens ?? 0) +
        (u.cache_creation_input_tokens ?? 0)
    }
    return n
  }

  get costUSD(): number {
    let cost = 0
    for (const r of this.responses.values()) {
      if (!r.usage) continue
      try {
        cost += calculateUSDCost(r.model || this.fallbackModel, r.usage as Parameters<typeof calculateUSDCost>[1])
      } catch {
        // No price for this model: its cost can't be counted.
      }
    }
    return cost
  }

  observe(message: { type: string; uuid?: string; message?: { id?: string; model?: string; usage?: UsageLike } }): BudgetStop | undefined {
    if (message.type === 'assistant' && message.message) {
      const key = message.message.id ?? message.uuid
      if (key) this.responses.set(key, message.message)
    }
    const { timeoutMinutes, maxTokens, maxCostUSD } = this.budget
    if (timeoutMinutes !== undefined && this.now() - this.started >= timeoutMinutes * 60_000) {
      return { kind: 'time', limit: timeoutMinutes }
    }
    if (maxTokens !== undefined && this.tokens >= maxTokens) {
      return { kind: 'tokens', limit: maxTokens }
    }
    if (maxCostUSD !== undefined && this.costUSD >= maxCostUSD) {
      return { kind: 'cost', limit: maxCostUSD }
    }
    return undefined
  }
}

const budgetStops = new Map<string, BudgetStop>()

export function markBudgetStop(agentId: string, stop: BudgetStop): void {
  budgetStops.set(agentId, stop)
}

export function takeBudgetStop(agentId: string): BudgetStop | undefined {
  const v = budgetStops.get(agentId)
  budgetStops.delete(agentId)
  return v
}

export function describeBudgetStop(stop: BudgetStop): string {
  switch (stop.kind) {
    case 'time':
      return `its ${stop.limit}-minute time limit`
    case 'tokens':
      return `its ${stop.limit}-token budget`
    case 'cost':
      return `its $${stop.limit} cost budget`
  }
}
