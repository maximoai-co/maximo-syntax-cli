/**
 * A11: problems found in agent files.
 *
 * Invalid frontmatter values used to go only to the debug log and be dropped,
 * and tools an agent names that don't exist were dropped silently, so a typo
 * in an agent file just made the agent behave differently. Problems are now
 * collected here per file. They are shown once per file per session (a
 * notice in the terminal, a stderr line in print mode) and listed in full by
 * `maximo agents doctor`.
 */
import { join } from 'path'
import { logForDebugging } from '../../utils/debug.js'
import { permissionRuleValueFromString } from '../../utils/permissions/permissionRuleParser.js'

const warnings = new Map<string, Set<string>>()
const shown = new Set<string>()

/** Record a problem with an agent file (also written to the debug log). */
export function warnAgentFile(filePath: string, message: string): void {
  logForDebugging(`Agent file ${filePath} ${message}`)
  let set = warnings.get(filePath)
  if (!set) {
    set = new Set()
    warnings.set(filePath, set)
  }
  set.add(message)
}

export type AgentFileWarning = { filePath: string; messages: string[] }

/** Every problem recorded so far, by file. */
export function getAgentFileWarnings(): AgentFileWarning[] {
  return [...warnings.entries()].map(([filePath, set]) => ({
    filePath,
    messages: [...set],
  }))
}

/** Problems in files not shown yet this session; marks them shown. */
export function takeUnshownAgentFileWarnings(): AgentFileWarning[] {
  const out = getAgentFileWarnings().filter(w => !shown.has(w.filePath))
  for (const w of out) shown.add(w.filePath)
  return out
}

/** One line per file, for stderr and the notice. */
export function formatAgentFileWarnings(list: AgentFileWarning[]): string[] {
  return list.map(w => `${w.filePath}: ${w.messages.join('; ')}`)
}

export function clearAgentFileWarnings(): void {
  warnings.clear()
  shown.clear()
}

type CheckableAgent = {
  agentType: string
  tools?: string[]
  disallowedTools?: string[]
  source: string
  filename?: string
  baseDir?: string
}

/** Where an agent's file is, when it came from one. */
export function agentFilePath(agent: CheckableAgent): string | undefined {
  if (!agent.baseDir || !agent.filename) return undefined
  // path.join, like the loader, so a file's warnings share one key on Windows too.
  return join(agent.baseDir, `${agent.filename}.md`)
}

/**
 * Warn about tools an agent names that no tool provides. MCP tools are
 * skipped because their servers may not be connected yet.
 */
export function checkAgentToolNames(
  agents: CheckableAgent[],
  toolNames: Iterable<string>,
): void {
  const known = new Set(toolNames)
  for (const agent of agents) {
    const filePath = agentFilePath(agent)
    if (!filePath) continue
    const check = (specs: string[] | undefined, field: string) => {
      const unknown = (specs ?? [])
        .map(spec => spec.trim())
        .filter(spec => spec && spec !== '*')
        .map(spec => permissionRuleValueFromString(spec).toolName)
        .filter(name => !name.startsWith('mcp__') && !known.has(name))
      if (unknown.length > 0) {
        warnAgentFile(
          filePath,
          `names unknown ${field} ${unknown.map(n => `'${n}'`).join(', ')} (ignored)`,
        )
      }
    }
    check(agent.tools, 'tools')
    check(agent.disallowedTools, 'disallowedTools')
  }
}
