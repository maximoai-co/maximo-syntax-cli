import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_AGENT_THINKING_BUDGET,
  parseAgentThinking,
  resolveAgentThinkingConfig,
} from './agentThinking.js'

describe('A12: optional thinking for sub-agents', () => {
  test('agent file values', () => {
    expect(parseAgentThinking(true)).toBe(true)
    expect(parseAgentThinking('off')).toBe(false)
    expect(parseAgentThinking(' Yes ')).toBe(true)
    expect(parseAgentThinking(8000)).toBe(8000)
    expect(parseAgentThinking('16000')).toBe(16000)
    expect(parseAgentThinking(500)).toBeUndefined()
    expect(parseAgentThinking('maybe')).toBeUndefined()
    expect(parseAgentThinking(1.5)).toBeUndefined()
  })

  test('off unless asked', () => {
    expect(resolveAgentThinkingConfig({})).toEqual({ type: 'disabled' })
    expect(resolveAgentThinkingConfig({ effort: 'high' })).toEqual({ type: 'disabled' })
    expect(resolveAgentThinkingConfig({ definitionThinking: false })).toEqual({ type: 'disabled' })
  })

  test('true follows effort for the budget', () => {
    expect(resolveAgentThinkingConfig({ definitionThinking: true })).toEqual({
      type: 'enabled',
      budgetTokens: DEFAULT_AGENT_THINKING_BUDGET,
    })
    expect(resolveAgentThinkingConfig({ definitionThinking: true, effort: 'low' })).toEqual({ type: 'enabled', budgetTokens: 4000 })
    expect(resolveAgentThinkingConfig({ callThinking: true, effort: 'max' })).toEqual({ type: 'enabled', budgetTokens: 32000 })
  })

  test('a number is the budget; the call wins over the file', () => {
    expect(resolveAgentThinkingConfig({ definitionThinking: 12000, effort: 'low' })).toEqual({ type: 'enabled', budgetTokens: 12000 })
    expect(resolveAgentThinkingConfig({ definitionThinking: 12000, callThinking: false })).toEqual({ type: 'disabled' })
    expect(resolveAgentThinkingConfig({ definitionThinking: 12000, callThinking: true })).toEqual({ type: 'enabled', budgetTokens: 12000 })
    expect(resolveAgentThinkingConfig({ definitionThinking: false, callThinking: true, effort: 'high' })).toEqual({ type: 'enabled', budgetTokens: 20000 })
  })
})
