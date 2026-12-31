import { describe, expect, test } from 'bun:test'
import { runWithAgentContext } from '../../utils/agentContext.js'
import {
  canStartAgentsAtDepth,
  getCurrentAgentDepth,
  getMaxAgentDepth,
} from './agentNesting.js'

describe('A13: nested sub-agents with a depth limit', () => {
  test('depth 1 by default; setting and variable raise it, capped at 5', () => {
    expect(getMaxAgentDepth({}, {})).toBe(1)
    expect(getMaxAgentDepth({ maxAgentDepth: 3 }, {})).toBe(3)
    expect(getMaxAgentDepth({ maxAgentDepth: 3 }, { MAXIMO_SYNTAX_MAX_AGENT_DEPTH: '2' })).toBe(2)
    expect(getMaxAgentDepth({}, { MAXIMO_SYNTAX_MAX_AGENT_DEPTH: '99' })).toBe(5)
    expect(getMaxAgentDepth({ maxAgentDepth: 0 }, { MAXIMO_SYNTAX_MAX_AGENT_DEPTH: 'x' })).toBe(1)
  })

  test('the main conversation is depth 0; agents carry their own depth', () => {
    expect(getCurrentAgentDepth()).toBe(0)
    runWithAgentContext({ agentId: 'a', agentType: 'subagent' }, () => {
      expect(getCurrentAgentDepth()).toBe(1)
    })
    runWithAgentContext({ agentId: 'b', agentType: 'subagent', depth: 2 }, () => {
      expect(getCurrentAgentDepth()).toBe(2)
    })
  })

  test('only agents shallower than the limit start agents', () => {
    expect(canStartAgentsAtDepth(0, 1)).toBe(true)
    expect(canStartAgentsAtDepth(1, 1)).toBe(false)
    expect(canStartAgentsAtDepth(1, 2)).toBe(true)
    expect(canStartAgentsAtDepth(2, 2)).toBe(false)
  })
})
