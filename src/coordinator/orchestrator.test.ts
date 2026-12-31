import { describe, expect, test } from 'bun:test'
import { enterOrchestratorMode, isOrchestratorRequested } from './orchestrator.js'
import { getCoordinatorAgents } from './workerAgent.js'

describe('A14: orchestrator mode', () => {
  test('off unless the flag, the variable or the setting asks', () => {
    expect(isOrchestratorRequested({ env: {} })).toBe(false)
    expect(isOrchestratorRequested({ flag: true, env: {} })).toBe(true)
    expect(isOrchestratorRequested({ env: { MAXIMO_SYNTAX_ORCHESTRATOR: '1' } })).toBe(true)
    expect(isOrchestratorRequested({ settings: { orchestratorMode: true }, env: {} })).toBe(true)
    expect(isOrchestratorRequested({ settings: { orchestratorMode: true }, env: { MAXIMO_SYNTAX_ORCHESTRATOR: '0' } })).toBe(false)
  })

  test('entering it turns on coordinator mode and the shared task list, keeping an explicit task setting', () => {
    const env: NodeJS.ProcessEnv = {}
    enterOrchestratorMode(env)
    expect(env.MAXIMO_SYNTAX_COORDINATOR_MODE).toBe('1')
    expect(env.MAXIMO_SYNTAX_ENABLE_TASKS).toBe('1')
    const env2: NodeJS.ProcessEnv = { MAXIMO_SYNTAX_ENABLE_TASKS: '0' }
    enterOrchestratorMode(env2)
    expect(env2.MAXIMO_SYNTAX_ENABLE_TASKS).toBe('0')
  })

  test('the built-in agents are a worker and a checker that cannot edit', () => {
    const [worker, checker] = getCoordinatorAgents()
    expect(worker!.agentType).toBe('worker')
    expect(checker!.agentType).toBe('checker')
    expect(checker!.tools).not.toContain('Edit')
    expect(checker!.tools).not.toContain('Write')
  })
})
