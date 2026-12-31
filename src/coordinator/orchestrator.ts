/**
 * A14: orchestrator mode (experimental, opt-in).
 *
 * The main agent plans the work on the shared task list, sends workers off in
 * parallel (each implementation worker in its own git worktree), then has a
 * checker verify the result. It builds on the coordinator mode that was
 * compiled out before because a file it needs was missing.
 *
 * Turn it on with `--orchestrator`, the setting `"orchestratorMode": true`
 * or MAXIMO_SYNTAX_ORCHESTRATOR=1. (MAXIMO_SYNTAX_COORDINATOR_MODE=1 still
 * works and is what the rest of the code reads.)
 */
import { isEnvDefinedFalsy, isEnvTruthy } from '../utils/envUtils.js'

export function isOrchestratorRequested({
  flag,
  settings,
  env = process.env,
}: {
  flag?: boolean
  settings?: { orchestratorMode?: unknown }
  env?: NodeJS.ProcessEnv
}): boolean {
  if (flag) return true
  const raw = env.MAXIMO_SYNTAX_ORCHESTRATOR
  if (isEnvTruthy(raw)) return true
  if (isEnvDefinedFalsy(raw)) return false
  return settings?.orchestratorMode === true
}

/**
 * Switches the session into orchestrator mode. Must run before tools,
 * agents and the system prompt are built. Also turns on the shared task
 * list (the Task tools), which print mode otherwise leaves off.
 */
export function enterOrchestratorMode(env: NodeJS.ProcessEnv = process.env): void {
  env.MAXIMO_SYNTAX_COORDINATOR_MODE = '1'
  if (env.MAXIMO_SYNTAX_ENABLE_TASKS === undefined) {
    env.MAXIMO_SYNTAX_ENABLE_TASKS = '1'
  }
}
