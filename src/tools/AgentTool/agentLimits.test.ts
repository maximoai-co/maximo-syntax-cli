import { describe, expect, test } from 'bun:test'
import {
  AgentSlots,
  BudgetTracker,
  DEFAULT_MAX_CONCURRENT_AGENTS,
  describeBudgetStop,
  markBudgetStop,
  resolveAgentLimits,
  resolveBudget,
  resolveMaxTurns,
  takeBudgetStop,
} from './agentLimits.js'
import { outcomeNote } from './agentOutcome.js'

describe('resolveAgentLimits', () => {
  test('no turn limit, the stuck check on, budgets off', () => {
    expect(resolveAgentLimits(undefined, {})).toEqual({
      maxConcurrent: DEFAULT_MAX_CONCURRENT_AGENTS,
      defaultMaxTurns: 0,
      stuckCheck: true,
      timeoutMinutes: undefined,
      maxTokens: undefined,
      maxCostUSD: undefined,
    })
  })

  test('settings apply and environment variables win', () => {
    const limits = resolveAgentLimits(
      { maxConcurrent: 4, defaultMaxTurns: 50, timeoutMinutes: 10, maxTokens: 1000, maxCostUSD: 2 },
      { MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS: '2', MAXIMO_SYNTAX_AGENT_MAX_COST_USD: '0.5' },
    )
    expect(limits).toEqual({ maxConcurrent: 2, defaultMaxTurns: 50, stuckCheck: true, timeoutMinutes: 10, maxTokens: 1000, maxCostUSD: 0.5 })
  })

  test('0 turns the cap and the default turn limit off; bad values are ignored', () => {
    const limits = resolveAgentLimits(undefined, {
      MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS: '0',
      MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS: '0',
      MAXIMO_SYNTAX_AGENT_TIMEOUT_MINUTES: 'soon',
      MAXIMO_SYNTAX_AGENT_MAX_TOKENS: '1.5',
    })
    expect(limits.maxConcurrent).toBe(0)
    expect(limits.defaultMaxTurns).toBe(0)
    expect(limits.timeoutMinutes).toBeUndefined()
    expect(limits.maxTokens).toBeUndefined()
  })
})

describe('the stuck check', () => {
  test('a setting or the variable turns it off, and the variable wins', () => {
    expect(resolveAgentLimits({ stuckCheck: false }, {}).stuckCheck).toBe(false)
    expect(resolveAgentLimits(undefined, { MAXIMO_SYNTAX_AGENT_STUCK_CHECK: '0' }).stuckCheck).toBe(false)
    expect(resolveAgentLimits({ stuckCheck: false }, { MAXIMO_SYNTAX_AGENT_STUCK_CHECK: '1' }).stuckCheck).toBe(true)
  })

  test('the main agent is told why, and how to go on', () => {
    const note = outcomeNote('partial_stuck', undefined, 'a1', undefined, { kind: 'repeat', step: 'Bash: npm test', steps: 12 })
    expect(note).toContain('12 in a row (latest: Bash: npm test)')
    expect(note).toContain("SendMessage to: 'a1'")
    expect(note).toContain('do differently')
  })
})

describe('resolveMaxTurns and resolveBudget', () => {
  test("the agent's own turn limit wins over the default", () => {
    expect(resolveMaxTurns(5, 9, 200)).toBe(5)
    expect(resolveMaxTurns(undefined, 9, 200)).toBe(9)
    expect(resolveMaxTurns(undefined, undefined, 200)).toBe(200)
    expect(resolveMaxTurns(undefined, undefined, 0)).toBeUndefined()
  })

  test('budgets merge field by field', () => {
    expect(resolveBudget({ maxTokens: 10 }, { timeoutMinutes: 5, maxTokens: 99 })).toEqual({
      timeoutMinutes: 5,
      maxTokens: 10,
      maxCostUSD: undefined,
    })
  })
})

describe('AgentSlots', () => {
  test('a run waits for a free slot and starts when one is released', async () => {
    const slots = new AgentSlots()
    const a = await slots.acquire(2)
    await slots.acquire(2)
    let started = false
    const third = slots.acquire(2).then(r => {
      started = true
      return r
    })
    await Promise.resolve()
    expect(started).toBe(false)
    expect(slots.waiting).toBe(1)
    a()
    const release = await third
    expect(started).toBe(true)
    expect(slots.active).toBe(2)
    release()
    release() // a second release is a no-op
    expect(slots.active).toBe(1)
  })

  test('a waiting run can be cancelled', async () => {
    const slots = new AgentSlots()
    await slots.acquire(1)
    const ctl = new AbortController()
    const waiting = slots.acquire(1, ctl.signal)
    ctl.abort()
    await expect(waiting).rejects.toThrow()
    expect(slots.waiting).toBe(0)
  })

  test('a cap of 0 never waits', async () => {
    const slots = new AgentSlots()
    for (let i = 0; i < 50; i++) await slots.acquire(0)
    expect(slots.active).toBe(50)
  })
})

describe('BudgetTracker', () => {
  const reply = (id: string, tokens: number) => ({
    type: 'assistant',
    uuid: `u-${id}-${Math.random()}`,
    message: { id, model: 'gpt-4o', usage: { input_tokens: tokens, output_tokens: 0 } },
  })

  test('off when no budget is set', () => {
    expect(new BudgetTracker({}, 'm').enabled).toBe(false)
  })

  test('stops at the token budget, counting each response once', () => {
    const t = new BudgetTracker({ maxTokens: 100 }, 'm')
    expect(t.observe(reply('r1', 60))).toBeUndefined()
    expect(t.observe(reply('r1', 60))).toBeUndefined() // second block of the same response
    expect(t.observe(reply('r2', 40))).toEqual({ kind: 'tokens', limit: 100 })
  })

  test('stops at the time limit', () => {
    let now = 1_000
    const t = new BudgetTracker({ timeoutMinutes: 1 }, 'm', () => now)
    expect(t.observe({ type: 'user' })).toBeUndefined()
    now += 60_000
    expect(t.observe({ type: 'user' })).toEqual({ kind: 'time', limit: 1 })
  })
})

describe('budget stop notes', () => {
  test('mark and take once', () => {
    markBudgetStop('a1', { kind: 'cost', limit: 0.25 })
    expect(takeBudgetStop('a1')).toEqual({ kind: 'cost', limit: 0.25 })
    expect(takeBudgetStop('a1')).toBeUndefined()
  })

  test('the parent is told which budget stopped the agent', () => {
    expect(describeBudgetStop({ kind: 'time', limit: 5 })).toBe('its 5-minute time limit')
    const note = outcomeNote('partial_budget', undefined, 'a1', { kind: 'tokens', limit: 500 })
    expect(note).toContain('its 500-token budget')
    expect(note).toContain("SendMessage to: 'a1'")
  })
})

describe('BudgetTracker with late usage', () => {
  test('usage filled in after a message was first seen still counts', () => {
    const t = new BudgetTracker({ maxTokens: 20 }, 'm')
    const msg = { type: 'assistant', uuid: 'u1', message: { id: 'r1', usage: { input_tokens: 0, output_tokens: 0 } } }
    expect(t.observe(msg)).toBeUndefined()
    msg.message.usage.input_tokens = 25
    expect(t.observe({ type: 'user' })).toEqual({ kind: 'tokens', limit: 20 })
  })
})
