/**
 * A10: read agents from other CLIs' folders.
 *
 * Skills were already read from several tools' layouts, but agents only from
 * .maximo/agents. People coming from other tools keep their agents in
 * .claude/agents or .agents/agents (and the same folders in their home
 * directory). These are now loaded too, read exactly like Maximo agent files.
 *
 * Maximo's own agents always win: when an agent from another folder has the
 * same name as a Maximo one (built-in, plugin, managed, user or project), it is
 * still available under a provider-qualified name such as `claude:reviewer`.
 * Between the other folders, .agents comes before .claude, and a project
 * folder before the home folder.
 *
 * Setting: `loadOtherToolAgents` (default true).
 * Environment: MAXIMO_SYNTAX_OTHER_TOOL_AGENTS=0 turns it off.
 */
import { homedir } from 'os'
import { join } from 'path'
import { isEnvDefinedFalsy, isEnvTruthy } from '../../utils/envUtils.js'
import { logForDebugging } from '../../utils/debug.js'
import {
  getProjectDirsUpToHome,
  loadMarkdownFiles,
} from '../../utils/markdownConfigLoader.js'
import { isRestrictedToPluginOnly } from '../../utils/settings/pluginOnlyPolicy.js'
import { isSettingSourceEnabled } from '../../utils/settings/constants.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import type { FrontmatterData } from '../../utils/frontmatterParser.js'

export type OtherToolProvider = 'agents' | 'claude'

/** In precedence order. */
export const OTHER_TOOL_AGENT_ROOTS: ReadonlyArray<{
  provider: OtherToolProvider
  configRoot: string
}> = [
  { provider: 'agents', configRoot: '.agents' },
  { provider: 'claude', configRoot: '.claude' },
]

export type OtherToolAgentFile = {
  filePath: string
  baseDir: string
  frontmatter: FrontmatterData
  content: string
  source: 'projectSettings' | 'userSettings'
  provider: OtherToolProvider
}

export function isOtherToolAgentsOn(
  settings: { loadOtherToolAgents?: unknown } = readSettings(),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env.MAXIMO_SYNTAX_OTHER_TOOL_AGENTS
  if (isEnvTruthy(raw)) return true
  if (isEnvDefinedFalsy(raw)) return false
  return settings.loadOtherToolAgents !== false
}

function readSettings(): { loadOtherToolAgents?: unknown } {
  try {
    return getInitialSettings() as { loadOtherToolAgents?: unknown }
  } catch {
    return {}
  }
}

/**
 * Agent files from the other tools' folders, in precedence order: per
 * provider, project folders (most specific first) and then the home folder.
 */
export async function loadOtherToolAgentFiles(
  cwd: string,
  home: string = homedir(),
): Promise<OtherToolAgentFile[]> {
  if (!isOtherToolAgentsOn() || isRestrictedToPluginOnly('agents')) return []
  const loadProject = isSettingSourceEnabled('projectSettings')
  const loadUser = isSettingSourceEnabled('userSettings')
  const out: OtherToolAgentFile[] = []
  const seen = new Set<string>()
  for (const { provider, configRoot } of OTHER_TOOL_AGENT_ROOTS) {
    const dirs: Array<{ dir: string; source: OtherToolAgentFile['source'] }> =
      []
    if (loadProject) {
      for (const dir of getProjectDirsUpToHome('agents', cwd, configRoot)) {
        dirs.push({ dir, source: 'projectSettings' })
      }
    }
    if (loadUser) {
      dirs.push({ dir: join(home, configRoot, 'agents'), source: 'userSettings' })
    }
    for (const { dir, source } of dirs) {
      if (seen.has(dir)) continue
      seen.add(dir)
      let files: Awaited<ReturnType<typeof loadMarkdownFiles>> = []
      try {
        files = await loadMarkdownFiles(dir)
      } catch (error) {
        logForDebugging(`Skipping agents in ${dir}: ${String(error)}`)
        continue
      }
      for (const file of files) {
        out.push({ ...file, baseDir: dir, source, provider })
      }
    }
  }
  return out
}

/**
 * The name an agent from another tool's folder is registered under: its own
 * name when free, otherwise `provider:name`. Returns null when both are taken
 * (a more specific folder of the same tool already has that agent).
 */
export function nameForOtherToolAgent(
  name: string,
  provider: OtherToolProvider,
  taken: Set<string>,
): string | null {
  if (!taken.has(name)) return name
  const qualified = `${provider}:${name}`
  return taken.has(qualified) ? null : qualified
}
