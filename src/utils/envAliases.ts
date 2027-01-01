/**
 * X6: older environment variable names.
 *
 * Maximo Syntax came from Claude Code by way of OpenClaude, and some settings
 * still had those projects' names (CLAUDE_*, OPENCLAUDE_* and Claude Code's
 * own ANTHROPIC_* names). Each now has a MAXIMO_SYNTAX_ name. The old name
 * keeps working:
 *
 *  - code reads a setting with getEnv('MAXIMO_SYNTAX_...'), which falls back
 *    to the old name when the new one isn't set, so a value that arrives
 *    later (the settings.json `env` block, a provider profile) still counts;
 *  - the first run that sees an old name in its environment prints one line
 *    on stderr naming the new one (never on stdout, so -p and stream-json
 *    output stay clean). `maximo config doctor` lists them too.
 *
 * Names the Anthropic SDKs themselves read (ANTHROPIC_API_KEY,
 * ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL, the Bedrock, Vertex and Foundry
 * ones) are not renamed: they belong to those SDKs, not to this CLI.
 *
 * Keep this file free of imports so it can run before anything else.
 */

/** Old name -> Maximo name. */
export const LEGACY_ENV_RENAMES: Readonly<Record<string, string>> = {
  // Claude Code's model and request settings.
  ANTHROPIC_MODEL: 'MAXIMO_SYNTAX_MODEL',
  ANTHROPIC_SMALL_FAST_MODEL: 'MAXIMO_SYNTAX_SMALL_FAST_MODEL',
  ANTHROPIC_SMALL_FAST_MODEL_AWS_REGION: 'MAXIMO_SYNTAX_SMALL_FAST_MODEL_AWS_REGION',
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'MAXIMO_SYNTAX_DEFAULT_OPUS_MODEL',
  ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'MAXIMO_SYNTAX_DEFAULT_OPUS_MODEL_NAME',
  ANTHROPIC_DEFAULT_OPUS_MODEL_DESCRIPTION: 'MAXIMO_SYNTAX_DEFAULT_OPUS_MODEL_DESCRIPTION',
  ANTHROPIC_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES: 'MAXIMO_SYNTAX_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES',
  ANTHROPIC_DEFAULT_SONNET_MODEL: 'MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL',
  ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: 'MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL_NAME',
  ANTHROPIC_DEFAULT_SONNET_MODEL_DESCRIPTION: 'MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL_DESCRIPTION',
  ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES: 'MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'MAXIMO_SYNTAX_DEFAULT_HAIKU_MODEL',
  ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: 'MAXIMO_SYNTAX_DEFAULT_HAIKU_MODEL_NAME',
  ANTHROPIC_DEFAULT_HAIKU_MODEL_DESCRIPTION: 'MAXIMO_SYNTAX_DEFAULT_HAIKU_MODEL_DESCRIPTION',
  ANTHROPIC_DEFAULT_HAIKU_MODEL_SUPPORTED_CAPABILITIES: 'MAXIMO_SYNTAX_DEFAULT_HAIKU_MODEL_SUPPORTED_CAPABILITIES',
  ANTHROPIC_CUSTOM_MODEL_OPTION: 'MAXIMO_SYNTAX_CUSTOM_MODEL_OPTION',
  ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'MAXIMO_SYNTAX_CUSTOM_MODEL_OPTION_NAME',
  ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION: 'MAXIMO_SYNTAX_CUSTOM_MODEL_OPTION_DESCRIPTION',
  ANTHROPIC_CUSTOM_HEADERS: 'MAXIMO_SYNTAX_CUSTOM_HEADERS',
  ANTHROPIC_BETAS: 'MAXIMO_SYNTAX_BETAS',
  ANTHROPIC_UNIX_SOCKET: 'MAXIMO_SYNTAX_UNIX_SOCKET',
  // Claude Code's CLAUDE_* settings.
  CLAUDE_AFTER_LAST_COMPACT: 'MAXIMO_SYNTAX_AFTER_LAST_COMPACT',
  CLAUDE_AUTO_BACKGROUND_TASKS: 'MAXIMO_SYNTAX_AUTO_BACKGROUND_TASKS',
  CLAUDE_BRIDGE_USE_CCR_V2: 'MAXIMO_SYNTAX_BRIDGE_USE_CCR_V2',
  CLAUDE_CHROME_PERMISSION_MODE: 'MAXIMO_SYNTAX_CHROME_PERMISSION_MODE',
  CLAUDE_ENABLE_STREAM_WATCHDOG: 'MAXIMO_SYNTAX_ENABLE_STREAM_WATCHDOG',
  CLAUDE_REPL_MODE: 'MAXIMO_SYNTAX_REPL',
  CLAUDE_STREAM_IDLE_TIMEOUT_MS: 'MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS',
  // Set by an Agent SDK that launches the CLI (see SET_BY_OTHER_PROGRAMS).
  CLAUDE_AGENT_SDK_CLIENT_APP: 'MAXIMO_SYNTAX_AGENT_SDK_CLIENT_APP',
  CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: 'MAXIMO_SYNTAX_AGENT_SDK_DISABLE_BUILTIN_AGENTS',
  CLAUDE_AGENT_SDK_MCP_NO_PREFIX: 'MAXIMO_SYNTAX_AGENT_SDK_MCP_NO_PREFIX',
  CLAUDE_AGENT_SDK_VERSION: 'MAXIMO_SYNTAX_AGENT_SDK_VERSION',
  // OpenClaude's settings.
  OPENCLAUDE_ENABLE_EARLY_INPUT: 'MAXIMO_SYNTAX_EARLY_INPUT',
  OPENCLAUDE_ENABLE_EXTENDED_KEYS: 'MAXIMO_SYNTAX_ENABLE_EXTENDED_KEYS',
  OPENCLAUDE_USE_READABLE_STDIN: 'MAXIMO_SYNTAX_USE_READABLE_STDIN',
  OPENCLAUDE_PROFILE_GOAL: 'MAXIMO_SYNTAX_PROFILE_GOAL',
}

/**
 * Old names that a program launching the CLI sets (an Agent SDK written for
 * Claude Code), not the person running it. They still work but get no
 * notice, since the person can't change them.
 */
export const SET_BY_OTHER_PROGRAMS: ReadonlySet<string> = new Set([
  'CLAUDE_AGENT_SDK_CLIENT_APP',
  'CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS',
  'CLAUDE_AGENT_SDK_MCP_NO_PREFIX',
  'CLAUDE_AGENT_SDK_VERSION',
])

/** Set to 1 to hide the notice. The CLI also sets it after showing it once. */
export const LEGACY_ENV_NOTICE_SHOWN = 'MAXIMO_SYNTAX_LEGACY_ENV_NOTICE_SHOWN'

const OLD_NAME_FOR: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LEGACY_ENV_RENAMES).map(([oldName, newName]) => [newName, oldName]),
)

type Env = Record<string, string | undefined>

/** The old name a Maximo name replaced, if any. */
export function getLegacyEnvName(name: string): string | undefined {
  return OLD_NAME_FOR[name]
}

/**
 * Read a setting by its Maximo name, falling back to the name it replaced.
 * A Maximo name that is set, even to an empty string, wins.
 */
export function getEnv(name: string, env: Env = process.env): string | undefined {
  const value = env[name]
  if (value !== undefined) return value
  const oldName = OLD_NAME_FOR[name]
  return oldName === undefined ? undefined : env[oldName]
}

export type LegacyEnvInUse = { name: string; replacement: string }

/** Old names set in env that deserve a notice, sorted. */
export function getLegacyEnvInUse(env: Env = process.env): LegacyEnvInUse[] {
  return Object.keys(LEGACY_ENV_RENAMES)
    .filter(name => env[name] !== undefined && !SET_BY_OTHER_PROGRAMS.has(name))
    .sort()
    .map(name => ({ name, replacement: LEGACY_ENV_RENAMES[name]! }))
}

/** The one-line notice, or null when there's nothing to say. */
export function formatLegacyEnvNotice(inUse: readonly LegacyEnvInUse[]): string | null {
  if (inUse.length === 0) return null
  const pairs = inUse.map(({ name, replacement }) => `${name} -> ${replacement}`).join(', ')
  const one = inUse.length === 1
  return `Maximo Syntax: ${one ? 'an older setting name is' : 'older setting names are'} set and still ${one ? 'works' : 'work'}, but ${one ? 'it' : 'they'} will be removed in a later version. Rename: ${pairs}.`
}

/**
 * Print the notice once. It is shown at most once per run and, because the
 * CLI marks it shown in its environment, not again by the agents and
 * commands it starts. Returns whether it printed.
 */
export function warnLegacyEnvOnce(
  env: Env = process.env,
  write: (line: string) => void = line => {
    process.stderr.write(line)
  },
): boolean {
  if (env[LEGACY_ENV_NOTICE_SHOWN] === '1') return false
  const line = formatLegacyEnvNotice(getLegacyEnvInUse(env))
  if (!line) return false
  env[LEGACY_ENV_NOTICE_SHOWN] = '1'
  try {
    write(`${line}\n`)
  } catch {
    // A closed stderr must never stop the CLI.
  }
  return true
}
