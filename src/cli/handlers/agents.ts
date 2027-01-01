/**
 * Agents subcommand handler — prints the list of configured agents.
 * Dynamically imported only when `maximo agents` runs.
 */

import {
  AGENT_SOURCE_GROUPS,
  compareAgentsByName,
  getOverrideSourceLabel,
  type ResolvedAgent,
  resolveAgentModelDisplay,
  resolveAgentOverrides,
} from '../../tools/AgentTool/agentDisplay.js'
import {
  getActiveAgentsFromList,
  getAgentDefinitionsWithOverrides,
} from '../../tools/AgentTool/loadAgentsDir.js'
import { getCwd } from '../../utils/cwd.js'
import { writeToStdoutAndFlush } from '../../utils/process.js'

function formatAgent(agent: ResolvedAgent): string {
  const model = resolveAgentModelDisplay(agent)
  const parts = [agent.agentType]
  if (model) {
    parts.push(model)
  }
  if (agent.memory) {
    parts.push(`${agent.memory} memory`)
  }
  return parts.join(' · ')
}

export async function agentsHandler(): Promise<void> {
  const cwd = getCwd()
  const { allAgents } = await getAgentDefinitionsWithOverrides(cwd)
  const activeAgents = getActiveAgentsFromList(allAgents)
  const resolvedAgents = resolveAgentOverrides(allAgents, activeAgents)

  const lines: string[] = []
  let totalActive = 0

  for (const { label, source } of AGENT_SOURCE_GROUPS) {
    const groupAgents = resolvedAgents
      .filter(a => a.source === source)
      .sort(compareAgentsByName)

    if (groupAgents.length === 0) continue

    lines.push(`${label}:`)
    for (const agent of groupAgents) {
      if (agent.overriddenBy) {
        const winnerSource = getOverrideSourceLabel(agent.overriddenBy)
        lines.push(`  (shadowed by ${winnerSource}) ${formatAgent(agent)}`)
      } else {
        lines.push(`  ${formatAgent(agent)}`)
        totalActive++
      }
    }
    lines.push('')
  }

  if (lines.length === 0) {
    // biome-ignore lint/suspicious/noConsole:: intentional console output
    console.log('No agents found.')
  } else {
    // biome-ignore lint/suspicious/noConsole:: intentional console output
    console.log(`${totalActive} active agents\n`)
    // biome-ignore lint/suspicious/noConsole:: intentional console output
    console.log(lines.join('\n').trimEnd())
  }
}

export type AgentDoctorReport = {
  agents: number
  files: Array<{ path: string; problems: string[] }>
  shadowed: Array<{ name: string; source: string; shadowedBy: string }>
}

/** A11: `maximo agents doctor` — every problem found in agent files. */
export async function buildAgentDoctorReport(): Promise<AgentDoctorReport> {
  const { getAllBaseTools } = await import('../../tools.js')
  const { checkAgentToolNames, getAgentFileWarnings } = await import(
    '../../tools/AgentTool/agentFileWarnings.js'
  )
  const cwd = getCwd()
  const { allAgents } = await getAgentDefinitionsWithOverrides(cwd)
  const custom = allAgents.filter(a => a.source !== 'built-in')
  checkAgentToolNames(
    custom,
    getAllBaseTools().flatMap(t => [t.name, ...(t.aliases ?? [])]),
  )
  const activeAgents = getActiveAgentsFromList(allAgents)
  const shadowed = resolveAgentOverrides(allAgents, activeAgents)
    .filter(a => a.overriddenBy && a.source !== 'built-in')
    .map(a => ({
      name: a.agentType,
      source: a.source,
      shadowedBy: getOverrideSourceLabel(a.overriddenBy!),
    }))
  return {
    agents: custom.length,
    files: getAgentFileWarnings()
      .map(w => ({ path: w.filePath, problems: w.messages }))
      .sort((a, b) => a.path.localeCompare(b.path)),
    shadowed,
  }
}

export function formatAgentDoctorReport(report: AgentDoctorReport): string {
  const lines = [
    `Checked ${report.agents} agent${report.agents === 1 ? '' : 's'} from files and plugins.`,
  ]
  if (report.files.length === 0 && report.shadowed.length === 0) {
    lines.push('No problems found.')
    return lines.join('\n') + '\n'
  }
  if (report.files.length > 0) {
    lines.push('', 'Problems:')
    for (const f of report.files) {
      lines.push(`  ${f.path}`)
      for (const p of f.problems) lines.push(`    - ${p}`)
    }
  }
  if (report.shadowed.length > 0) {
    lines.push('', 'Not used because another agent has the same name:')
    for (const s of report.shadowed) {
      lines.push(`  ${s.name} (${s.source}), shadowed by ${s.shadowedBy}`)
    }
  }
  return lines.join('\n') + '\n'
}

export async function agentsDoctorHandler(
  options: { json?: boolean } = {},
): Promise<number> {
  const report = await buildAgentDoctorReport()
  await writeToStdoutAndFlush(
    options.json
      ? JSON.stringify(report, null, 2) + '\n'
      : formatAgentDoctorReport(report),
  )
  return report.files.length > 0 ? 1 : 0
}
