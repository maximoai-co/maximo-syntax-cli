import { describe, expect, test } from 'bun:test'
import {
  isOtherToolAgentsOn,
  nameForOtherToolAgent,
  OTHER_TOOL_AGENT_ROOTS,
} from './agentCompatibility.js'

describe("A10: agents from other tools' folders", () => {
  test('on by default; the setting or the variable turns it off', () => {
    expect(isOtherToolAgentsOn({}, {})).toBe(true)
    expect(isOtherToolAgentsOn({ loadOtherToolAgents: false }, {})).toBe(false)
    expect(isOtherToolAgentsOn({}, { MAXIMO_SYNTAX_OTHER_TOOL_AGENTS: '0' })).toBe(false)
    expect(isOtherToolAgentsOn({ loadOtherToolAgents: false }, { MAXIMO_SYNTAX_OTHER_TOOL_AGENTS: '1' })).toBe(true)
  })

  test('.agents comes before .claude', () => {
    expect(OTHER_TOOL_AGENT_ROOTS.map(r => r.configRoot)).toEqual(['.agents', '.claude'])
  })

  test("a free name is kept; a taken one becomes provider:name; both taken means skip", () => {
    const taken = new Set(['reviewer', 'agents:tester', 'tester'])
    expect(nameForOtherToolAgent('helper', 'claude', taken)).toBe('helper')
    expect(nameForOtherToolAgent('reviewer', 'claude', taken)).toBe('claude:reviewer')
    expect(nameForOtherToolAgent('tester', 'agents', taken)).toBeNull()
  })
})
