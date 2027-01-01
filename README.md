<p align="center">
  <a href="https://maximoai.co/syntax">
    <img src="https://maximoai.co/maximo-syntax-cli-transparent.png" alt="Maximo Syntax CLI logo">
  </a>
</p>
<p align="center">Build, ship, and iterate from your terminal. Maximo Syntax CLI is a powerful AI-powered command-line interface that brings together advanced LLM integration with a lightning-fast developer experience.</p>
<p align="center">
  <a href="https://maximoai.co/syntax"><img alt="Website" src="https://img.shields.io/badge/Website-maximoai.co%2Fsyntax-021027?style=flat-square&logo=google-chrome&logoColor=white" /></a>
  <a href="https://github.com/maximoai-co/maximo-syntax-cli"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-maximoai--co%2Fmaximo--syntax--cli-021027?style=flat-square&logo=github&logoColor=white" /></a>
</p>

# Maximo Syntax CLI

**Maximo Syntax CLI** — The official command-line interface natively built for Maximo AI models. Optimized for high-fidelity code generation and agentic task orchestration.

Also compatible with any LLM via OpenAI, Gemini, or Ollama endpoints.

---

## Install

### Option A: npm (recommended)

```bash
npm install -g @maximoai/maximo-syntax-cli
```

### Option B: From source (requires Bun)

Use Bun 1.3.11 or newer for source builds on Windows. Older Bun versions such as 1.3.4 can fail with a large batch of unresolved module errors during `bun run build`.

```bash
git clone https://github.com/maximoai-co/maximo-syntax-cli.git
cd maximo-syntax-cli

# Install dependencies
bun install

# Build
bun run build

# Link globally (optional)
npm link
```

`bun run build` creates a production bundle suitable for packaging and keeps
auto-updates available by default. Use `bun run dev` for local development;
that command deliberately creates a development bundle and disables self-update
checks for the source checkout.

### Option C: Native single-file binary (optional)

A single executable that doesn't need Node. It starts about ten times faster
than the npm package (about 25 ms for `--version` instead of about 250 ms),
but the file is large (about 160 MB) because it carries its own runtime.
npm stays the recommended install.

Download the file for your system from the
[releases page](https://github.com/maximoai-co/maximo-syntax-cli/releases/latest)
(`maximo-syntax-linux-x64`, `-linux-arm64`, `-darwin-arm64`, `-darwin-x64` or
`-windows-x64.exe`), check it against its `.sha256` file, make it executable and
put it on your PATH, for example as `maximo`. To build one yourself:

```bash
bun install
bun run build:native        # dist/native/maximo-syntax-<os>-<arch>
node scripts/build-native.mjs --target bun-linux-arm64   # another platform
```

A native build doesn't update itself. It tells you when a new version is out,
and `maximo update` prints where to download it. Image resizing (see
[Image resizing](#image-resizing)) isn't available in the native build yet;
large images are sent unchanged. Builds that aren't signed may need
`xattr -d com.apple.quarantine <file>` on macOS.

---

## Usage

After installation, you can invoke the CLI using any of the following commands:

- `syntax`
- `maximo`
- `maximo-syntax`
- `maximo-syntax-cli`
- `maximo`

All five commands are equivalent and natively supported.

## What's new in 0.2.3

- **Prompt cache in usage**: on OpenAI-compatible providers (MyTabulon, OpenRouter, Maximo AI, Codex) the usage a turn reports now splits fresh input from tokens read from or written to the prompt cache, instead of counting the cache as fresh input. The cost shown is right, and apps reading `--output-format stream-json` get the real cache numbers.

## What's new in 0.2.2

- **Code Mode steps keep their pictures**: a step a script ran is reported with up to two of the pictures its tool returned (a screenshot, a design), so apps reading `--output-format stream-json` can show what the agent looked at, not just `[image]`. The script itself gets the same result as before.

## What's new in 0.2.1

- **Code Mode shows its steps**: each tool a script calls is now reported as it runs, the way a sub-agent's steps are (`--output-format stream-json` prints them with `parent_tool_use_id` set to the `Code` call). Apps that read the stream can show browser use, file edits and progress again, not one opaque `Code` call.
- **MCP tools with a hyphen in their name** can be called as `tools.mcp__my_server__tool(...)` (an underscore for the hyphen); `tool('mcp__my-server__tool', ...)` still works.
- **`browser.*` in Code Mode** uses your MCP server's `browser_<action>` tools when the built-in Browser tool is off.
- **`set_effort`**: a stream-json control request that changes the reasoning effort for the next messages of a running session.

## What's new in 0.2.0

- **Code Mode**: the `Code` tool lets the agent write a short script that calls its tools as functions (`read`, `edit`, `grep`, `` $`cmd` ``, `browser.*`, any MCP tool), so a ten-step chore is one round trip and only the result enters the context. Every call inside still goes through your permission rules and hooks.
- **Built-in Browser**: real Chrome over DevTools, with no extra download. Pages arrive as compact outlines with element refs, and each click or keystroke returns only what changed. It is always loaded, so a browser task starts at once.
- **Lessons**: when the agent finds what works after a failure, it records a one-line lesson with `Learn`. The best lessons go into future sessions, so the same mistake isn't paid for twice. Lessons work in any language.
- **Lean Context**: in long conversations, stale tool output (old snapshots, files read again, repeated commands) is swapped for one-line placeholders, but only when that saves more than the prompt-cache miss costs.
- **Leaner prompt**: the same rules in about half the fixed tokens per request (14.2K → 7.5K).
- **Fewer failed tool calls**: Maximo models get each tool's real list of required parameters, placeholder values such as `null` for an unused option no longer cost a round trip, and a failed command now shows its error output instead of only its exit code.
- **Faster, cheaper Maximo Atlas**: Atlas reasons at `low` effort unless you pick more (`/effort high`, `xhigh` or `max`), and the prompt cache now carries across sessions.

Live on Maximo Atlas 1.5, 0.2.0 finished the same real tasks at 56% lower cost and in 32% less time than 0.1.52. Benchmarks and how to reproduce them are in [`bench/`](bench/README.md). Everything can be switched off: `MAXIMO_SYNTAX_CODE_MODE=0`, `MAXIMO_SYNTAX_BROWSER=0`, `MAXIMO_SYNTAX_LESSONS=0`, `MAXIMO_SYNTAX_LEAN_CONTEXT=0`, `MAXIMO_SYNTAX_LEAN_PROMPT=0`.

## Scrolling (app-managed by default)

Interactive sessions use **fullscreen alt-screen scroll** by default (`displayMode:
auto`), the same approach as Grok Build: an in-app ScrollBox owns the wheel and
keyboard scroll, sticky follow only while you are pinned to the bottom, and
streaming output cannot yank the viewport while you read earlier turns.

- **Wheel / trackpad** — scroll the conversation; follow pauses automatically.
- **PgUp / PgDn** — page through the transcript from the prompt.
- **End / jump-to-bottom pill** — resume follow of new output.
- **Wheel past the bottom** — also re-enables follow.

Prefer native terminal scrollback instead? Set Display mode to `inline` in
`/config`, or `export MAXIMO_SYNTAX_NO_FLICKER=0`.

## Prompt mouse controls

The prompt supports terminal-native mouse editing in both inline and
fullscreen layouts:

- Click anywhere in the prompt to place the caret, including wrapped and
  multiline input.
- Drag to select text. Double-click selects a word; triple-click selects the
  logical line.
- Selected text is copied on mouse-up by default and stays highlighted. The
  selection can also be replaced by typing, deleted with Backspace/Delete, or
  copied/cut with the usual `Ctrl/Cmd-C` and `Ctrl/Cmd-X` shortcuts.
- Click a visible slash-command or file suggestion to accept that row
  immediately. Keyboard navigation remains available.

```bash
# Keep the prompt from enabling mouse reporting.
export MAXIMO_SYNTAX_DISABLE_MOUSE=1

# In fullscreen, keep wheel scrolling but disable prompt click/drag actions.
export MAXIMO_SYNTAX_DISABLE_MOUSE_CLICKS=1

# Keep the terminal's native caret visible for screen readers and magnifiers.
export MAXIMO_SYNTAX_ACCESSIBILITY=1
```

The `copyOnSelect` setting can be changed from the configuration screen. OSC
52 and the local clipboard utility are used where available, with terminal
mouse tracking restored automatically after fullscreen overlays, resize, or
terminal suspend/resume.

## Interactive TUI controls

The command palette searches live actions, slash commands, and skills. Open it
with `Ctrl+P` in most terminals. In VS Code's integrated terminal, where
`Ctrl+P` belongs to the editor, use the chord `Ctrl+X`, then `P`. The active
shortcut is shown contextually in the prompt footer and can be changed under
`/config` with the terminal shortcut profile.

Prompt editing includes attachment-aware undo and redo. Use `Ctrl+_` to undo
and `Ctrl+Y` to redo. Images and large pasted-text references behave as atomic
chips: navigation snaps to chip boundaries, deleting a selected chip removes
the matching content, and undo/redo restores the text, caret, and attachment
state together.

While prompts are queued, open the interactive queue with `Ctrl+Q` (`Ctrl+X`,
then `Q` in VS Code). The pane supports:

- `Enter` to move an editable queued prompt back into the editor.
- `N` to prioritize it for immediate sending.
- `D` or Delete to remove it.
- `Ctrl+Up` / `Ctrl+Down` to reorder it.
- Typing to filter the queue.

Open the detailed transcript with `Ctrl+O`. Scrollback supports mouse-wheel
and keyboard scrolling, `/` incremental search, `N`/`Shift+N` match navigation,
text selection and copy, and automatic follow while pinned to the bottom.
Manual scrolling pauses follow; returning to the bottom resumes it. Press
`Shift+Up` or click a message to focus it, then use Up/Down or `J`/`K` to move
between turns, Enter to fold or expand supported rows, `C` to copy, `R` for
raw view, and Escape to return. Press `[` to dump the complete expanded
transcript into native terminal scrollback, or `V` to open it in `$VISUAL` or
`$EDITOR`.

`/config` also exposes display mode (`auto` = fullscreen scroll by default;
`inline` = native terminal scrollback; `fullscreen` / `compact` force the
alt-screen layout), UI density, prompt border style, reduced motion, contextual
shortcut hints, and response-completion notifications. Notifications can be
limited to times when the terminal is unfocused.

## Sub-agents

### Results

Every sub-agent result says how the run ended: `completed`, `partial_max_turns`
(it stopped at its turn limit; the text is its work so far and it can be
continued), `partial_stuck` (it was paused for going in circles, see below),
`error` (it failed after producing some output) or `cancelled`.
Results also carry the number of turns, the total tokens used over the whole
run and an estimated cost. The main agent sees a short status line when a run
didn't finish normally; apps reading `--output-format stream-json` get the
fields `outcome`, `turns`, `maxTurns`, `totalUsage` and `costUSD` on the
tool result. A run stopped by a budget (below) is `partial_budget` and its
`budgetStop` field says which one.

### Agents from other tools

Agent files in `.agents/agents` and `.claude/agents` (in the project, up to
the repository root, and in your home folder) are loaded alongside
`.maximo/agents` and read the same way. Maximo's own agents always win a name:
if another folder has an agent with the same name, it is still available as
`claude:<name>` or `agents:<name>`. Between the other folders, `.agents` comes
before `.claude`. Turn this off with `"loadOtherToolAgents": false` or
`MAXIMO_SYNTAX_OTHER_TOOL_AGENTS=0`.

### Checking agent files

When an agent file has a value Maximo can't use (for example `maxTurns: zero`),
names a tool that doesn't exist, has an empty prompt or can't be loaded at
all, you now see it: a notice in the terminal, or one `Warning: agent file …`
line on stderr in print mode. Each file is reported once per session, and the
agent still runs with the bad values left out. `maximo agents doctor` lists
every problem, plus agents not used because another has the same name; it
exits with 1 when there are problems, and `--json` prints the report as JSON.
Tools from MCP servers aren't checked, because the servers may not be
connected yet.

### Built-in Explore and Plan agents

Two read-only helpers can be turned on: **Explore** searches the code and
reports back, and **Plan** designs an approach. They keep long searches out of
the main conversation and can't edit files. They're off by default while
they're checked on Maximo's own models; turn them on with
`"explorePlanAgents": true` in settings or `MAXIMO_SYNTAX_EXPLORE_PLAN_AGENTS=1`.
They use the main model. With them on, plan mode uses its five-phase workflow
(explore, design, review, write, approve); with them off it reads the code
directly.

### Models per agent

An agent uses the main model unless its file sets `model`. To send one agent to
a different provider, name the provider with the model:

```yaml
---
name: searcher
description: Fast local code search
model: ollama:qwen2.5-coder
tools: Glob, Grep, Read
---
```

Built-in providers are `maximo` (`MAXIMO_API_KEY`, or your Maximo sign-in),
`ollama` (`OLLAMA_BASE_URL`, default `http://localhost:11434/v1`), `openrouter`
(`OPENROUTER_API_KEY`) and `gemini` (`GEMINI_API_KEY`). Add others in settings:

```json
"modelProviders": {
  "work": { "baseURL": "https://llm.example.com/v1", "apiKeyEnv": "WORK_LLM_KEY" }
}
```

Each provider gets only its own key, never the main one. A model name that has
its own colon, like `qwen2.5:7b`, is sent to the main endpoint as it is; only a
known provider name before the first colon picks another endpoint. When the
main provider has no model catalog, any model name is accepted. An
`availableModels` list in settings still applies, with the full
`provider:model` name.

### Thinking

Sub-agents run with thinking off, to keep them fast and cheap. A planning or
review agent can turn it on with `thinking: true` in its file, or with a
token budget such as `thinking: 12000`. The main agent can also pass
`thinking: true` or `false` on a single Agent call, which wins over the file.
With `true`, the budget follows the agent's effort (`low` 4,000 tokens,
`medium` 10,000, `high` 20,000, `max` 32,000; 10,000 otherwise), and models
with adaptive thinking choose their own depth. This applies to models with
built-in thinking; Maximo's models and other OpenAI-compatible ones reason
through the effort level, which works for sub-agents as before.

### Agents that start agents

By default only the main conversation starts agents. Set `"maxAgentDepth": 2`
(or `MAXIMO_SYNTAX_MAX_AGENT_DEPTH=2`) to let those agents start one more
level, and so on up to 5. An agent at the limit doesn't get the Agent tool,
even if its file lists it. An agent can name the types it may start, such as
`tools: Glob, Read, Agent(helper, tester)`; with plain `Agent` it may start any
type. Every level adds cost, so keep budgets (`maxTokens`, `maxCostUSD`) on
agents that delegate.

### Orchestrator mode (experimental)

Start with `--orchestrator` (or set `"orchestratorMode": true`, or
`MAXIMO_SYNTAX_ORCHESTRATOR=1`) and the main agent stops doing the work
itself. It writes a plan on the shared task list, sends `worker` agents off
in parallel (implementation workers each get their own git worktree and
branch), merges their branches, and has a `checker` agent, which can't edit
files, verify the result before it reports back. Workers run in the
background and their results come back as they finish. Your own agents
stay available. It uses noticeably more tokens than a normal session and
suits large tasks that split into independent parts; work where every step
depends on the last fits it less well. Measure it on your tasks with the
multi-agent evals before relying on it.

### Long results

When a sub-agent's report is longer than 20,000 characters, the whole report is
saved in the session's temp folder and the parent gets its start, its end and
the file's path. The parent reads the file when it needs the rest. Set
`"agentResultFileThreshold"` (characters) or
`MAXIMO_SYNTAX_AGENT_RESULT_FILE_THRESHOLD`; `0` always returns the whole text.

### Continuing an agent

The model can send a finished sub-agent a follow-up with SendMessage, using the
agentId from its result; the agent picks up with its full context. This works
without agent teams. Turn it off with `"agentContinuation": false` or
`MAXIMO_SYNTAX_AGENT_CONTINUATION=0`; results then say to start a new agent.

### A crew (for apps that run the CLI)

With `MAXIMO_SYNTAX_CREW=1` the agents the main session starts run in the
background, at the same time, each under a short name. The main session stays
free to talk, and everyone can work together through the `Crew` tool:

| Action | What it does |
| --- | --- |
| `list` | Who is working, on what, with which model and effort |
| `read` | What an agent, or `main`, has done so far, or its result |
| `message` | Sends words to one agent, `main` or `all`; read at the next step |
| `note`, `notes` | Short facts everyone can read |
| `wait` | An agent pauses for a reply, or for another to finish |

Results of one group reach the main session together, so it wakes once.
`Crew` with `message` gives a finished agent more work; it keeps its context,
model and effort.

On `--output-format stream-json` every step is a `{"type":"system","subtype":"crew"}`
line with an `event`: `start`, `step`, `step_done`, `text`, `message`, `note` or
`end`. With `--input-format stream-json` an app can send these control requests:

- `{"subtype":"crew_message","to":"pricing","text":"..."}`: the user's words to one agent, or `all`
- `{"subtype":"stop_task","task_id":"<id from start>"}`: stop one agent
- `{"subtype":"set_crew","approval":"ask"|"off"}`: whether to ask before agents start

With `MAXIMO_SYNTAX_CREW_APPROVAL=ask` (or `set_crew`) the CLI sends one
`crew_start` control request per group, listing each agent's name, title, model
and effort. Answer `{"behavior":"allow"}`, add `model` or `effort` to change
them all, or `{"behavior":"deny","message":"..."}` to have the main session do
the work itself.

### What each agent did

- **Cost per agent:** `/cost` adds a "Usage by agent" block (main and each
  agent name, with runs, tokens, tool calls and cost), and the stream-json
  `result` carries the same numbers as `agentUsage` whenever a sub-agent ran.
- **Traces:** with `"agentTracing": true` (or `MAXIMO_SYNTAX_AGENT_TRACING=1`)
  and telemetry export on, each sub-agent run becomes an `invoke_agent <name>`
  span with the OpenTelemetry GenAI attributes (agent name and id, model,
  tokens) plus `maximo.agent.cost_usd`, `maximo.agent.tool_uses` and
  `maximo.agent.outcome`. Its model requests and tool calls nest under it.

  ```sh
  MAXIMO_SYNTAX_ENABLE_TELEMETRY=1 MAXIMO_SYNTAX_AGENT_TRACING=1 \
  OTEL_TRACES_EXPORTER=otlp OTEL_EXPORTER_OTLP_PROTOCOL=http/json \
  OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 maximo
  ```

- **Streaming an agent's text:** with `"agentStreamText": true` (or
  `MAXIMO_SYNTAX_STREAM_AGENT_TEXT=1`) a foreground agent's text messages reach
  the parent's output too, and with `-p --include-partial-messages` its
  deltas arrive as `stream_event` lines carrying the Agent call's
  `parent_tool_use_id`.

All three tracing and streaming options are off by default.

### Limits

Sub-agents have no turn limit: a number of steps can't tell a long job from a
stuck one. Instead, an agent that goes in circles is paused. Its steps count as
going nowhere only when they repeat a call and get the same answer, or read
files again without a single new line. Anything new, or any change, starts the
count again, and waiting never counts. The agent is reminded twice; after 12
repeats or 24 re-reads in a row the run ends with its work so far
(`partial_stuck`), and the main agent is told what it kept doing and can
continue it. `"stuckCheck": false` or `MAXIMO_SYNTAX_AGENT_STUCK_CHECK=0` turns
this off.

These limits can be set too:

| Limit | Default | Setting (`agentLimits.*`) | Variable |
| --- | --- | --- | --- |
| Sub-agents running at once | 20 (`0` = no cap) | `maxConcurrent` | `MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS` |
| Turns, for agents that set none | none (`0`) | `defaultMaxTurns` | `MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS` |
| Pause an agent that goes in circles | on | `stuckCheck` | `MAXIMO_SYNTAX_AGENT_STUCK_CHECK` |
| Time per agent | off | `timeoutMinutes` | `MAXIMO_SYNTAX_AGENT_TIMEOUT_MINUTES` |
| Tokens per agent | off | `maxTokens` | `MAXIMO_SYNTAX_AGENT_MAX_TOKENS` |
| Estimated cost per agent (USD) | off | `maxCostUSD` | `MAXIMO_SYNTAX_AGENT_MAX_COST_USD` |

```json
{ "agentLimits": { "maxConcurrent": 8, "maxCostUSD": 0.5 } }
```

- The cap counts foreground, background and Code Mode sub-agents together.
  Extra agents wait for a free slot. A sub-agent started by another sub-agent
  doesn't take a slot, so a parent can always wait for its own child.
- An agent file can set its own `maxTurns`, `timeoutMinutes`, `maxTokens` and
  `maxCostUSD` in its frontmatter; these win over the settings. A variable wins
  over the setting.
- Budgets are checked after each step. A step that asked for tools finishes
  first, then the agent stops and returns its work so far.
- When a Code Mode script ends or times out, sub-agents and other calls it
  started without waiting for them are stopped. Background agents are not.

### Permissions

A sub-agent never gets more power than the agent that started it. An agent
file's `permissionMode` can narrow the parent's mode (for example `plan` for a
read-only agent) but not widen it: an agent asking for `bypassPermissions`
while you're in `default` mode runs in `default` mode, and one asking for
`acceptEdits` while you're in `plan` mode stays in `plan`. When you're already
in `acceptEdits`, `auto` or `bypassPermissions`, your mode applies to the
agent. Tools left out with `--tools` stay out for sub-agents too.

## Skills and cross-CLI compatibility

Maximo Syntax reads the shared `SKILL.md` format and normalizes skills from
Maximo, Agent Skills, Codex, Claude Code, Gemini CLI/Antigravity, Grok CLI, and
OpenCode layouts. Existing native Maximo roots keep their normal precedence;
provider-qualified aliases (for example `claude:review`) keep same-named skills
addressable.

Supported project roots are:

- `.maximo/skills/`
- `.agents/skills/`
- `.claude/skills/`
- `.gemini/skills/`
- `.grok/skills/`
- `.opencode/skills/`

The same provider roots are checked in their documented user locations, such
as `~/.agents/skills/`, Codex's `~/.codex/skills/` (or `$CODEX_HOME/skills/`),
`~/.claude/skills/`, `~/.gemini/skills/`, `~/.grok/skills/`,
`~/.config/opencode/skills/`, and the Antigravity Gemini skill roots.

In the TUI:

- Type `/skill-name` or `/skill-name arguments` to invoke a skill directly.
- Type `$skill-name` inside a normal prompt to explicitly guide Maximo to load
  that known skill before handling the rest of the prompt. Unknown `$words` and
  shell variables such as `$HOME` remain ordinary text.
- Run `/skills` to open the picker. Select a skill to insert its `/command`, or
  select the creator.
- Run `/skills create` or `/skill-creator` to create a reusable skill.
  `/create-skill` and the legacy `/skillify` names remain aliases.
- Run `/skills reload` after external changes. `/skills info <name>`,
  `/skills use <name>`, `/skills link <path> [--scope user|workspace]`, and the
  session-only `enable`/`disable` helpers are also available.

Skills use a directory containing `SKILL.md`, for example:

```text
.agents/skills/release-notes/SKILL.md
```

The recommended portable frontmatter includes `name` and `description`; Maximo
also supports compatible fields such as `allowed-tools`, `when_to_use`,
`argument-hint`, `arguments`, `context`, `user-invocable`, and
`disable-model-invocation`.

---

## Login

Maximo Syntax CLI supports several ways to sign in. Run the login flow and pick the option that matches your setup:

```bash
maximo login
```

| Option | What it is | Notes |
|--------|------------|-------|
| **Maximo AI account** | First-party Maximo AI subscription/pro API key | Default provider; routes through `https://api.maximoai.co/v1`. |
| **MyTabulon Coding Plan** | MyTabulon platform API key (`mtb_live_…`) | Sign in via browser OAuth or paste a `mtb_live_` key. |
| **Cencori** | Cencori OpenAI-compatible API key (`csk_…`) | Cencori is OpenAI-compatible, so chat and models go through `https://api.cencori.com/v1`. Paste your `csk_` key at the prompt — the key is saved to your global config and used for all API calls. |
| **OpenRouter** | OpenRouter API key | Uses `https://openrouter.ai/api/v1/chat/completions` and loads models from `https://openrouter.ai/api/v1/models`. |
| **OpenCode** | OpenCode Zen or Go API key | Choose Zen or Go, then use the corresponding Chat Completions endpoint and model catalog from `https://opencode.ai/zen/v1` or `https://opencode.ai/zen/go/v1`. |
| **3rd-party platform** | OpenAI, Gemini, Bedrock, Ollama, and more | Set the relevant environment variables and restart. See [Alternative Providers](#alternative-providers). |

To switch providers (e.g. to Cencori) at any time, run `maximo login` again and choose the provider you want.

---

## Keeping Maximo Syntax up to date

Maximo Syntax installs via npm, so updating is just reinstalling the latest published version:

```bash
npm install -g @maximoai/maximo-syntax-cli
```

You can also update right from inside the CLI:

```bash
/update
```

`/update` installs the newest version on your release channel (`latest` unless you chose `next`, see below) with npm and tells you to restart the CLI once it finishes. Native builds and OS-package-manager installs are left to their own update channels.

### Automatic updates

By default Maximo Syntax checks for a newer release and tells you about it ("Update available"), but doesn't install anything by itself. Choose another mode in `~/.maximo/settings.json` or with an environment variable:

| `autoUpdateMode` | What happens |
|---|---|
| `notify` (default) | Tells you an update is ready. Install it with `maximo update` or `/update`. |
| `on-start` | Installs an update when a session starts, never in the middle of one. The new version runs from the next launch. |
| `background` | The old behaviour: installs as soon as a check finds an update, including during a session. |

- `MAXIMO_SYNTAX_AUTO_UPDATE_MODE=on-start` (or `notify`, `background`) overrides the setting.
- `autoUpdatesChannel` picks the release channel: `latest` (default), `stable` (held back until a release has proven itself) or `next` (pre-releases).
- The daily background check that runs when the CLI is closed (launchd, cron or Task Scheduler) is off unless you set `"autoUpdateScheduler": true` or `MAXIMO_SYNTAX_AUTO_UPDATE_SCHEDULER=1`. If an earlier version registered it, it's removed on the next start.
- Critical security releases still install in every mode.
- `DISABLE_AUTOUPDATER=1` turns all of this off.

Maximo controls rollouts through its own npm releases: each channel is an npm dist-tag (`latest`, `stable`, `next`), and a release can carry a `maximoUpdate` field in its `package.json` with `rolloutPercent`, `maxVersion` (hold everyone at or below this version), `maxVersionMessage`, `securityMinVersion` and `securityCutoffDate`.

---

## Permission modes (auto & always-approve)

Maximo Syntax can run with fewer (or no) permission prompts. There are **two different modes**:

| Mode | How to enable | Classifier? | Notes |
|------|---------------|-------------|--------|
| **Default (ask)** | *(default)* | No | Prompts for risky tools; read-only work is free |
| **Accept edits** | Shift+Tab | No | File edits in the project without prompts |
| **Plan** | `/plan` or Shift+Tab | No | Read-only planning until you approve |
| **Auto (classifier)** | `/auto` → pick **Auto · classifier**, or `--permission-mode auto` | **Yes** | Safe tools run; risky ones are classified first. Footer: `◎ auto · classifier on` |
| **Always-approve (YOLO)** | `/auto` → pick **Always-approve**, or `/yolo`, `--always-approve`, `--yolo` | **No** | Almost no prompts — **sandbox/VM recommended**. Footer: `⚠ always-approve · no classifier on` |

**In the TUI, run `/auto`** and choose which version you want (classifier, always-approve, or off). Aliases `/yolo` and `/always-approve` open the same picker. The prompt footer and Shift+Tab toast show the active mode; `/status` lists it too.

### Classifier auto mode

- Available when you are logged in via **Maximo AI** or **MyTabulon**.
- Uses **Maximo Decisions 1** for one request containing a direct yes/no permission question and a policy-category question with your connected account. Your selected coding model handles the main task. Decisions is available on every MyTabulon Coding Plan tier, including Free.
- Automatically approves only clear policy permission (at least 95% yes probability plus an allowed category). Category confidence alone does not measure permission. Uncertain results show a manual approval prompt when interactive approval is available; headless runs resolve on their own — allowed-category actions auto-approve, everything else is denied — so fully automatic runs never stall waiting for a human. Prohibited actions remain blocked, and refusals, timeouts, and API errors never grant permission.
- Legacy classifier overrides remain available through `MAXIMO_SYNTAX_AUTO_MODE_MODEL` / `MAXIMO_AUTO_MODE_MODEL`.
- **Warning:** each classified tool call is an extra API request and **consumes additional usage-pool quota** beyond the main agent.
- Deny rules and hooks still apply. Prefer a sandbox for long unattended runs.

```bash
maximo --permission-mode auto
# or in the TUI:
/auto
```

### Always-approve (no classifier)

```bash
maximo --always-approve
maximo --yolo
# or in the TUI:
/always-approve
/yolo
```

Deny rules and PreToolUse hooks still apply. There is **no** safety classifier — only use this when you trust the environment.

---

## Images: paste and drag-and-drop

You can attach images to a prompt by **copy-paste** or by **dragging and dropping** a file into the terminal — both work the same way:

- Pasted images are read from the clipboard and attached inline.
- Dragged images are resolved from the dropped file path (including basename-only drops from common folders like `~/Documents`, `~/Desktop`, `~/Pictures`, and iCloud Drive).

In both cases the image is previewed with a `[Image #N]` reference before you send, and the original bytes are preserved (no silent resize or recompress). Up to 10 images can be attached per prompt.

### Image resizing

Images that Maximo Syntax reads itself (the Read tool, screenshots, MCP tool results) are shrunk to at most 2000×2000 pixels before they are sent, which makes requests smaller and cheaper. This uses the optional [`sharp`](https://www.npmjs.com/package/sharp) package, which npm installs with Maximo Syntax where it's supported. If `sharp` isn't installed or can't load, images are sent unchanged, as in earlier versions.

- `MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE=1` turns resizing off.
- `MAXIMO_SYNTAX_RESIZE_PASTED_IMAGES=1` also shrinks oversized pasted and dropped images. Without it they're sent byte for byte.

---

## Quick Start

### 1. Set up Maximo AI (Recommended)

Maximo Syntax CLI uses Maximo AI as the default provider. Get your API key from [Maximo AI](https://maximoai.co/platform) and set the following environment variables:

```bash
export MAXIMO_SYNTAX_USE_OPENAI=1
export OPENAI_API_KEY=your-maximo-api-key
export OPENAI_BASE_URL=https://api.maximoai.co/v1
export OPENAI_MODEL=maximo-pandora-3.7-nano
```

Or create a `.env` file in your project directory:

```
MAXIMO_SYNTAX_USE_OPENAI=1
OPENAI_API_KEY=your-maximo-api-key
OPENAI_BASE_URL=https://api.maximoai.co/v1
OPENAI_MODEL=maximo-pandora-3.7-nano
```

### 2. Run Maximo Syntax CLI

```bash
maximo
```

---

## Alternative Providers

### OpenAI / Any OpenAI-compatible provider (GPT-4o, DeepSeek, Ollama, Groq)

```bash
export MAXIMO_SYNTAX_USE_OPENAI=1
export OPENAI_API_KEY=sk-...
export OPENAI_MODEL=gpt-4o
```

### Google Gemini (free key at https://aistudio.google.com/apikey)

```bash
export MAXIMO_SYNTAX_USE_GEMINI=1
export GEMINI_API_KEY=your-key
```

### Amazon Bedrock

Uses your normal AWS credentials (profile, environment or SSO).

```bash
export MAXIMO_SYNTAX_USE_BEDROCK=1
export AWS_REGION=us-east-1          # or AWS_DEFAULT_REGION
export MAXIMO_SYNTAX_MODEL=your-bedrock-model-id
# Optional: AWS_BEARER_TOKEN_BEDROCK for an API key, ANTHROPIC_BEDROCK_BASE_URL for a gateway
```

### Microsoft Foundry

```bash
export MAXIMO_SYNTAX_USE_FOUNDRY=1
export ANTHROPIC_FOUNDRY_RESOURCE=my-resource   # or ANTHROPIC_FOUNDRY_BASE_URL
export ANTHROPIC_FOUNDRY_API_KEY=your-key       # leave unset to use Azure sign-in
export MAXIMO_SYNTAX_MODEL=your-deployment
```

### Vertex AI

Uses your normal Google Cloud credentials (`gcloud auth application-default login`).

```bash
export MAXIMO_SYNTAX_USE_VERTEX=1
export ANTHROPIC_VERTEX_PROJECT_ID=your-gcp-project
export CLOUD_ML_REGION=us-east5
export MAXIMO_SYNTAX_MODEL=your-vertex-model-id
```

All the variables for each provider are in
[docs/environment.md](docs/environment.md#cloud-providers).

### Older variable names

Some settings used the names of the projects Maximo Syntax came from. They now
have `MAXIMO_SYNTAX_` names, for example `ANTHROPIC_MODEL` is
`MAXIMO_SYNTAX_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL` is
`MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL` and `CLAUDE_REPL_MODE` is
`MAXIMO_SYNTAX_REPL`. The old names still work, and Maximo Syntax prints one
line on stderr naming the new ones when it sees them; set
`MAXIMO_SYNTAX_LEGACY_ENV_NOTICE_SHOWN=1` to hide it. `maximo config doctor`
lists every old name you have set. `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
`ANTHROPIC_BASE_URL` and the `ANTHROPIC_BEDROCK_`, `ANTHROPIC_VERTEX_` and
`ANTHROPIC_FOUNDRY_` names are the standard ones for those SDKs and keep their
names. `bun run profile:init` now saves `.maximo-profile.json`; an older
`.openclaude-profile.json` is still read.


---

## Documentation

- [Maximo AI Documentation](https://maximoai.co/syntax)
- [GitHub Repository](https://github.com/maximoai-co/maximo-syntax-cli)
- [Environment variables](docs/environment.md)
- [Changelog](./CHANGELOG.md)

---

## Privacy and telemetry

Maximo Syntax sends no usage data by default, and it never sends your sign-in token or API key with usage data. Runtime flags use values built into the CLI, so no outside server changes how it behaves.

If you run your own collector, you can opt in by setting these in your shell or in the `env` block of `settings.json`:

| Variable | What it does |
| --- | --- |
| `MAXIMO_SYNTAX_TELEMETRY_ENDPOINT` | URL that receives usage event batches |
| `MAXIMO_SYNTAX_METRICS_ENDPOINT` | URL that receives usage metrics (tokens, cost, sessions) |
| `MAXIMO_SYNTAX_FLAG_OVERRIDES` | JSON object that overrides individual flags for one run |

`DISABLE_TELEMETRY=1` or `MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC=1` turns all of these off, even when they are set.

## Timeouts

A model stream that stops sending is dropped after 90 seconds of silence (5 minutes while waiting for the first token), and the request is retried without streaming. A `Retry-After` from the server is honoured up to 5 minutes. MCP tool calls time out after 10 minutes.

| Variable | Default | What it does |
| --- | --- | --- |
| `MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS` | `90000` | Silence allowed between stream chunks |
| `MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS` | `300000` | Wait for the first chunk |
| `MAXIMO_SYNTAX_DISABLE_STREAM_WATCHDOG` | unset | Set to `1` to turn the stream watchdog off |
| `MAXIMO_SYNTAX_MAX_RETRY_AFTER_MS` | `300000` | Longest `Retry-After` wait honoured |
| `MCP_TOOL_TIMEOUT` | `600000` | MCP tool call timeout |

The old names `CLAUDE_ENABLE_STREAM_WATCHDOG` and `CLAUDE_STREAM_IDLE_TIMEOUT_MS` still work.

## Memory

Long sessions can use a lot of memory. When Node's default heap ceiling is small (often about 2 GB), the `maximo-syntax` command restarts Node once with a bigger heap for itself: 6 GB, or half your machine's memory if that is less. Commands you run from the CLI, MCP servers and other child processes are not affected.

- `MAXIMO_SYNTAX_HEAP_MB=<n>` asks for a different size; `0` turns the restart off.
- A `--max-old-space-size` you set in `NODE_OPTIONS` always wins.

## Checking your settings

`maximo config doctor` shows which settings files are in use, each effective
setting and the file it comes from, the environment variables you've set that
Maximo Syntax reads, and notices for older names (`CLAUDE_*`, `OPENCLAUDE_*`)
or names this version doesn't read, which are often typos. It only reads;
nothing is changed. Add `--json` for a machine-readable report. Secrets such as
API keys are never printed.

`maximo config schema` prints the JSON schema for `settings.json`, which is
also in [docs/settings.schema.json](docs/settings.schema.json). Every
environment variable, grouped by what it affects, is listed in
[docs/environment.md](docs/environment.md).

## Settings saves

Maximo Syntax saves its settings file (`~/.maximo.json`) with a file lock and a synchronous write. On slow disks, network home folders or Windows with antivirus this can make the screen stutter. Set `MAXIMO_SYNTAX_ASYNC_CONFIG_WRITES=1` to save in the background instead: a change takes effect at once, changes made close together are written as one, the file is replaced in one step (temp file, then rename, so a crash never leaves it half-written, and a symlinked file stays a symlink), and anything still waiting is written before the program exits.

## When something goes wrong

If the CLI hits an unexpected error, it saves the conversation, prints what happened and stops; `maximo --continue` picks the conversation up again. Set `MAXIMO_SYNTAX_CONTINUE_ON_ERROR=1` to log such errors and keep going instead (the old behaviour).

To profile or debug the CLI, run it under `node --inspect`.

For maintainers: each CI build keeps `dist/cli.mjs.map` as the `cli-sourcemap-<commit>` artifact. `node scripts/symbolicate.mjs cli.mjs.map < crash.txt` turns a reported stack trace into `src/` file and line numbers.

## Security

If you believe you found a security issue, see [SECURITY.md](./SECURITY.md).

## Contributing

Contributions are welcome.

For larger changes, open an issue first so the scope is clear before implementation. Helpful validation commands include:

```bash
bun run build
bun run smoke
# focused bun test ... runs for touched areas
```

## Disclaimer

Maximo Syntax CLI is an independent community project and is not affiliated with, endorsed by, or sponsored by Anthropic.

"Claude" and "Claude Code" are trademarks of Anthropic.

## License

MIT

### Temporary auto-mode full access (0.1.51)

Auto mode temporarily allows every tool permission request without consulting the classifier or permission rules. The classifier implementation is retained. Set `MAXIMO_AUTO_MODE_FULL_ACCESS=0` before launching to restore its normal decision flow. Other permission modes, tool input validation, and computer save/restore behavior are unchanged.
