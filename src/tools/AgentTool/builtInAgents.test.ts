import { afterEach, describe, expect, test } from 'bun:test'
import { areExplorePlanAgentsEnabled, getBuiltInAgents } from './builtInAgents.js'

const KEY = 'MAXIMO_SYNTAX_EXPLORE_PLAN_AGENTS'
const saved = process.env[KEY]
afterEach(() => {
  if (saved === undefined) delete process.env[KEY]
  else process.env[KEY] = saved
})

describe('A4: Explore and Plan agents', () => {
  test('the variable turns them on and off', () => {
    process.env[KEY] = '1'
    expect(areExplorePlanAgentsEnabled()).toBe(true)
    expect(getBuiltInAgents().map(a => a.agentType)).toEqual(expect.arrayContaining(['Explore', 'Plan']))
    process.env[KEY] = '0'
    expect(areExplorePlanAgentsEnabled()).toBe(false)
    expect(getBuiltInAgents().map(a => a.agentType)).not.toContain('Explore')
  })

  test('they inherit the main model and Explore is read-only', () => {
    process.env[KEY] = '1'
    const explore = getBuiltInAgents().find(a => a.agentType === 'Explore')!
    expect(explore.model).toBe('inherit')
    expect(explore.disallowedTools).toEqual(expect.arrayContaining(['Write', 'Edit']))
  })
})
