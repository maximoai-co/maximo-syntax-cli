/**
 * C11: a catalog of the environment variables Maximo Syntax reads, grouped,
 * so `maximo config doctor` and docs/environment.md can explain them.
 *
 * The list of names (ENV_NAMES) is generated from the source by
 * scripts/env-catalog.ts, and a unit test fails if it falls behind, so a new
 * variable can't go undocumented. Descriptions here are hand-written for the
 * variables people set most; the rest are grouped by name.
 */
import { LEGACY_ENV_RENAMES } from '../envAliases.js'
import { ENV_NAMES, ENV_READ_IN } from './envCatalog.generated.js'

export { ENV_NAMES, ENV_READ_IN }

export type EnvGroup =
  | 'Provider and model'
  | 'Network and timeouts'
  | 'Privacy and telemetry'
  | 'Updates'
  | 'Terminal and display'
  | 'Tools and shell'
  | 'Agents and tasks'
  | 'MCP and plugins'
  | 'Memory and context'
  | 'Debugging'
  | 'Cloud providers'
  | 'Other'

export const ENV_GROUP_ORDER: EnvGroup[] = [
  'Provider and model',
  'Cloud providers',
  'Network and timeouts',
  'Privacy and telemetry',
  'Updates',
  'Terminal and display',
  'Tools and shell',
  'Agents and tasks',
  'MCP and plugins',
  'Memory and context',
  'Debugging',
  'Other',
]

// Ordered: the first rule that matches wins.
const GROUP_RULES: Array<[RegExp, EnvGroup]> = [
  [/^(AWS_|MAXIMO_SYNTAX_(BEDROCK|VERTEX|FOUNDRY)_|ANTHROPIC_BEDROCK|ANTHROPIC_VERTEX|ANTHROPIC_FOUNDRY|CLOUD_ML_|GOOGLE_|VERTEX_|AZURE_|MAXIMO_SYNTAX_USE_(BEDROCK|VERTEX|FOUNDRY)|MAXIMO_SYNTAX_SKIP_(BEDROCK|VERTEX|FOUNDRY))/, 'Cloud providers'],
  [/UPDATE|UPDATER/, 'Updates'],
  [/TELEMETRY|^OTEL_|ANALYTICS|METRICS|NONESSENTIAL|ERROR_REPORTING|FEEDBACK|SURVEY|SENTRY|DATADOG/, 'Privacy and telemetry'],
  [/TIMEOUT|PROXY|RETRY|RETRIES|_CA_|CERT|^NODE_EXTRA_CA|TLS|SSL|STREAM_IDLE/, 'Network and timeouts'],
  [/^(OPENAI_|GEMINI_|OLLAMA_|CODEX_|ANTHROPIC_)|MODEL|PROVIDER|BASE_URL|API_KEY|MAXIMO_SYNTAX_USE_|EFFORT|THINKING|MAX_OUTPUT_TOKENS/, 'Provider and model'],
  [/^MCP_|_MCP|PLUGIN|SKILL|MARKETPLACE/, 'MCP and plugins'],
  [/AGENT|TASK|TEAMMATE|SWARM|COORDINATOR|SUBAGENT|BACKGROUND/, 'Agents and tasks'],
  [/COMPACT|CONTEXT|MEMORY|HEAP|TRANSCRIPT|SESSION|HISTORY/, 'Memory and context'],
  [/BASH|SHELL|RIPGREP|GLOB|GREP|SANDBOX|TOOL|IMAGE|FILE_READ|SEARCH|GIT/, 'Tools and shell'],
  [/^TERM|COLOR|THEME|TMUX|SCROLL|MOUSE|KEYS|STDIN|RENDER|SPINNER|EARLY_INPUT|ALT_SCREEN|ACCESSIB|VIM|EDITOR|SYNTAX_HIGHLIGHT|TUI|INK/, 'Terminal and display'],
  [/DEBUG|PROFILE|TRACE|LOG|DIAG|INSPECT|SOURCEMAP|CRASH|CONTINUE_ON_ERROR|BENCH/, 'Debugging'],
]

export function getEnvGroup(name: string): EnvGroup {
  for (const [re, group] of GROUP_RULES) if (re.test(name)) return group
  return 'Other'
}

/** Hand-written descriptions for commonly set variables. */
export const ENV_DESCRIPTIONS: Record<string, string> = {
  MAXIMO_CONFIG_DIR: 'Folder for settings, sessions and history (default ~/.maximo).',
  MAXIMO_SYNTAX_USE_OPENAI: 'Use an OpenAI-compatible provider (with OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL).',
  MAXIMO_SYNTAX_USE_GEMINI: 'Use Google Gemini (with GEMINI_API_KEY).',
  MAXIMO_SYNTAX_USE_BEDROCK: 'Use Amazon Bedrock.',
  MAXIMO_SYNTAX_USE_VERTEX: 'Use Google Vertex AI.',
  MAXIMO_SYNTAX_USE_FOUNDRY: 'Use Microsoft Foundry.',
  OPENAI_API_KEY: 'API key for the OpenAI-compatible provider.',
  OPENAI_BASE_URL: 'Base URL of the OpenAI-compatible provider.',
  OPENAI_MODEL: 'Model name for the OpenAI-compatible provider.',
  GEMINI_API_KEY: 'API key for Google Gemini.',
  MAXIMO_SYNTAX_MODEL: 'Model to use, including for Bedrock, Vertex and Foundry.',
  MAXIMO_SYNTAX_BEDROCK_BASE_URL: 'Optional Bedrock gateway URL.',
  MAXIMO_SYNTAX_VERTEX_PROJECT_ID: 'Google Cloud project for Vertex AI.',
  MAXIMO_SYNTAX_FOUNDRY_RESOURCE: 'Azure AI Foundry resource name.',
  MAXIMO_SYNTAX_FOUNDRY_BASE_URL: 'Azure AI Foundry endpoint.',
  MAXIMO_SYNTAX_FOUNDRY_API_KEY: 'API key for Azure AI Foundry.',
  MAXIMO_SYNTAX_LEGACY_ENV_NOTICE_SHOWN: 'Set to 1 to hide the one-line migration notice for older settings.',
  MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC: 'Turn off update checks, telemetry, error reporting and other non-essential network calls.',
  DISABLE_AUTOUPDATER: 'Turn off update checks and installs.',
  DISABLE_TELEMETRY: 'Turn off usage telemetry.',
  MAXIMO_SYNTAX_AUTO_UPDATE_MODE: 'notify (default), on-start or background.',
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'Full URL for OTLP trace export (http/json); defaults to OTEL_EXPORTER_OTLP_ENDPOINT plus /v1/traces.',
  MAXIMO_SYNTAX_COORDINATOR_MODE: 'Older name for MAXIMO_SYNTAX_ORCHESTRATOR=1 (orchestrator mode); set for you when orchestrator mode is on.',
  MAXIMO_SYNTAX_ENABLE_TASKS: 'Offer the shared task list tools (TaskCreate, TaskList, TaskGet, TaskUpdate) in print mode too; turned on by orchestrator mode.',
  MAXIMO_SYNTAX_ORCHESTRATOR: 'Experimental orchestrator mode: plan on the shared task list, parallel workers in git worktrees, then a checker (1 on, 0 off). Setting: orchestratorMode. Flag: --orchestrator.',
  MAXIMO_SYNTAX_MAX_AGENT_DEPTH: 'How deep sub-agents may nest (default 1: only the main conversation starts agents; up to 5). Setting: maxAgentDepth.',
  MAXIMO_SYNTAX_OTHER_TOOL_AGENTS: 'Load agents from other supported agent directories too (default on; 0 turns it off). Setting: loadOtherToolAgents.',
  MAXIMO_SYNTAX_AGENT_TRACING: 'Export an OpenTelemetry span per sub-agent run, with model and tool spans nested under it (1 on, 0 off; default off). Needs MAXIMO_SYNTAX_ENABLE_TELEMETRY=1 and OTEL_TRACES_EXPORTER. Setting: agentTracing.',
  MAXIMO_SYNTAX_STREAM_AGENT_TEXT: 'Forward a sub-agent\'s text to the parent\'s output, and its streaming deltas with --include-partial-messages (1 on, 0 off; default off). Setting: agentStreamText.',
  MAXIMO_SYNTAX_AGENT_CONTINUATION: 'Let the model continue a finished sub-agent with SendMessage without agent teams (default on; 0 turns it off). Setting: agentContinuation.',
  MAXIMO_SYNTAX_AGENT_RESULT_FILE_THRESHOLD: 'Save sub-agent reports longer than this many characters to a file and hand back an excerpt and the path (default 20000; 0 turns it off). Setting: agentResultFileThreshold.',
  MAXIMO_API_KEY: 'Maximo API key for agents that name the maximo provider (maximo:<model>). Defaults to the saved Maximo sign-in.',
  MAXIMO_BASE_URL: 'Endpoint for the maximo provider in maximo:<model> (default https://api.maximoai.co/v1).',
  MAXIMO_SYNTAX_EXPLORE_PLAN_AGENTS: 'Turn the built-in read-only Explore and Plan sub-agents on (1) or off (0). Setting: explorePlanAgents.',
  MAXIMO_SYNTAX_CREW: 'Let sub-agents work in the background as a crew: they and the main session can see, read and message each other with the Crew tool (off by default).',
  MAXIMO_SYNTAX_CREW_APPROVAL: 'With the crew on, "ask" sends the host one crew_start request per group of sub-agents before they start.',
  MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS: 'Most sub-agents running at once (default 20; 0 means no cap). Setting: agentLimits.maxConcurrent.',
  MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS: 'Turn limit for sub-agents that set none (default 0, no limit). Setting: agentLimits.defaultMaxTurns.',
  MAXIMO_SYNTAX_AGENT_STUCK_CHECK: 'Pause a sub-agent that keeps repeating itself after two reminders, and tell the main agent why (default on; 0 turns it off). Setting: agentLimits.stuckCheck.',
  MAXIMO_SYNTAX_AGENT_TIMEOUT_MINUTES: 'Stop a sub-agent after this many minutes (off by default). Setting: agentLimits.timeoutMinutes.',
  MAXIMO_SYNTAX_AGENT_MAX_TOKENS: 'Stop a sub-agent after this many tokens (off by default). Setting: agentLimits.maxTokens.',
  MAXIMO_SYNTAX_AGENT_MAX_COST_USD: 'Stop a sub-agent once its estimated cost reaches this many US dollars (off by default). Setting: agentLimits.maxCostUSD.',
  MAXIMO_SYNTAX_AUTO_UPDATE_SCHEDULER: 'Set to 1 to let the OS scheduler install updates in the background.',
  MAXIMO_SYNTAX_ASYNC_CONFIG_WRITES: 'Set to 1 to save settings in the background (atomic replace).',
  MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE: 'Set to 1 to send large images unchanged.',
  MAXIMO_SYNTAX_RESIZE_PASTED_IMAGES: 'Set to 1 to also shrink large pasted images.',
  MAXIMO_SYNTAX_CONTINUE_ON_ERROR: 'Set to 1 to keep running after an unexpected error instead of exiting.',
  MAXIMO_SYNTAX_EARLY_INPUT: 'Set to 0 to stop capturing keystrokes typed before the UI is ready.',
  MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS: 'How long a model stream may stay silent before it is retried.',
  MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS: 'How long to wait for the first part of a model response.',
  MAXIMO_SYNTAX_DISABLE_STREAM_WATCHDOG: 'Set to 1 to turn off both stream time limits.',
  API_TIMEOUT_MS: 'Overall time limit for one model request.',
  HTTPS_PROXY: 'Proxy for outbound HTTPS requests.',
  HTTP_PROXY: 'Proxy for outbound HTTP requests.',
  NO_PROXY: 'Hosts that skip the proxy.',
  NODE_EXTRA_CA_CERTS: 'Extra CA certificates to trust.',
  DEBUG: 'Turn on debug logging.',
  BASH_DEFAULT_TIMEOUT_MS: 'Default time limit for shell commands.',
  BASH_MAX_TIMEOUT_MS: 'Largest time limit a shell command can ask for.',
  USE_BUILTIN_RIPGREP: 'Set to 0 to use the system ripgrep instead of the bundled one.',
}

/** Old prefixes from the projects this code came from. */
const LEGACY_PREFIXES: Array<[RegExp, string]> = [
  [/^OPENCLAUDE_/, 'MAXIMO_SYNTAX_'],
  [/^CLAUDE_CODE_/, 'MAXIMO_SYNTAX_'],
  [/^CLAUDE_/, 'MAXIMO_SYNTAX_'],
]

export type LegacyNotice = {
  name: string
  /** The Maximo name it maps to, when this version reads one. */
  replacement?: string
  /** Whether this version reads the old name at all. */
  stillRead: boolean
}

/**
 * Notices for set variables that use an older name: the renamed ones in
 * LEGACY_ENV_RENAMES (still read, see envAliases.ts) and anything else with
 * an older prefix. Notices only: nothing here changes behaviour.
 */
export function getLegacyEnvNotices(env: NodeJS.ProcessEnv, known: ReadonlySet<string> = new Set(ENV_NAMES)): LegacyNotice[] {
  const out: LegacyNotice[] = []
  for (const name of Object.keys(env).sort()) {
    if (env[name] === undefined) continue
    const renamed = LEGACY_ENV_RENAMES[name]
    if (renamed) {
      out.push({ name, replacement: renamed, stillRead: true })
      continue
    }
    const rule = LEGACY_PREFIXES.find(([re]) => re.test(name))
    if (!rule) continue
    const candidate = name.replace(rule[0], rule[1])
    out.push({
      name,
      replacement: known.has(candidate) ? candidate : undefined,
      stillRead: known.has(name),
    })
  }
  return out
}

/** Set MAXIMO_* variables this version never reads (often a typo). */
export function getUnknownMaximoEnv(env: NodeJS.ProcessEnv, known: ReadonlySet<string> = new Set(ENV_NAMES)): string[] {
  return Object.keys(env)
    .filter(n => env[n] !== undefined && /^MAXIMO_/.test(n) && !known.has(n))
    .sort()
}

const SECRET_RE = /(API_?KEY|_KEY$|^KEY$|PRIVATE_KEY|SECRET|PASSWORD|PASSWD|_TOKEN$|^TOKEN$|ACCESS_TOKEN|AUTH_TOKEN|OAUTH|CREDENTIAL|COOKIE|_PAT$)/i

/** A value safe to print: secrets hidden, long values shortened. */
export function displayEnvValue(name: string, value: string): string {
  if (SECRET_RE.test(name)) return value ? '(set, hidden)' : '(empty)'
  const oneLine = value.replace(/\s+/g, ' ')
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}...` : oneLine
}

export function isSecretName(name: string): boolean {
  return SECRET_RE.test(name)
}

/**
 * General OS variables that some code reads (HOME, PATH...). They are in the
 * catalog but aren't Maximo settings, so the doctor doesn't list them.
 */
export const GENERAL_ENV = new Set([
  'HOME', 'USERPROFILE', 'PATH', 'Path', 'PWD', 'OLDPWD', 'SHELL', 'TMPDIR', 'TEMP', 'TMP',
  'USER', 'USERNAME', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'SHLVL', 'HOSTNAME',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'XDG_CONFIG_HOME',
  'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'EDITOR', 'VISUAL', 'COLORTERM', 'TERM_PROGRAM',
])
