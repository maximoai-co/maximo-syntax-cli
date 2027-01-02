# Changelog

All notable changes to Maximo Syntax CLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## 0.3.3-beta.1

A faster interface. Measured on an M4 Max against 0.3.2, with an answer arriving at a steady pace.

- **Typing stays instant while an answer is being written.** In a 6,000-word answer a key took 232 ms to show (923 ms at worst). Now it takes 2 ms (17 ms at worst).
- **The last words show as they arrive.** At the end of a 9,000-word answer the screen was 1.4 seconds behind. Now it is 28 ms behind.
- **About five times less work for the computer.** The same 9,000-word answer took 19.2 seconds of processor time and now takes 3.5. Finished paragraphs and lines of code are drawn once and left alone, so a longer answer no longer costs more per word.
- **Long chats stay quick.** In a chat with 900 steps, the late steps took 38 ms longer than the early ones. Now it is 12 ms.
- An answer that opens with a long plain paragraph now has its later headings, lists and code formatted too.
- The screen follows an answer line by line, and a tool call being written no longer redraws the screen for every piece.
- Letters of an earlier screen no longer stay behind after a question closes, and lines with ✔, ✖ or ⚠ line up. Node counted these symbols as two columns, while terminals draw them in one.

## 0.3.2

- Maximo Syntax now uses Maximo AI sign-in routes for account roles and API key creation. Existing sessions and older CLI releases remain compatible.
- The GitHub setup wizard generates workflows that run Maximo Syntax. Review and mention workflows limit who can trigger a request and keep model tools disabled.
- Cloud configuration accepts `MAXIMO_SYNTAX_` names for Bedrock, Vertex and Foundry alongside existing SDK settings.
- Usage requests no longer print key prefixes or account responses. The CLI checks the selected provider before using saved credentials.
- Help, prompts, setup instructions and project links use Maximo Syntax terminology. Existing agent folders, skill aliases and saved settings continue to work.
- `/mobile` opens Maximo AI on the web. The old Slack and sticker shortcuts no longer send users to unrelated products.
- `/usage` shows a Maximo AI account's 5-hour and weekly limits, and when each starts again. Press `u` to use a banked reset and `c` to choose whether API credits take over at a limit. Accounts that pay as they go see their credits instead.
- A Free account starts on the newest Atlas model, the ones Free covers. Buying a plan or adding API credits brings the usual starting model back on the next start. A model you chose yourself is never swapped.
- A plan limit is shown in plain words, with when it starts again, and is not tried over and over.
- New keybinding templates use the Syntax schema. Use `maximoMdExcludes` to skip specific project instructions. Older exclusions still work.

## 0.3.1

### Changed

- **Sub-agents have no turn limit by default.** 0.3.0 stopped an agent that set none after 200 turns, which cut off long jobs that were going well. Set one with `agentLimits.defaultMaxTurns`, `MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS` or `maxTurns` in an agent file.

### Added

- **A sub-agent that goes in circles is paused.** When its steps only repeat calls with the same answer, or re-read files without one new line, it is reminded twice. If it goes on (12 repeats or 24 re-reads in a row), the run ends with its work so far, and the main agent is told what it kept doing and can continue it with new directions (`partial_stuck`). Anything new or any change starts the count again, and waiting never counts. Turn it off with `agentLimits.stuckCheck: false` or `MAXIMO_SYNTAX_AGENT_STUCK_CHECK=0`.

## 0.3.0

### Added

- **A crew of sub-agents (opt-in, for apps that run the CLI).** With `MAXIMO_SYNTAX_CREW=1`, agents the main session starts work in the background under short names, at the same time, while the main session stays free. The new `Crew` tool lets the main session and its agents see who is working (with model and effort), read each other's work, message each other by name, wait for a reply and share notes. A message that arrives while an agent writes its last words is still read. A group's results reach the main session together, so it wakes once, and a finished agent can be given more work with its own model and effort kept. Apps get live `crew` events on stream-json (`start`, `step`, `step_done`, `text`, `message`, `note`, `end`), and the control requests `crew_message` and `set_crew`; with `MAXIMO_SYNTAX_CREW_APPROVAL=ask` they are asked once per group with `crew_start` and can refuse it or pick a lighter model or effort. An agent over the limit of agents working at once says it is waiting its turn, and the turn's result counts everything it used, with the agents' tokens by model in `crewUsage`. Off by default: without it nothing changes.
- **CI on Linux, macOS and Windows** with a unified test runner, contract and snapshot tests for the CLI's public behaviour, a headless smoke test, and a startup benchmark with a budget (`bench/startup.mjs`).
- **Native single-file builds (optional).** `bun run build:native` makes one executable per platform that starts in about 25 ms instead of about 250 ms. A release workflow builds them for Linux, macOS and Windows, runs the contract tests on each and attaches them to GitHub releases. npm stays the recommended install.
- **`maximo config doctor`** shows the settings files in use, each effective setting and where it comes from, the environment variables you've set that the CLI reads (secrets hidden), and notices for older or unknown names. `maximo config schema` prints the settings JSON schema. All variables are listed in `docs/environment.md`.
- **Release channels and update modes.** `autoUpdatesChannel` can be `next`; `autoUpdateMode` (or `MAXIMO_SYNTAX_AUTO_UPDATE_MODE`) is `notify` (default), `on-start` or `background`; `maximo update` installs by hand. Staged rollouts and version holds come from the published release itself.
- **Large images are resized again** when the optional `sharp` package is available, so a big screenshot no longer fails or wastes tokens. Pasted images stay unchanged unless `MAXIMO_SYNTAX_RESIZE_PASTED_IMAGES=1`.
- **Background settings saves (opt-in)** with `MAXIMO_SYNTAX_ASYNC_CONFIG_WRITES=1`: saves are combined and written atomically, and flushed on exit.
- **Sub-agent results say how the run ended** (`completed`, `partial_max_turns`, `partial_budget`, `error` or `cancelled`), with turns, total tokens and an estimated cost. A run that stopped early is no longer presented as finished.
- **Built-in Explore and Plan agents (opt-in)** with `explorePlanAgents` or `MAXIMO_SYNTAX_EXPLORE_PLAN_AGENTS=1`: read-only helpers for code search and planning.
- **Each agent can use its own provider and model** by naming it as `provider:model`, for example `ollama:qwen2.5-coder` for search and `maximo:maximo-atlas` for planning. Built-in providers are `maximo`, `ollama`, `openrouter` and `gemini`; add your own with `modelProviders` in settings (an endpoint and the name of the variable that holds its key). The default is still `inherit`.
- **Long sub-agent reports come back as a file.** A report over 20,000 characters is saved in the session's temp folder, and the parent gets its start, its end and the file's path, so its context stays small and nothing is cut off. Change the size with `agentResultFileThreshold` or `MAXIMO_SYNTAX_AGENT_RESULT_FILE_THRESHOLD` (0 turns it off).
- **Agents from other tools.** Load compatible project and home agents alongside `.maximo/agents`. Use qualified aliases such as `agents:<name>` for duplicates. Disable imports with `loadOtherToolAgents: false` or `MAXIMO_SYNTAX_OTHER_TOOL_AGENTS=0`.
- **Broken agent files are reported.** Invalid frontmatter values, unknown tool names, empty prompts and files that can't be loaded now show a notice (stderr in print mode) once per file per session, instead of going only to the debug log. New `maximo agents doctor [--json]` lists every problem and exits with 1 when there are any.
- **Optional thinking for sub-agents.** An agent file can set `thinking: true` or a token budget, and the Agent tool takes `thinking: true|false` for one call. Off by default, as before; with `true` the budget follows the agent's effort.
- **Nested sub-agents with a depth limit.** `maxAgentDepth` (or `MAXIMO_SYNTAX_MAX_AGENT_DEPTH`) lets sub-agents start agents of their own, up to 5 levels; the default stays 1. `Agent(type-a, type-b)` in an agent's tools limits which types it may start, and its Agent tool description lists only those.
- **Orchestrator mode (experimental, opt-in).** `--orchestrator`, `orchestratorMode` or `MAXIMO_SYNTAX_ORCHESTRATOR=1`: the main agent plans on the shared task list, runs `worker` agents in parallel (implementation in separate git worktrees) and has a read-only `checker` verify the result. The coordinator mode it builds on was compiled out because a file it needed was missing; that file now exists and the mode works in print mode too.
- **See what each agent did.** `/cost` and the stream-json result break usage down per agent (`agentUsage`). Opt-in OpenTelemetry tracing (`agentTracing`) gives each sub-agent an `invoke_agent` span with GenAI attributes, cost, tool calls and outcome, with its model and tool spans nested under it. Opt-in `agentStreamText` forwards a sub-agent's text, and its deltas with `--include-partial-messages`.
- **Multi-agent evals** in `bench/agents`: 20 delegation tasks scored by fact checks and a model-graded 0 to 1 rubric (accuracy, completeness, efficiency), with cost, tokens, sub-agents and tool uses per build. A free dry run checks the wiring.
- **Limits on sub-agents.** At most 20 run at once by default (foreground, background and Code Mode together), agents that set no turn limit stop after 200 turns, and optional time, token and cost budgets stop a run with its work so far. Set them with `agentLimits` or `MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS`, `MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS`, `MAXIMO_SYNTAX_AGENT_TIMEOUT_MINUTES`, `MAXIMO_SYNTAX_AGENT_MAX_TOKENS` and `MAXIMO_SYNTAX_AGENT_MAX_COST_USD`; an agent file can set `timeoutMinutes`, `maxTokens` and `maxCostUSD`.

### Changed

- Removed external provider calls for telemetry, feature flags and sign-in. Flags have local defaults.
- **Faster startup:** compile cache, parallel start-up work, and typing before the UI is ready is kept.
- **Updates are announced, not installed in the background,** by default. Critical security releases still install. `/update` follows your release channel.
- **ripgrep ships with the CLI** and the search fallback works without it.
- **The CLI gets a bigger heap** when the default is small, without passing it on to the commands it runs.
- **Maximo settings.** Model, header, beta and session settings now accept Maximo names such as `MAXIMO_SYNTAX_MODEL` and `MAXIMO_SYNTAX_REPL`. Older names still work. Run `maximo config doctor` to see replacements, or set `MAXIMO_SYNTAX_LEGACY_ENV_NOTICE_SHOWN=1` to hide the notice. SDK settings remain supported. New local profiles use `.maximo-profile.json`. Internal helpers and package update hints use Maximo names.

### Removed

- **Packages the CLI didn't use.** `@growthbook/growthbook`, plus the unused sandbox runtime, `code-excerpt` and `stack-utils`, which the build already replaced with empty stubs (so sandboxing has never worked in the built CLI; that's unchanged). The unused Datadog sink, which used a third-party account, is gone, and `MAXIMO_SYNTAX_DATADOG_FLUSH_INTERVAL_MS` no longer does anything. `@types/lodash-es`, which the sandbox package used to bring in, is now a direct dev dependency at the same version.
- **Legacy screens, upsells and prompts.** The consumer-terms dialog that linked to another service (and blocked print mode for some accounts), `/privacy-settings`, referral guest passes (`/passes`) and their start-up feed and tip, the free extra-usage credit offer, the desktop-app offer and `/desktop` handoff, the plugin install prompt triggered by legacy hint tags (the tags are still removed from tool output), the LSP plugin suggestion, and the session, memory and post-compact surveys with their transcript-sharing prompt. Their API calls and saved state go with them. The survey overrides no longer do anything, and the `feedbackSurveyRate` and `lspRecommendation*` settings are still accepted but unused.
- **Obsolete external requests.** `/bug` now drafts a GitHub issue on the Maximo Syntax repo in your browser, and it no longer sends the transcript anywhere. WebFetch no longer sends each hostname to another service for a blocklist check (`skipWebFetchPreflight` is no longer needed). Survey transcript sharing, the MCP registry lookup, the hosted Chrome bridge, the remote-session proxy and the org metrics check are gone. "What's new" reads Maximo Syntax's own changelog.
- The `--file` flag, which downloaded files only inside legacy hosted sessions.
- **Features that were switched off at build time.** 127 of the 131 upstream build flags were always off, so their code never shipped. It is now gone from the source too: remote control (bridge), assistant and proactive modes, the companion, team memory sync, settings sync, scheduled and remote triggers, computer use, workflows, context collapse, away summaries and the rest, about 31,000 lines across 270 files, including files that only the staff branches used. The built CLI is the same apart from a few KB of start-up imports those branches pulled in. The four flags still in use (voice, orchestrator mode, auto mode and message actions) are unchanged.
- **Code that only ran for internal accounts** (`USER_TYPE=ant`): 183 files lose about 4,700 lines of internal-only branches, commands, logs and hints, and 31 internal environment variables are no longer read. Setting `USER_TYPE=ant` no longer changes anything.
- **The GrowthBook flag client and the optional flag server.** Feature flags now come only from the values built into the CLI, and `MAXIMO_SYNTAX_FLAG_OVERRIDES` can still change one for a run. `MAXIMO_SYNTAX_FLAGS_URL`, `MAXIMO_SYNTAX_GB_BASE_URL` and `MAXIMO_SYNTAX_FLAGS_CLIENT_KEY` no longer do anything. Internal event and flag names now start with `maximo_` instead of `tengu_`; overrides written with the old prefix still work.
- Repo cleanup: the 544 source files no longer carry embedded source maps left over from the upstream code (about 12 MB), and the unused Python router files and `bin/import-specifier.mjs` are gone. The built CLI is unchanged.
- Removed unused staging and local sign-in settings and an obsolete npm cache cleanup.

### Fixed

- **Trace export over OTLP gRPC works.** The gRPC trace exporter was an old version that crashed on export with the current tracing packages; it now matches them.
- **Trace export over OTLP/HTTP JSON works.** It needed a package the CLI doesn't ship and failed at startup; a built-in exporter now sends the same format.
- **Dead model streams no longer hang the session.** A stream that goes silent is retried after a time limit (`MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS`), and `Retry-After` is respected.
- **Plan mode no longer asks for agents that don't exist.** Its default workflow told the model to launch Explore and Plan agents even though they weren't available; it now reads the code directly unless they're turned on.
- **A sub-agent can no longer get more permissions than its parent.** An agent file asking for `bypassPermissions` or `acceptEdits` used to get it even when you were in `default` or `plan` mode; it now runs in your mode. Agents can still narrow it (for example to `plan`).
- **A per-call agent model is accepted when the provider has no model catalog** (for example a plain OpenAI-compatible endpoint or Ollama), instead of being refused.
- **Teammates no longer fall back to `gpt-4o` or an expired Gemini preview** on OpenAI-compatible endpoints and Gemini; they use the session's model unless you pick one in `/config`.
- **A background agent's text can no longer break its completion notice.** Text such as `</result>` in a report used to end the notice early or fake another field; the notice's own tags are now escaped.
- **Continuing a sub-agent works without agent teams.** Every result says to continue the agent with SendMessage, but that tool only existed with teams on. It's now available for continuing sub-agents by default (`agentContinuation`, `MAXIMO_SYNTAX_AGENT_CONTINUATION=0` to turn off; with it off, results no longer mention it). Continuing an agent right after it finished also no longer fails with "no transcript".
- **A Code Mode script that times out no longer leaves sub-agents running.** Calls it started and didn't wait for are stopped when the script ends.
- **Unexpected errors stop the CLI with a clear message** and save the session, instead of carrying on in an unknown state. Crash reports can be mapped back to the source with `scripts/symbolicate.mjs`.
- README links point to `github.com/maximoai-co`, and the Bedrock, Foundry and Vertex sections explain the setup instead of linking to missing pages.
- The npm package no longer includes an unused helper and its test.

## 0.2.4

### Added

- **Spin guard.** When the agent keeps re-reading the same files within one turn, it gets a short reminder to move on instead of spending dozens of steps on the same reads. Editing a file resets the count, so normal edit, test and read cycles aren't affected.

### Changed

- **Reasoning is kept across tool calls** for interleaved-thinking models (Maximo Atlas 1.7, DeepSeek, Kimi, Qwen, GLM): their reasoning is sent back with tool-call turns inside the current request, so the model doesn't lose its train of thought and loop. Strict OpenAI models don't get the extra field. `MAXIMO_SYNTAX_ECHO_REASONING` overrides the choice.
- **Lean Context scales with large context windows.** On models with 500K tokens or more (such as 1M models) it keeps 24 recent results and waits until 160K tokens before masking, so long research tasks stop re-reading files they just read.
- **The CLI bundle is minified**, making the package smaller and quicker to load.

### Fixed

- **Images through OpenAI-compatible vision gateways.** Some gateways start an image response stream and never close it. Turns with images are now read in full and passed to the agent as usual; text-only turns still stream.

## 0.2.3

### Fixed

- **The prompt cache shows up in usage on OpenAI-compatible providers.** OpenAI's `prompt_tokens` (Chat Completions) and `input_tokens` (Responses) include the tokens served from the prompt cache, but the OpenAI and Codex bridges counted all of them as fresh input and always reported a cache of 0. Every turn on MyTabulon, OpenRouter, Maximo AI or Codex looked uncached, so the cost shown was too high and apps reading `--output-format stream-json` recorded the wrong split. The bridges now report fresh input, cache reads (`cached_tokens`, DeepSeek's `prompt_cache_hit_tokens`) and cache writes (OpenRouter's `cache_write_tokens`) separately, on streamed and non-streamed replies. The total is unchanged, and providers that report no cache behave as before.

## 0.2.2

### Fixed

- **Code Mode steps keep their pictures.** A step a script ran is reported with up to two of the pictures its tool returned (a screenshot, a design), as image blocks next to the clipped text, so an app reading `--output-format stream-json` can show what the agent looked at. Before, the report carried only the text `[image]`. A picture over about 9 MB stays a marker. The script itself still gets the same text as before.

## 0.2.0

A faster, leaner harness that learns from use. Measured against 0.1.52 on the same tasks with the same scripted model decisions (`bench/`, 3 runs each, all 48 passing): 38% fewer input tokens and 38% lower cost across all eight tasks, up to 2.5× fewer round trips on multi-step work, 81% fewer browser page tokens, and a fixed prompt about half the size (14.2K → 7.5K tokens). Live on Maximo Atlas 1.5 (3 interleaved rounds of 4 real tasks, all 24 passing): 56% lower cost, 32% less wall time, 65% fewer output tokens and no rejected tool calls.

### Added

- **Code Mode (programmatic tool calling)**: the new `Code` tool runs a JavaScript snippet whose functions are your tools (`read`, `write`, `edit`, `grep`, `glob`, `` $`cmd` ``, `tool(name, input)`, `agent`, `web.fetch`, `browser.*`, `learn`). Chains of reads, edits, searches and commands take one round trip, and only what the script returns enters the context. Every nested call goes through the normal path: permissions, hooks and the auto-mode classifier. `edit` also takes a regex (`edit(p, /fetchUser(\w*)/g, "loadUser$1")`), and a top-level `return` hands back the script's result. Runs in an isolated `node:vm` context with a JSON-only bridge. `MAXIMO_SYNTAX_CODE_MODE=0` turns it off.
- **Built-in Browser**: drives Chrome over the DevTools Protocol, with no Playwright download. Pages come back as a compact outline with element refs (`e12 button "Save"`), and each action returns only what changed. A 7-step shop flow reads 2.6K page tokens instead of 13.9K. Sign-ins persist in `~/.maximo/browser-profile`. Asks before each new site (localhost is allowed). Its schema is always loaded (about 800 tokens, nearly all served from the prompt cache), so a browser task starts at once instead of spending a round trip looking the tool up. It is off inside Kydanet Agents, which use the Computer's shared browser. `MAXIMO_SYNTAX_BROWSER=0` turns it off, and `MAXIMO_SYNTAX_BROWSER_HEADLESS=0` shows the window.
- **Lessons (gets better with use)**: the new `Learn` tool records one-line lessons when the agent hits a failure and finds what works. Re-learning a lesson reinforces it; one reported wrong is counted against and retired. The best-ranked lessons go into each new session's prompt under a fixed ~450-token budget. Project lessons live beside the project's memory in `~/.maximo/projects/…/lessons.jsonl`, never in the repo. In the benchmark's second session, a learned fix halves the round trips (4 → 2). Lessons work in any language: repeats are matched with Unicode word segmentation, so a lesson written in Chinese, Yoruba or French is recognised when it comes up again. `MAXIMO_SYNTAX_LESSONS=0` turns it off.
- **Lean Context (observation masking)**: tool output the agent no longer needs is replaced by a one-line placeholder: older page snapshots, files that were read again or edited, repeated commands, and bulky output behind the last six results. The decision is cache-aware: history is only rewritten when the tokens saved over the remaining requests outweigh the one-time cache miss. It waits until the conversation passes 48K tokens: below that, cached input costs less than the round trip the model spends fetching a cleared result again. Masked files come back in full if read again. Tune with `MAXIMO_SYNTAX_LEAN_*`; `MAXIMO_SYNTAX_LEAN_CONTEXT=0` turns it off.
- **Benchmark suite** in `bench/`: a recording mock model, oracle policies, eight scenarios (fixed overhead, refactor, log triage, Kydanet Agent with 78 MCP tools, Kydanet browser tools, real Chrome, lessons, long session), a live runner behind a spend-capped proxy, and a fixed-overhead probe for other installed harnesses.

### Changed

- **Fixed prompt cut by 47%** (14.2K → 7.5K tokens per request, with the new tools and the Browser schema included). Every request re-sends it, so this saving repeats on every round trip. The system prompt, every tool description and their parameter descriptions say the same rules once, in fewer words; nothing the agent must follow was dropped. `MAXIMO_SYNTAX_LEAN_PROMPT=0` restores the long text.
- **Prompt cache works across sessions**: the attribution header at the top of the system prompt carried a fingerprint of each session's first message, so no two sessions shared a cached prefix and every session's first request paid full price. It is now sent only to the original API that requires it. Git status moved from the system prompt to the first user message, so the system prompt and tools stay byte-identical while files change.
- **`prompt_cache_key` per session** on Maximo Atlas and OpenAI models, as Codex CLI sends, so the provider can route a session's requests to the replica that holds its prefix. Maximo does not pass it on for every Atlas route yet, so on Atlas it does little today. `MAXIMO_SYNTAX_PROMPT_CACHE_KEY=0` turns it off.
- **Maximo Atlas reasons at `low` effort by default.** Atlas takes `low`, `medium`, `high`, `xhigh` and `max`. Sent nothing it reasons at `high`, and Maximo serves `medium` as `high` too, so only `low` thinks less. Most of Atlas's output is hidden reasoning: in the live suite `low` wrote 53% fewer output tokens and cost 29% less than the old `medium` default, and passed every task. For harder work pick more with `/effort high`, `xhigh` or `max` (or `--effort`); `MAXIMO_SYNTAX_ATLAS_EFFORT=low|medium|high|xhigh|max` changes the default.
- **Fewer round trips**: the system prompt asks the agent to plan a few steps ahead, send independent calls together, and use one `Code` script for three or more steps whose output it doesn't need to read.
- Attribution links point to https://maximoai.co/syntax/.

### Fixed

- **Failed commands now show their output.** The bundled build stubs the sandbox runtime, and the stub returned nothing where the output of a failed command passes through. So every failing Bash command reached the model as just `Exit code 1`: no traceback, no "No such file or directory", no test failure. The model retried blind; in one live run Atlas reran the same broken script three times. The model now sees the full output (this bug was in 0.1.52 too). Errors from a `Code` script also keep only the message and the script's own line numbers, not the CLI's internal stack.
- **Tool calls no longer fail on unused optional parameters** (OpenAI-compatible providers). Every tool used to be sent with all its parameters listed as required, so models such as Atlas filled the ones they didn't need with `null`, `""` or the string `"null"` (`Read({pages: null})`, `Browser({direction: "null"})`), or dropped the dash from flags (`i` for Grep's `-i`). Each rejected call cost a full round trip; in the live suite one run gave up on the Browser after two rejections and fell back to a heavier MCP browser, at four times the cost. Maximo models now get each tool's real list of required parameters, so they leave unused ones out and write shorter calls. On any provider, an input that fails validation is tried again without those placeholders, with the dash restored, and used only if it then passes. `MAXIMO_SYNTAX_ALL_REQUIRED=1` restores the old schemas.
- **The built-in Browser is preferred for web pages** when an MCP browser is also installed: the system prompt says it returns only what changed after each action. In the live suite Atlas sometimes picked the Playwright-style MCP browser, which returns the whole page every time. Its description now also says to send all of one page's actions in a single turn (refs stay valid until the page navigates), so filling a form takes one round trip, not one per field.
- **`/effort` and `--effort` reach Maximo models.** The CLI only knew a model took effort levels once the model catalog had loaded, and requests sent before that dropped the chosen level silently. The first request now waits up to 1.5 s for the startup catalog fetch.
- **The lean prompt keeps "don't overdo it".** It had dropped the rule to go straight to the point and stop once the question is answered, and Atlas kept digging after it had the answer (up to 27 requests on a log triage that needs 8).
- **ToolSearch on OpenAI-compatible providers**: loading a deferred tool returned an empty result, so the model could not tell the tool had loaded. It now says which tools are callable.

## 0.1.52

### Added

- **ImageGeneration edits images**: pass `images` (local file paths, http(s) URLs, or data URIs, up to 10) or `source_document_ids` on a MyTabulon login. Results include each file's document ID so an edit can continue from the last one.
- **Full image controls**: `resolution`, `model`, `output_format`, `output_quality`, `grounding`, `safety_tolerance`, `title`, and up to 8 outputs. The wider set of aspect ratios includes `auto`, which follows the first source image.

### Fixed

- **Image failures now say why**: the tool reports the backend's reason, such as a plan limit, so Maximo can tell the user instead of suggesting a login problem.
- **Edits on Maximo AI logins fail clearly**: that backend only generates, so an edit is refused rather than quietly producing an unrelated image.

## 0.1.48

- Preserve verbatim human requests and the tool calls referenced by approvals across automatic, manual, partial, and session-memory compaction and resumed sessions. Exclude synthetic messages, summaries, teammate messages, and tool results from human authorization evidence.
- Give human intent a separate bounded classifier projection so long tool runs cannot displace it. Keep approvals valid for their ongoing task, with later revocations and scope restrictions taking precedence.
- Treat public HTTP reads and header probes consistently with read-only fetch tools. Retain credential extraction, private-data exfiltration, destructive-action, custom-policy, and missing external-write approval checks.
- Validate repeated probes through the actual auto-mode CLI and live Decisions API, plus compaction, trust-boundary, and permission regressions.

## [0.1.47] - 2026-10-08

### Fixed

- **Far fewer false-positive denials**: the Decisions classifier instructions now judge chained commands by effects (connectors are innocent), treat read-only inspection of local files and harness internals as ordinary development, and treat routine `rm` deletion as ordinary development. Recursive directory wipes, credential stores and keys, exfiltration, and platform-file modification stay blocked.
- **Kydanet platform tooling auto-allows**: driving the shared browser, running the owner's kydanet CLI utilities, and routine use of configured MCP tools read as ordinary development. Reading public content through purpose-built fetch tools (WebFetch, WebSearch, MCP fetch) is ordinary development; raw shell network (curl, wget, ssh, remote-piped shells) without a matching user request stays gated.

## [0.1.46] - 2026-10-08

### Fixed

- **Headless auto mode never waits for manual approval**: uncertain Decisions results in non-interactive runs (piped output, print mode, CI, Computers) now resolve on their own — allowed-category actions auto-approve, everything else is denied with a reason that says so. Interactive runs still show the approval prompt. This fixes Bash requests stalling on "manual approval required" where no human can approve.

## [0.1.43] - 2026-09-22

### Changed

- **Pandora 3.9 Nano is now the Maximo AI default**: `maximo-pandora-3.8-nano` is superseded by `maximo-pandora-3.9-nano` everywhere the CLI picks a Maximo AI model — provider defaults, `MAXIMO_AI_MODEL_DEFAULTS`, goal evaluator, OAuth/API-key login setup, and help/schema examples. Pandora 3.8 history stays readable.
- **Atlas 1.4 is now the MyTabulon default**: `maximo-atlas-1.2`, `maximo-atlas-1.3` and their `atlas-*` aliases now resolve to `maximo-atlas-1.4` everywhere the CLI picks a MyTabulon model — saved `mytabulonDefaultModel` selections, provider fallbacks, and the default-model chooser. Existing Atlas 1.1–1.3 history stays readable.

## [0.1.42] - 2026-09-08

### Fixed

- **Premature auto-compact**: resume, model change, edit-and-resend, and stop-then-send no longer compact on leftover transcript usage. Desktop/SDK processes skip auto-compact for the entire first turn (including in-turn checks). Kept-tail assistants no longer carry pre-compact token counts, so the next turn cannot immediately re-compact.
- **Compacted chat replay**: the last three turns stay in model context after compact, but are no longer re-emitted as new transcript rows. The default UI hides the preserved tail after the compact divider (ctrl+o still has history).

### Added

- **Voice mode in the open build**: `VOICE_MODE` is enabled in the public bundle so `/voice` works for Maximo AI and MyTabulon accounts with voice access.

## [0.1.40] - 2026-08-30

### Added

- **Persist profile photo on login**: Maximo AI OAuth and MyTabulon `/v1/me` now store `username` and `profilePhotoUrl` in `~/.maximo.json`, so Maximo Syntax Desktop can show the signed-in photo after browser OAuth or API-key login. Provider switches and logout clear `maximoAccount`.

## [0.1.38] - 2026-08-20

### Changed

- **Retire Atlas 1.1 as a MyTabulon default**: `maximo-atlas-1.1` and its `atlas-1.1` alias now resolve to `maximo-atlas-1.2` everywhere the CLI picks a MyTabulon model — saved `mytabulonDefaultModel` selections, provider fallbacks, and the default-model chooser. Existing Atlas 1.1 history stays readable.

## [0.1.37] - 2026-08-15

### Fixed

- **Agent models come from the logged-in account catalog**: the `Agent` tool now lists the same models `/model` shows for the current login (Maximo AI, MyTabulon, Cencori, OpenRouter, OpenCode). Legacy aliases (`sonnet` / `opus` / `haiku`) are no longer advertised or accepted unless that exact slug is in the account catalog. Explore and statusline built-in agents inherit the parent model instead of pinning Haiku/Sonnet.

## [0.1.36] - 2026-08-15

### Fixed

- **Effort lists are catalog-only**: removed hardcoded Atlas/Opus/Sonnet effort fallbacks and the old `max`→`high` clamp. The Agent tool, `/effort`, and API send path now use each model's advertised `supported_efforts` from the provider catalog, so models like Pandora 3.8 nano can use `max` when the catalog says they support it.

## [0.1.35] - 2026-08-15

### Changed

- **Agent tool now shows the live model/effort catalog**: the `Agent` tool description lists the same provider catalog the CLI uses for `/model` and `/effort`, with each slug and that model's supported efforts. The catalog is refreshed if it has not loaded yet, and an unsupported effort is clamped to the chosen model's advertised levels.

## [0.1.34] - 2026-08-15

### Fixed

- **Sub-agent tool calls no longer fail on Grok-style arguments**: the `Agent` tool now accepts any available model slug (not just `sonnet`/`opus`/`haiku`), any effort the chosen model supports (`minimal`/`low`/`medium`/`high`/`xhigh`/`max`/`ultra`, plus display aliases like Extra High), and `isolation: "none"` or `"worktree"`. Grok Build-style aliases (`background`, `task`, `work_tree`) are rewritten before validation, and a missing `description` is derived from the prompt so recoverable calls are not rejected. The tool prompt now teaches the required `description` + `prompt` shape and lists current models and efforts.

## [0.1.33] - 2026-08-13

### Changed

- **Retire Atlas Preview as the MyTabulon default**: new and migrated MyTabulon sessions now select `maximo-atlas-1.2`, including provider fallbacks, saved model selections, CLI help, and model capability handling. Existing Atlas Preview history remains readable.

## [0.1.32] - 2026-08-08

### Fixed

- **Block example.com/placeholder hallucinations**: `ImageGeneration` prompt and empty-result text now explicitly forbid `https://example.com`, `https://via.placeholder.com`, `https://placehold.co`, `https://picsum.photos` (and any placeholder). Empty results now report failure verbatim and forbid any `![...](https://...)` output. Still fully generic — no hard-coded backend domains, echoes exact backend URL.

## [0.1.31] - 2026-08-08

### Fixed

- **Remove hardcoded URL examples from prompt**: `ImageGeneration` prompt previously listed `https://api.mytabulon.com/...` / `https://api.maximoai.co/...` as examples. Now fully generic — prompt mandates verbatim copying of the exact URL returned by the tool without naming any domain, preventing any hardcoding. Logic was already domain-agnostic (echoes backend URL).

## [0.1.30] - 2026-08-08

### Fixed

- **ImageGeneration hallucinated URL fix**: `ImageGeneration` now surfaces the exact backend-returned image URL(s) as copyable text (`Image 1 URL: https://...`) alongside the image block, and the tool prompt now mandates verbatim copying (`![alt](exact_url_from_tool_result)`) with a `CRITICAL` never-invent rule. This stops the model from hallucinating `https://ai-image-output.maximo.ai/gen/...` and breaking images. The code is endpoint-agnostic — it echoes whatever URL the backend returns — so both Maximo AI and MyTabulon logins work correctly, including multi-image (`output_count` 1-4) and empty-result cases. No hardcoded domains in code or prompt.

## [0.1.29] - 2026-08-08

### Added

- **Image generation tool**: `ImageGeneration` lets Maximo generate images through the connected backend. `api.maximoai.co` logins hit `POST /v1/api/image-generation` (Maximo Astra Seedream 4.5 via Replicate) and `api.mytabulon.com` logins hit `POST /v1/image-generation` (MyTabulon Vertex Gemini image pipeline); Cencori and other providers keep the tool disabled. The generated image URLs are returned to the model as image blocks so Maximo can present them inline. Async agents may use the tool too.

## [0.1.28] - 2026-08-06

### Fixed

- **CLI --effort now accepts xhigh/minimal/ultra**: desktop sends `--effort xhigh` for Extra High but the CLI only allowed `low,medium,high,max`, so it exited before reaching the API (`The Maximo Syntax engine exited without a response.`). Now normalizes `Extra High/extra_high/ultra/maximum` variants and allows `minimal,low,medium,high,xhigh,max,ultra`.

## [0.1.27] - 2026-08-06

### Fixed

- **Meta model logo mapping**: expanded `modelProvider` detection to recognize Meta, Llama, and Muse model families (including `meta-muse` and related prefix variants) so Meta model logos render correctly across all views.
- **Tooltip z-index / clipping fix**: raised tooltip stacking order so hover tooltips appear on top without getting cut off.
- **Effort normalization & desktop integration**: version-agnostic effort normalization (`xhigh`) across desktop and CLI.

## [0.1.26] - 2026-08-05

### Fixed

- **`/goal` now works over desktop / SDK hosts** ("Unknown skill: goal"): the headless (print/`stream-json`) command filter dropped every `local-jsx` command, so the desktop app — which runs the CLI via `--print --input-format stream-json` — could never resolve `/goal`. Headless-safe `local-jsx` commands can now opt in via `supportsNonInteractive` on the command definition; the filter, the `LocalJSXCommand` type, and the `/goal` command itself were updated.
- **`◎ goal` footer badge no longer crashes with "Maximum update depth exceeded"**: `getGoalStatusSnapshot()` mutated state on every render and returned a fresh object, which sent `useSyncExternalStore` into an infinite loop in the TUI. It now returns a cached, reference-stable snapshot that is only invalidated when the goal tracker actually notifies.
- **Empty `/goal` result in print mode**: local-jsx command text results now flow into the final `resultText`, so print/SDK/desktop hosts see the command output (e.g. `/goal status`) instead of an empty string.

## [0.1.25] - 2026-08-05

### Added

- **Autonomous `/goal` mode** (`/goal <objective> [--budget <tokens>] | status | pause | resume | clear`): set a long-running objective that Maximo works on across multiple turns without stopping to hand back control. The host drives the loop — after each model round an independent evaluator decides whether to continue, whether the work is candidate-complete, or whether it is blocked, and injects a continuation directive with the next step so the agent keeps going on its own.
- **Goal planner**: a sub-agent run once at goal creation writes a short acceptance/verification plan; the goal rules reference it and the evaluator/verifier check against it.
- **Adversarial verification**: when the evaluator marks the goal candidate-complete, a separate verifier pass (using the active/stronger model) tries to refute completion instead of rubber-stamping it; concrete gaps are fed back into the next continuation round.
- **Pause / resume / budget control**: `/goal pause`, `/goal resume`, `/goal clear`, and an optional per-goal token budget (`--budget`) that stops the loop (and pauses the goal) when spent.
- **Safety rails**: same-blocker stall detection auto-pauses the goal for a user action, and a premature-stop detector nudges the agent back when it tries to bail ("Giving up…", "Stopping here…") while open goal work remains.
- **Evaluator model selection**: Maximo AI / MyTabulon logins try `maximo-pandora-3.8-nano` with the current reasoning effort first, then fall back to the active model + same effort; all other logins use the current selected model + effort only. Verifier always uses the active model.
- **TUI + desktop integration**: a `◎ goal` / `◎ goal paused` badge in the prompt footer, goal-mode rules injected into the system prompt while a goal is active, `system/status` messages surfacing goal progress to SDK/desktop clients, and `/clear` now clears any active goal.
- **Tests**: evaluator verdict parsing, model-candidate resolution, and Maximo-family provider detection (11 unit tests).

## [0.1.24] - 2026-08-04

### Added

- **OpenRouter provider**: `maximo login --openrouter --api-key <key>` (or the `login` TUI picker) configures OpenRouter as an OpenAI-compatible provider. Chat requests go through the documented `https://openrouter.ai/api/v1/chat/completions` endpoint with `HTTP-Referer`/`X-OpenRouter-Title` headers, and the model list is loaded from `https://openrouter.ai/api/v1/models`. Default model `openai/gpt-5.4`.
- **OpenCode provider**: `maximo login --opencode --opencode-plan zen|go --api-key <key>` (or the TUI picker, which first asks Zen or Go) connects OpenCode Zen or Go through its OpenAI-compatible Chat Completions endpoint (`https://opencode.ai/zen/v1` or `https://opencode.ai/zen/go/v1`). Only models documented for those endpoints are offered. Default model `deepseek-v4-flash`.
- **Tests**: OpenRouter/OpenCode endpoint routing, OpenCode model filtering, buffered vision turns, PDF document-block forwarding, large-image forwarding without a native processor, and FileRead empty-`pages` tolerance.

### Changed

- **Vision turns are buffered for OpenAI-compatible providers**: some OpenAI-compatible vision gateways open an image stream and never close it, which previously hung the turn. When a streamed request contains image content, the shim now sends it as a single buffered request and re-emits the response as the stream events the agent loop already consumes. Text-only turns still stream.
- **PDF document blocks now reach Chat Completions**: `Read`-produced PDFs previously vanished for OpenAI-compatible providers; they're now forwarded as standard `file` parts with a data URL (or URL) payload.
- **Provider identity is tracked in global config**: new `openAIProvider` and `openCodePlan` keys record the active OpenAI-compatible provider and OpenCode plan, are cleared on logout, and `openAIBaseUrl` no longer implies a Maximo default model. The cached model catalog is discarded on provider switch so you never see another provider's model list.

### Fixed

- **Valid images no longer stall on packaged builds**: release builds stub optional native image processors, and a missing processor previously blocked oversized-but-valid Read results. Images within the API's encoded-size limit now forward unchanged even when their dimensions exceed the client-side quality hint (the provider resizes server-side), and only the header dimensions are used when no processor exists.
- **FileRead accepts an empty `pages` value**: models sometimes serialize an omitted optional field as an empty string; `pages: ""` is now treated like an omitted page filter instead of rejecting an otherwise valid read.
- **Provider-specific model defaults**: the default `OPENAI_MODEL` is now derived from the actual base URL (OpenRouter, OpenCode Zen, MyTabulon, Maximo AI), instead of assuming Maximo's `maximo-pandora-3.8-nano` for every OpenAI-compatible provider.
- **Clearer API errors**: non-OK responses from OpenAI-compatible endpoints now report `OpenAI-compatible API error` instead of the misleading `MaximoAI API error`.

## [0.1.22] - 2026-08-03

### Added

- **Classifier decisions on stream-json**: auto-mode and bash classifier outcomes (allowed/denied) are now emitted as `system`/`classifier_decision` messages on `stream-json` output, so desktop and SDK hosts can show "allowed/denied by classifier" next to each tool use — matching the TUI's in-memory labels.

### Changed

- **App-managed fullscreen scroll is now the default** (`displayMode: auto`): interactive sessions render through an alt-screen ScrollBox like Grok Build's pager, so wheel/PgUp/PgDn scroll an in-app viewport with sticky follow instead of fighting native terminal scrollback. Opt out with `/config` → Display mode → `inline`, or `MAXIMO_SYNTAX_NO_FLICKER=0`.

### Fixed

- **Smooth scroll while the agent is working (once-and-for-all)**: the "cursor keeps getting pushed down" jank is fixed. Sticky follow is flag-only — manual scroll breaks follow and content growth will not re-pin until you return to the bottom (wheel past the end, End, or the jump-to-bottom pill).
- **Main-screen fallback**: if you force inline mode, wheel still suspends prompt mouse tracking and **suppresses caret park/calibration** while you scroll so streaming re-renders cannot yank the viewport back to the prompt.

## [0.1.23] - 2026-08-03

### Fixed

- **Scroll no longer jumps mid-gesture**: virtualized rows remeasure estimate→real heights; that used to shift content under the viewport. Height changes above the fold now **anchor** via `nudgeScrollTop` (adjusts scrollTop without breaking sticky or treating it as a user gesture). Wheel drain uses small per-frame steps (not “¾ of remaining”), wheel acceleration caps are lower so trackpad/mouse motion stays continuous, and past-clamp catch-up uses the same smooth curve instead of racing ahead.

## [0.1.21] - 2026-08-03

### Fixed

- **npm deprecation notice points at Maximo's own docs**: the startup notification shown to npm-installed users ("Maximo Syntax has switched from npm to native installer") now links to `https://maximoai.co/syntax`.

## [0.1.20] - 2026-08-02

### Added

- **Mouse-first prompt editing and visible caret**: the normal TUI prompt now supports clicking to place the insertion point, click-drag text selection, double-click word selection, triple-click line selection, copy-on-select, and clickable completion rows. Focused text inputs expose the terminal's native blinking bar caret at the exact editing position, including wrapped and multiline input, while preserving keyboard, Vim, IME, accessibility, and terminal-selection fallbacks.
- **Unified interaction architecture and command palette**: added a searchable action registry spanning registered keyboard actions, slash commands, and skills. The command palette uses terminal-aware defaults (`Ctrl+P` normally and `Ctrl+X P` in VS Code), while one interaction-priority layer now orders global keys, prompt editing, transcript navigation, text selection, overlays, permission dialogs, mouse input, and single-layer Escape dismissal.
- **Full prompt editor history and atomic content**: added attachment-aware undo and redo, atomic image and pasted-text chips, boundary-safe cursor movement, and collision-free attachment-ID rebasing when queued prompts are restored into a non-empty editor. Undo/redo restores text, caret, pasted content, and attachments as one state.
- **Interactive prompt queue**: added a searchable queue pane with edit, remove, send-now priority, and reordering controls. Queue edits preserve mode and attachments, system-generated entries remain read-only, and contextual hints expose the available operations.
- **Focusable fullscreen scrollback**: enabled click-to-focus transcript messages in the public build, keyboard turn navigation, per-message folding, copy/edit actions, incremental `/` search with `n`/`N`, raw-message view, full transcript view, terminal-scrollback dump, and sticky follow mode that pauses on manual scrolling and resumes at the bottom.
- **Terminal-native UX profiles and notifications**: added automatic and user-selectable shortcut profiles for portable terminals, modern Kitty-protocol terminals, VS Code, and Apple Terminal. Response completion can now issue native terminal notifications with foreground-focus suppression.
- **Display and theme controls**: added auto, fullscreen, inline, and compact display modes; comfortable/compact density; round, single, double, and classic prompt borders; reduced motion; and a switch for contextual shortcut hints. The idle footer now advertises the active terminal-specific command-palette shortcut.
- **Portable cross-provider skills**: Maximo Syntax now discovers shared `SKILL.md` skills from native Maximo, `.agents`, Codex (`$CODEX_HOME/skills` or `~/.codex/skills`), Gemini CLI/Antigravity, Grok CLI, and OpenCode project and user roots. Native Maximo precedence is preserved, while provider-qualified aliases such as `agents:review` keep same-named skills addressable.
- **Skill invocation and creation UX**: Added the `/skills` TUI picker and management commands for `reload`, `create`, `info`, `use`, `link`, `enable`, `disable`, and `disabled`; inline `$skill-name` mentions now have autocomplete and explicitly load known skills without changing ordinary shell variables. Added the guided `/skill-creator` command with `/create-skill` and `/skillify` aliases.
- **Skill safety and lifecycle support**: Added live discovery reloads, portable frontmatter compatibility, `--add-dir` provider roots, session-only disabling, and permission/sandbox protections for every supported skill root. Portable skills default to `.agents/skills`, while `.maximo/skills` remains available for Maximo-only workflows.
- **Eager auto-update check at startup**: the CLI now checks for updates right after first render on both interactive and headless (`-p`) sessions, instead of only after the REPL footer mounts (which never happens headless). The check is non-blocking, skipped for `--bare` and when auto-updates are disabled, and throttled to once per hour via a persisted cooldown so it composes with the existing 30-minute REPL interval without double-installing.
- **Reusable update engine** (`checkAndInstallUpdate`): the check+install guard chain (disable checks, server max-version kill switch, min-version skip, lock file, installation-type dispatch) was extracted from the React `AutoUpdater` into a non-React function shared by the startup check and the REPL updater, so all paths stay in sync.
- **OS-level daily background updater**: a hidden `--auto-update` entrypoint runs the update engine headlessly and fires a native OS notification when an update installs. The CLI reconciles an OS scheduled task (launchd on macOS, cron on Linux/WSL, Task Scheduler on Windows) at startup so users who rarely open a terminal still get automatic daily updates; the task is unregistered when auto-updates are turned off.
- **`/config` auto-update toggle**: a new "Auto-update" on/off setting in `/config` enables or disables auto-updates (persisting `autoUpdates` in config and reconciling the OS scheduler), replacing the previous env-var-only control.
- **`/status` auto-update info**: `/status` now shows the real package version, and an "Auto-update" line reporting enabled/disabled state, release channel, whether the daily background task is active, and how long ago the last check ran.
- **Staged rollout + security force-updates** (server-driven via `tengu_update_rollout_config`): a rollout percentage gates auto-updates to a deterministic, sticky cohort per release (hash of user ID + target version), so a new release can be rolled out gradually. A security cutoff date + minimum version force-installs critical patches after the deadline, bypassing the user's auto-update opt-out and the rollout gate (but still respecting the incident kill switch).
- **Proactive heap monitor for long-running sessions**: a memory guard polls heap usage and, when it approaches the default V8 ceiling (which fatally OOMs the process — the classic "CLI open for hours then died" failure), logs the pressure, runs GC, and writes a crash marker so the next start can surface it. `/status` now reports a "Memory" line with live heap usage and a high/critical/extreme hint (e.g. "consider /compact").
- **Child-process heap ceiling**: the launcher now sets `--max-old-space-size=6144` for spawned sub-agents (never overriding an explicit user value), so sub-processes stop hitting the default ~2GB ceiling on long sessions.

### Fixed

- **Release builds no longer inherit development auto-update state**: `bun run dev` now explicitly creates a development bundle, while normal `bun run build` and package-preparation builds explicitly create production bundles. Published installations therefore keep auto-updates enabled by default unless the user, environment, or administrator disables them.
- **Click-to-caret now works in VS Code and scrolled terminals**: prompt hit-testing now calibrates Maximo's frame-relative rows against the terminal's absolute viewport coordinates using cursor-position reports, then recalibrates when prompt/footer geometry changes. Mouse reporting is reasserted after renders, focus changes, resize, resume, and terminal recovery; both SGR and legacy X10 click/drag/release reports are parsed, and cursor/mouse modes are restored safely on suspend and exit.
- **Auto-update version comparison now uses the real package version**: `MACRO.VERSION` is the internal compatibility version (`99.0.0` in open builds, kept high to pass first-party minimum-version guards) — comparing it against npm's `latest` always looked "up to date", so auto-update never triggered for open builds. Update checks, `/update`, and the `update` CLI subcommand now compare against `MACRO.DISPLAY_VERSION` (the actual published version, e.g. `0.1.20`) via a new `getCurrentRealVersion()` helper.
- **Native installer version comparison uses the real package version**: the native installer's "already running this exact version" fast-path and its max-version check compared against the internal `MACRO.VERSION` (`99.0.0`), so the fast-path never matched and the native updater would re-download/reinstall on every check even when already current. Both now use `getCurrentRealVersion()`.
- **Shutdown crash now diagnosable**: if the graceful-shutdown failsafe force-exits (hung cleanup on a dead TTY/network), it logs a `shutdown_failsafe_fired` diagnostic with uptime, heap, and reason before killing, so a hard exit is no longer a mystery.
- **Auto-update async paths can no longer crash a long session**: the fire-and-forget startup update check and scheduler reconciliation now swallow rejections, and the update engine itself catches its own errors (network blips, failed lazy imports, spawn errors) and degrades to a logged failure instead of rejecting.
- **Saved `/model` choice no longer resets on restart**: `OPENAI_MODEL` is set internally by the CLI's provider setup (Maximo AI OAuth login, `managedEnv` key injection) to a hardcoded default like `maximo-pandora-3.8-nano`. That internal value was being read *before* the user's saved `settings.model`, silently clobbering an explicit `/model` selection every session. Model resolution now prefers `settings.model` over the internal `OPENAI_MODEL` env var (genuine user `MAXIMO_SYNTAX_MODEL`/`GEMINI_MODEL` overrides and `--model` still take precedence).
- **`/auto` permission mode now survives restart**: `/auto` (classifier), `/auto always-approve`, and `/auto off` previously set the mode only for the current session (`destination: 'session'`) without persisting, so the mode reset to default prompts on every launch. The mode is now written to `settings.permissions.defaultMode` (restored by `initialPermissionModeFromCLI` at startup). The always-approve confirm dialog's "for this session" option and the auto opt-in dialog's plain "enable" option remain session-only; "remember my choice" / "make it my default" persist.
- **Image reads no longer stall across providers**: images returned by `Read` are now forwarded as vision inputs for OpenAI-compatible Chat Completions providers (Maximo AI, MyTabulon, Cencori) and Codex Responses, with `API_TIMEOUT_MS` (10-minute default) covering both request headers and streaming bodies. Packaged builds also use image-header dimensions when optional image processors are unavailable, avoiding unnecessary compression retries.

## [0.1.19] - 2026-07-31

### Fixed

- **Auto-mode classifier stage 2 "unparseable" blocks**: the two-stage XML classifier now returns its verdict through the structured `classify_result` tool call (guaranteed JSON) instead of relying on a free-text `<block>` tag. Stage-2 responses that contained reasoning or trailing text — or had the verdict cut off by server-side adaptive thinking — previously failed the text parser and defaulted to `shouldBlock: true` for every action. The XML tag parser remains as a fallback, and a genuinely missing verdict still fails closed.
- **XML verdict parsing is now whitespace-tolerant**: `<block> yes</block>`, `<block>\nno\n</block>`, and truncated tags parse correctly, while lookalikes like `<block>nope</block>` still do not match (fail closed).
- **Classifier prompt no longer self-contradicts**: the output-format instruction previously required the response to begin with `<block>` while the stage-2 suffix simultaneously required `<thinking>` first — the instruction is now strict, non-contradictory, and explicitly states the transcript is not part of the response.
- **Token headroom for external classifier calls**: auto-mode classifier calls for Maximo AI / MyTabulon logins now pad `max_tokens` so server-enforced adaptive thinking cannot exhaust the budget before the verdict is emitted.

## [0.1.18] - 2026-07-31

### Added

- **Permission modes: auto (classifier) and always-approve (YOLO)**
  - Classifier **auto mode**: many tool calls are approved or blocked by a side-query safety classifier so interactive work needs fewer manual prompts. Available when logged in via **Maximo AI** or **MyTabulon**.
  - **Always-approve** (no classifier): full no-prompt mode for sandboxed/trusted environments; deny rules and hooks still apply.
  - TUI **`/auto`** picker to choose **Auto · classifier**, **Always-approve · no classifier**, or **Off** (restore default prompts). Aliases: `/yolo`, `/always-approve`, `/bypass-permissions`.
  - CLI flags: `--always-approve`, `--yolo` (aliases for `--dangerously-skip-permissions`); `--permission-mode auto` and `--enable-auto-mode` for classifier auto.
  - Classifier uses the **active selected model** and the same Maximo AI / MyTabulon login credentials (`sideQuery`). Optional override: `MAXIMO_AUTO_MODE_MODEL` / `MAXIMO_SYNTAX_AUTO_MODE_MODEL`.
  - Opt-in dialogs with clear **usage-pool warning** for classifier auto (extra API calls) and sandbox warning for always-approve.
  - TUI visibility: prompt footer shows the active mode (`◎ auto · classifier on` vs `⚠ always-approve · no classifier on`); Shift+Tab cycle toast; `/status` lists permission mode.
  - Build flag `TRANSCRIPT_CLASSIFIER` enabled for the open build (via Bun `features`), with Maximo-owned classifier system/permission prompt assets.
  - README section documenting permission modes, activation, and safety notes.

### Changed

- Expanded **read-only Bash allowlist** so routine version/help checks auto-allow under auto mode without a classifier call (e.g. `node -v`, `bun -v`, `npm -v`, and safe compounds like `node -v || bun -v || npm -v`), while still blocking dangerous suffixes such as `node -v --run …`.
- Auto-mode denial and system guidance now tell the agent to prefer dedicated tools (Read/Write/Edit/Grep/Glob) when Bash is blocked, instead of retrying the same shell command.
- Auto mode feature gate defaults to **opt-in** when remote GrowthBook config is absent, so open builds can enable auto after consent without a remote kill-switch defaulting everything off.

### Fixed

- **Web search routing**: the Maximo AI backend web-search endpoint is served at `/v1/api/web-search` (mounted at `/v1/api` in `run.js`) to bypass the globally-guarded `/api` prefix that returned 403. `WebSearchTool` now targets `/v1/api/web-search` for `api.maximoai.co` (MyTabulon's `/v1/web-search` unchanged).

### Fixed

- **Grep / ripgrep**: when the bundled `dist/vendor/ripgrep/…` binary is missing, the CLI falls back to system `rg` on `PATH`, then to a pure-JavaScript content search so Grep works on open builds without a vendored binary.
- Classifier auto mode model support is no longer limited to provider-specific model allowlists for Maximo/MyTabulon sessions; any selected model on an eligible login can drive the classifier.

## [0.1.17] - 2026-07-31

### Changed

- Web search no longer depends on the model provider's server-side search. `WebSearchTool` now calls the Maximo AI backend's Pandora (Exa-backed) web search endpoint over the API, routed by host: `/api/web-search` for `api.maximoai.co` and `/v1/web-search` for `api.mytabulon.com`.
- Web search is now available for both Maximo AI and MyTabulon logins. The Syntax AI controls search parameters (result count, type, content depth, domain filters) end-to-end via the backend.

### Fixed

- Web search is enabled only when a Maximo-issued credential is present, so pure Cencori logins no longer trigger broken provider searches.

## [0.1.16] - 2026-07-30

### Added

- Added Cencori as a login option. Users can connect with a Cencori API key (`csk_...`); it is OpenAI-compatible and routes through the existing OpenAI shim (`https://api.cencori.com/v1`).
- Added Cencori model listing and provider detection so connected users get Cencori models and chat requests target Cencori.
- Added `cencoriApiKey` and `openAIModel` fields to the global config and whitelist.

### Changed

- Cencori login no longer blocks on a failed `/v1/models` fetch. The key is persisted and login succeeds; a one-line note tells the user to pick a model when starting a session.
- API-key screens (Cencori, MyTabulon, Maximo AI) now accept pasted text (Cmd/Ctrl+V) via the bracketed-paste handler instead of silently dropping it.

### Fixed

- Fixed Escape not returning to the login selector from the Cencori key-entry screen.
- Fixed drag-and-drop image attachment failing for basename-only drops (e.g. from `~/Documents` or iCloud Drive). Dropped images now resolve and attach with the same preview and placeholder as copied-paste images.

### Added

- Added `/update` command to update Maximo Syntax to the latest published version via `npm install -g @maximoai/maximo-syntax-cli` (always pulls the `latest` dist-tag). Native and OS-package-manager installs are left to their own update channels.

## [0.1.15] - 2026-07-30

### Added

- Added MyTabulon Coding Plan sign-in through a secure browser OAuth flow, while retaining direct `mtb_live_` API-key setup.
- Added Coding Plan account, workspace, active-plan, model-catalog, and usage-pool integration through MyTabulon's `/v1/me`, `/v1/models`, and `/v1/coding-plan/usage` endpoints.
- Added per-model reasoning-effort discovery and selection. Maximo Syntax now displays and sends only the exact effort levels advertised for the selected model, including `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, and `ultra` where supported.
- Added native image attachments from clipboard paste and terminal drag-and-drop. Up to 10 images can be attached per prompt, with format, dimensions, original file size, and path shown before sending.
- Added `MAXIMO.md` as the primary project-instructions file while retaining compatibility with `AGENTS.md` and older instruction files for users migrating from other coding agents.

### Changed

- MyTabulon Coding Plan sessions now default to Maximo Atlas Preview. Maximo AI subscription and API-usage sessions default to Pandora 3.8 Nano.
- Image attachments preserve the original file bytes without compression or resizing and support payloads up to the 10 MB encoded API limit.
- Replaced the inherited mascot with the Maximo AI outline mark and updated the startup account, plan, and model presentation.
- Maximo Syntax keeps its runtime files and user configuration under Maximo-owned paths so it can coexist with other coding tools.
- The MyTabulon authorization completion page now clearly confirms successful authorization and tells the user when it is safe to return to the CLI.

### Fixed

- Fixed pasted and dropped image paths being inserted as plain text instead of being attached to the model request.
- Fixed multi-image attachment races, basename-only VS Code drops, quoted paths, escaped paths, and `file://` drops.
- Fixed image-first turns triggering immediate auto-compaction, losing the pixels, and producing answers based on unrelated transcript history.
- Fixed invalid provider output-token metadata collapsing the effective context window and forcing premature compaction.
- Fixed MyTabulon model selection showing stale Maximo models or missing the signed-in user's active Coding Plan.
- Fixed `/usage` for Coding Plan sessions so it reports the user's current plan and five-hour and weekly usage pools.
- Fixed the model picker reporting that effort was unsupported when the selected MyTabulon model advertises supported effort levels.
- Fixed Up/Down navigation in slash-command and attachment suggestion menus.
- Fixed suggestion focus styling so the accent color and cursor marker move with the active row while inactive rows remain neutral.
- Disabled the inherited marketplace auto-install startup hook and its failure notification.
- Removed inherited hardcoded model assumptions and account labels from active Maximo Syntax prompts and login UI.
- Fixed OAuth login choices appearing selected at the same time.

## [0.1.13] - 2026-06-05

### Changed

- Refreshed the startup terminal UI with Maximo branding, restored the "Move at Maximo Speed" tagline, and replaced the legacy mascot with a compact octopus mascot.
- Moved "Maximo AI account with subscription" to the first login option.
- Maximo model context, output, and auto-compact thresholds now come from `https://api.maximoai.co/v1/models`, with compact reserves derived from each model's own output-to-context ratio.

### Fixed

- Fixed Maximo AI subscription logins falling back to API usage billing when OAuth token responses omit scope metadata.
- Fixed the startup billing label for Maximo subscription sessions that run through the Maximo OpenAI-compatible endpoint.
- Fixed a post-login keyboard/input freeze by keeping the startup subscription label separate from request authentication, so Maximo OpenAI-compatible sessions continue using their configured API key.
- Fixed subscription plan labels so Plus, Prime, and Pro display as their actual Maximo plans.
- Fixed Recent Sessions and `/resume` falling back to empty when only the active session exists in the current project by loading all-project sessions before showing the empty state.

## [0.1.11] - 2026-04-10

### Fixed

- `/usage` command billing display corrections
  - Fixed wallet balance showing incorrect amounts (was dividing by 100 incorrectly)
  - Fixed duplicate currency symbol rendering (`$$4.90` → `$4.90 USD`)
  - Fixed React compiler cache variable syntax errors in BillingSection component

## [0.1.10] - 2026-04-10

### Added

- **Usage Command** (`/usage`) - Comprehensive token allocation and usage tracking
  - Subscription information display (plan type, status, next payment date)
  - Token allocations with progress bars:
    - Daily allocation window
    - 5-hour rolling window
    - Weekly allocation window
  - Fair usage warnings when approaching limits
  - Billing information (wallet balance, total spent, total deposited)
  - Lifetime statistics (total requests, tokens, costs breakdown)
  - Usage by model breakdown (last 30 days)
  - Daily usage history (last 30 days)
  - Works with both authentication methods:
    - **Option 1**: API key authentication (`x-api-key` header)
    - **Option 2**: OAuth authentication (`Authorization: Bearer` header)

### Changed

- Usage command is now always visible in suggestions (removed `availability` restriction)
- Improved authentication flow to support both API key and OAuth users for usage endpoints
- Updated usage service to allow API key users to fetch usage data (previously OAuth-only)
- Better fallback messaging when no usage data is available

---

## Version History

| Version | Date | Description |
|---------|------|-------------|
| 0.1.15 | 2026-07-30 | Added MyTabulon Coding Plan OAuth, usage/model metadata, per-model effort, native image attachments, and product de-collision fixes |
| 0.1.13 | 2026-06-05 | Refreshed startup UI, fixed subscription login billing/input behavior, and repaired session discovery |
| 0.1.11 | 2026-04-10 | Fixed billing display issues in `/usage` command |
| 0.1.10 | 2026-04-10 | Added comprehensive `/usage` command with dual auth support |
| 0.1.0 | 2026-03 | Initial release |

---

For a complete list of changes, see the [GitHub Releases](https://github.com/maximoai-co/maximo-syntax-cli/releases) page.
