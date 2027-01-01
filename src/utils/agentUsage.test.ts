import { afterEach, describe, expect, test } from 'bun:test'
import { runWithAgentContext } from './agentContext.js'
import {
  formatAgentUsage,
  getAgentRunUsage,
  getAgentUsageByName,
  hasSubAgentUsage,
  recordAgentApiUsage,
  recordAgentStart,
  recordToolUseForCurrentAgent,
  resetAgentUsage,
} from './agentUsage.js'

const usage = (input: number, output: number) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: 1,
  cache_creation_input_tokens: 0,
})
const sub = (agentId: string, subagentName?: string) => ({
  agentId,
  agentType: 'subagent' as const,
  subagentName,
})

afterEach(() => resetAgentUsage())

describe('A9: usage per agent', () => {
  test('nothing is reported until a sub-agent runs', () => {
    recordAgentApiUsage(0.5, usage(10, 2))
    expect(hasSubAgentUsage()).toBe(false)
    expect(getAgentUsageByName()).toEqual({})
    expect(formatAgentUsage(String, String)).toBe('')
  })

  test('cost, tokens and tool calls go to the agent whose context made them', () => {
    recordAgentApiUsage(0.1, usage(100, 10))
    recordToolUseForCurrentAgent()
    recordAgentStart('a1', 'reviewer', 'm1')
    recordAgentStart('a2', 'reviewer', 'm1')
    recordAgentStart('a3', 'searcher', 'm2')
    runWithAgentContext(sub('a1', 'reviewer'), () => {
      recordAgentApiUsage(0.2, usage(20, 2))
      recordToolUseForCurrentAgent()
      recordToolUseForCurrentAgent()
    })
    runWithAgentContext(sub('a2', 'reviewer'), () => {
      recordAgentApiUsage(0.3, usage(30, 3))
    })
    runWithAgentContext(sub('a3', 'searcher'), () => {
      recordAgentApiUsage(0.4, usage(40, 4))
      recordToolUseForCurrentAgent()
    })
    const byName = getAgentUsageByName()
    expect(Object.keys(byName)).toEqual(['main', 'reviewer', 'searcher'])
    expect(byName.main).toMatchObject({ runs: 1, inputTokens: 100, outputTokens: 10, toolUses: 1 })
    expect(byName.reviewer).toMatchObject({ runs: 2, inputTokens: 50, outputTokens: 5, toolUses: 2, cacheReadInputTokens: 2 })
    expect(byName.reviewer!.costUSD).toBeCloseTo(0.5)
    expect(byName.searcher).toMatchObject({ runs: 1, inputTokens: 40, toolUses: 1 })
    expect(getAgentRunUsage('a1')).toMatchObject({ name: 'reviewer', model: 'm1', inputTokens: 20 })
  })

  test('an agent nobody registered is named from its context; teammates by name', () => {
    runWithAgentContext(sub('x1', 'Explore'), () => recordAgentApiUsage(0, usage(1, 1)))
    runWithAgentContext(
      { agentId: 't1', agentType: 'teammate', agentName: 'tester' } as never,
      () => recordAgentApiUsage(0, usage(1, 1)),
    )
    expect(Object.keys(getAgentUsageByName())).toEqual(['main', 'Explore', 'tester'])
  })

  test('a resumed agent keeps its totals', () => {
    recordAgentStart('a1', 'reviewer')
    runWithAgentContext(sub('a1'), () => recordAgentApiUsage(0, usage(5, 1)))
    recordAgentStart('a1', 'reviewer', 'm2')
    runWithAgentContext(sub('a1'), () => recordAgentApiUsage(0, usage(5, 1)))
    expect(getAgentRunUsage('a1')).toMatchObject({ inputTokens: 10, model: 'm2' })
  })

  test('/cost lines name each agent with its runs, tokens, tool calls and cost', () => {
    recordAgentStart('a1', 'reviewer')
    runWithAgentContext(sub('a1'), () => {
      recordAgentApiUsage(0.25, usage(1200, 300))
      recordToolUseForCurrentAgent()
    })
    const text = formatAgentUsage(n => `$${n.toFixed(2)}`, String)
    expect(text.split('\n')[0]).toBe('Usage by agent:')
    expect(text).toContain('main:  0 input, 0 output, 0 tool uses ($0.00)')
    expect(text).toContain('reviewer (1x):  1200 input, 300 output, 1 tool use ($0.25)')
  })

  test('reset clears everything', () => {
    recordAgentStart('a1', 'reviewer')
    recordAgentApiUsage(1, usage(1, 1))
    resetAgentUsage()
    expect(hasSubAgentUsage()).toBe(false)
    recordAgentStart('a2', 'r')
    expect(getAgentUsageByName().main).toMatchObject({ inputTokens: 0, costUSD: 0 })
  })
})
