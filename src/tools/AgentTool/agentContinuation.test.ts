import { afterEach, describe, expect, test } from 'bun:test'
import { canContinueAgents, continueInstruction, isAgentContinuationSettingOn } from './agentContinuation.js'
import { outcomeNote } from './agentOutcome.js'

const saved = { ...process.env }
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
  Object.assign(process.env, saved)
})

describe('A7: continuing a sub-agent', () => {
  test('on by default; the setting or the environment can turn it off', () => {
    expect(isAgentContinuationSettingOn({}, {})).toBe(true)
    expect(isAgentContinuationSettingOn({ agentContinuation: false }, {})).toBe(false)
    expect(isAgentContinuationSettingOn({}, { MAXIMO_SYNTAX_AGENT_CONTINUATION: '0' })).toBe(false)
    expect(isAgentContinuationSettingOn({ agentContinuation: false }, { MAXIMO_SYNTAX_AGENT_CONTINUATION: '1' })).toBe(true)
  })

  test('with it off and no teams, results do not point to SendMessage', () => {
    process.env.MAXIMO_SYNTAX_AGENT_CONTINUATION = '0'
    delete process.env.MAXIMO_SYNTAX_EXPERIMENTAL_AGENT_TEAMS
    if (canContinueAgents()) return // teams are on in this environment
    expect(continueInstruction('a1')).not.toContain('SendMessage')
    expect(outcomeNote('partial_max_turns', 3, 'a1')).not.toContain('SendMessage')
    expect(outcomeNote('partial_max_turns', 3, 'a1')).toContain('start a new agent')
  })

  test('with it on, results say how to continue', () => {
    process.env.MAXIMO_SYNTAX_AGENT_CONTINUATION = '1'
    expect(canContinueAgents()).toBe(true)
    expect(continueInstruction('a1')).toBe("Continue it with SendMessage to: 'a1'")
  })
})
