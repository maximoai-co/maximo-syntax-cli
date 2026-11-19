export const CODE_TOOL_NAME = 'Code'

export const DEFAULT_CODE_TIMEOUT_MS = 120_000
export const MAX_CODE_TIMEOUT_MS = 600_000

export const CODE_TOOL_PROMPT = `Run a JavaScript snippet that calls your tools as async functions, so many steps happen in one turn (Code Mode, programmatic tool calling). Use it when a task needs several tool calls whose intermediate output you don't need to read yourself: bulk or repeated edits, searching and filtering, checking many files, running tests and parsing the result, data wrangling, fan-out to sub-agents, multi-step browser flows. Only what the script prints and its last expression come back to you, which saves tokens and turns.

Available (all async, so await them):
- read(path, {offset, limit}) → file text (no line numbers); exists(path) → boolean
- write(path, text); edit(path, oldText, newText, {all: true}) → {path}. oldText may be a regex: edit(p, /fetchUser(\\w*)/g, "loadUser$1") replaces every match
- grep(pattern, {path, glob, type, ignoreCase, files, context, limit}) → files: true gives string[] of paths, otherwise matching lines as text
- glob(pattern, {path}) → string[]
- $\`cmd \${arg}\` → {stdout, stderr, exitCode, ok, text(), lines(), json()}. Interpolated values are shell-quoted. Throws on a non-zero exit unless you chain .nothrow(); also .timeout(ms) and .cwd(dir). Example: await $\`npm test\`.nothrow().text()
- tools.<Name>(input) or tool(name, input) → any tool you have, including MCP tools (tools.mcp__server__tool({...})) and deferred ones, without loading their schema first. After a dot, write any hyphen in a name as an underscore: tools.mcp__my_server__x for mcp__my-server__x, or tool('mcp__my-server__x', input). findTools(query) → [{name, description}]; describe(name) → its input schema. Returns the tool's text output (parsed when it is JSON).
- agent(prompt, {type, model, description}) → a sub-agent's final report; Promise.all runs several in parallel
- web.fetch(url, prompt), web.search(query); browser.<action>({...}) drives the browser: the Browser tool, or your one browser_<action> MCP tool when that is the browser you have (open, snapshot, click, type, ...)
- learn(lesson, {scope}) records a lesson for future sessions; store(key, value) / load(key) keep JSON values between Code calls (globalThis persists too)
- console.log / print for output; sleep(ms)

Rules:
- The last expression (or a top-level \`return x\`) is returned, objects as JSON. Return what matters (counts, the lines you need, a summary), not whole files.
- Every tool call goes through the normal permission checks and hooks. There is no require, process, fs, fetch or setTimeout: use the functions above.
- Runs up to timeout_ms (default ${DEFAULT_CODE_TIMEOUT_MS / 1000}s, max ${MAX_CODE_TIMEOUT_MS / 1000}s).
- For a single step, or when you must read the output before deciding the next step, call the tool directly instead.`
