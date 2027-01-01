# Maximo Syntax benchmarks

Two suites compare harness builds on the same tasks:

- **Mock suite**, free and reproducible. Every build talks to a recording mock model. Its scripted decisions use the tools each build offers, so the suite measures what the harness costs and how many round trips it needs. It does not measure how clever the model is.
- **Live suite**, small and capped. Real tasks on `maximo-atlas-1.5` go through a proxy that sends one request at a time and refuses any request that could push spend past the cap.

![Maximo Syntax CLI 0.2.0 benchmarks](results/maximo-syntax-0.2.0-benchmarks.png)

## Results: 0.1.52 against 0.2.0 (mock suite)

There were 3 runs per build and task, and all 48 passed. Token counts agree within 0.1% across runs. "Input" is every token the model was sent, added up over all requests (o200k tokenizer). Cost uses Atlas 1.5 list prices ($0.20 input, $0.03 cached, $1.00 output per million) with a 64-token prefix cache.

| Task | Input 0.1.52 | Input 0.2.0 | Change | Requests | Cost 0.1.52 | Cost 0.2.0 |
|---|---:|---:|---:|---:|---:|---:|
| Fixed prompt ("say hi") | 14,156 | 7,542 | −47% | 1 → 1 | $0.0028 | $0.0015 |
| Multi-file refactor (7 files + tests) | 77,097 | 15,417 | −80% | 5 → 2 | $0.0055 | $0.0019 |
| Log triage (4,000-line log) | 45,610 | 15,582 | −66% | 3 → 2 | $0.0043 | $0.0020 |
| Kydanet Agent turn (78 MCP tools) | 45,696 | 25,870 | −43% | 3 → 3 | $0.0053 | $0.0030 |
| Kydanet browser tools (9 actions) | 217,377 | 121,060 | −44% | 11 → 11 | $0.0124 | $0.0078 |
| Real Chrome task (7 steps) | 158,839 | 55,437 | −65% | 7 → 6 | $0.0110 | $0.0038 |
| Second session, lessons on | 57,166 | 15,294 | −73% | 4 → 2 | $0.0019 | $0.0006 |
| Long session (20 requests) | 683,946 | 552,090 | −19% | 20 → 20 | $0.0298 | $0.0247 |
| **All 8 tasks** | **1.30M** | **808K** | **−38%** | 54 → 47 | **$0.073** | **$0.045** |

Browser detail for the real Chrome task: page tokens read fell from 13,911 to 2,636 (−81%), and the peak context fell from 29K to 10.5K. Browser is always loaded in 0.2.0, so the task needs no ToolSearch lookup first (7 → 6 requests).

The fixed prompt is what every request re-sends before any work: 5,719 system tokens and 8,188 tool tokens in 0.1.52, against 2,161 and 5,059 in 0.2.0. It holds the same rules in fewer words (`MAXIMO_SYNTAX_LEAN_PROMPT=0` restores the long text). About 800 of 0.2.0's tool tokens are the always-loaded Browser.

The long session saves 19% of input tokens and 17% of cost. Most of what it re-sends is cached, and Lean Context now clears old tool results only once a conversation passes 48K tokens. An earlier build cleared them sooner and cut this task's input by 44%, but it cost more (cleared history breaks the cache), and live it hid results the model then fetched again.

### Fixed prompt of other harnesses

"Say hi" in the same project with an isolated home folder. The count is the largest request of the turn (system prompt, tools and messages), using the same tokenizer.

| Harness | Fixed prompt |
|---|---:|
| Claude Code 2.1.224 | 18,833 |
| Maximo Syntax 0.1.52 | 14,160 |
| Grok Build 1.0.30 | 11,984 |
| **Maximo Syntax 0.2.0** | **7,542** |

Codex CLI was not installed on the test machine, so it was not measured. `run-others.mjs` measures any harness it finds.

## Results: live on Atlas 1.5

There were 3 rounds of the same 4 tasks per version, run on the night of 18 to 19 November 2026, and all 24 runs passed. The rounds were interleaved (0.1.52, then 0.2.0, task by task), so both versions met the same server load. Each figure is the median of the 3 runs. Tokens are as Atlas counts them, and cost is at Atlas 1.5 list prices.

| Task | Requests | Input tokens | Output tokens | Cost | Wall time |
|---|---:|---:|---:|---:|---:|
| Multi-file refactor | 6 → 8 (+33%) | 221K → 150K (−32%) | 10,006 → 2,665 (−73%) | $0.029 → $0.012 (−57%) | 49 s → 44 s (−10%) |
| Log triage | 18 → 9 (−50%) | 965K → 278K (−71%) | 17,620 → 4,760 (−73%) | $0.065 → $0.023 (−65%) | 130 s → 46 s (−65%) |
| Real Chrome task | 7 → 6 (−14%) | 335K → 122K (−63%) | 2,056 → 1,404 (−32%) | $0.040 → $0.009 (−77%) | 42 s → 32 s (−23%) |
| Type check, two sessions | 10 → 10 (same) | 326K → 184K (−44%) | 6,504 → 3,258 (−50%) | $0.024 → $0.016 (−34%) | 60 s → 56 s (−6%) |

Across all 12 runs per version, cost fell from $0.497 to $0.218 (−56%), wall time from 850 s to 576 s (−32%), requests from 123 to 104 (−15%) and output tokens from 115K to 41K (−65%). This set cost $0.72. The image shows only the second session of the type check; the table adds both.

### What made the difference

The first live run of 0.2.0 saved 29% of cost and only 6% of wall time. These changes account for the rest:

- **Low effort by default.** 0.1.52 asks Atlas for medium effort, and Maximo serves medium as high. About 70% of Atlas's output is hidden reasoning, and each output token adds roughly 3.7 ms to a request, so reasoning is where the time goes. 0.2.0 now asks for low unless you choose a level. On the same build, low wrote 53% fewer output tokens and cost 29% less (set C), and in set D it cost 35% less and took 33% less time. Every task still passed. `/effort`, `--effort` or `MAXIMO_SYNTAX_ATLAS_EFFORT` pick medium, high, xhigh or max instead.
- **Tool calls that no longer fail.** Schemas sent to OpenAI-compatible APIs marked every parameter as required, so Atlas filled options it did not want with null or empty strings, and some calls were rejected. Maximo models now get the real optional parameters. A Grep call carries 3.8 parameters instead of 13, a Bash call 2 instead of 5, and rejected calls fell from 6 to 0.
- **Failed commands show their output.** A build stub erased the output of any command that failed, in 0.1.52 as well, so the model retried without knowing why. 0.2.0 shows it.
- **Browser is always loaded.** It no longer costs a tool-search round trip first, and its description asks for all of one page's actions in a single turn.
- **Lean Context waits until 48K tokens.** Clearing old results in a short task broke the prompt cache and hid evidence that the model then fetched again.
- **The prompt says to go straight to the point.** The leaner prompt had lost the rule against over-exploring. Without it 0.2.0 made more requests than 0.1.52 (112 against 109 in set B) and was no faster.

Where 0.2.0 is not better yet:

- **The refactor took more requests** (8 against 6), because Atlas checked its work with extra searches and test runs. It still cost 57% less and finished 10% sooner.
- **The type check is barely faster** (−6%). It makes the same 10 requests, and time per request is mostly fixed.
- **Lessons were not tested live.** Atlas 1.5 read `package.json` before running anything, so it never hit the failure that the lesson is about, and 0.2.0 saved no lessons in any round. The type-check row compares two sessions of the same task with no lesson in play. The mock suite's second-session task is the one that measures lessons.
- **Live runs vary a lot.** The same version needed 7 to 19 requests for log triage across the rounds, and 0.1.52 cost $0.254 in one set and $0.388 in the next on the same 12 tasks. Read single rows as samples.

### Earlier sets

Time per request drifted through the night: the median was 3.5 s in set B, 5.2 s in set C and 6.4 s in set D. Wall time therefore compares fairly only within one set, which is why set E ran both versions side by side.

| Set (UTC) | What changed in 0.2.0 | 0.1.52 | 0.2.0 |
|---|---|---:|---:|
| B, 22:18 | leaner prompt, medium effort | $0.254, 682 s | $0.193, 685 s |
| C, 22:52 | optional parameters, Browser always loaded, also tried at low effort | $0.388, 672 s | $0.310, 749 s; low: $0.221, 848 s |
| D, 23:31 | failed-command output, batching, prompt rule; default against low, 8 runs each | (set C) | $0.174, 577 s; low: $0.113, 389 s |
| E, 23:52 | final build, low effort by default, interleaved | $0.497, 850 s | $0.218, 576 s |

In set C one low-effort Chrome run failed when the proxy lost the network on the Mac ("fetch failed" before the request left), so that build passed 11 of 12. The guard charged it as if it had been sent.

Each set's results are in `results/0.2.0-set-b/`, `results/0.2.0-set-c/` and `results/0.2.0-set-d/`, and set E is `results/live.json`. Session transcripts stay in `results/raw/`, which is not committed. All live runs together, first builds included, came to $3.93 at list price through the guard, under a $5 cap. The guard's token counts match the Maximo usage log within about 1%.

## Running it

You need Node 20+ and, for the browser tasks, Chrome. Install the dependencies once:

```bash
cd bench && npm install
```

Build each version you want to compare and copy the bundle somewhere stable:

```bash
mkdir -p .builds && (cd .. && bun run build) && cp ../dist/cli.mjs .builds/cli-0.2.0.mjs
```

Run the mock suite. Each build writes `results/harness-<label>.json`:

```bash
node run-harness.mjs --build 0.1.52=.builds/cli-0.1.52.mjs --build 0.2.0=.builds/cli-0.2.0.mjs --runs 3
```

The two Kydanet tasks need `fixtures/kydanet-mcp-tools.json`, the tool list a Kydanet Agent sees. It is private, so it is not in the repo, and without it those two tasks are skipped. The results above were measured with it.

Measure the fixed prompt of any other installed harness. This writes `results/others.json`:

```bash
node run-others.mjs
```

Render the image. This writes `results/maximo-syntax-0.2.0-benchmarks.{html,png}`:

```bash
node report/make-image.mjs
```

### Live suite (this spends money)

Start the guard first. It reads the API key from `MAXIMO_API_KEY` or `~/.maximo.json`, never prints it, and refuses any request that could take total spend past `--cap`:

```bash
node live/guard-proxy.mjs --cap 4.00 --log live/spend.jsonl --port 8899
```

Then run the tasks. They go one at a time, and each one waits for the previous one to finish:

```bash
node live/run-live.mjs --guard http://127.0.0.1:8899 --spend live/spend.jsonl --build 0.1.52=.builds/cli-0.1.52.mjs --build 0.2.0=.builds/cli-0.2.0.mjs --runs 1
```

Every request is logged to `live/spend.jsonl` with its token usage and cost. Check the total against the usage page of your Maximo account.

## How it works

- `lib/mock-llm.mjs` is an OpenAI-compatible server. It records every request, counts its tokens and simulates a prefix cache. Each scenario's policy reads the tools on offer and picks what a capable model would do: a `Code` script where Code Mode exists, separate calls where it does not.
- `fixtures/` builds the test project (a small shop codebase with tests and a 4,000-line log), a local shop site for the browser tasks, a stub Kydanet MCP server with 78 tools (its tool list stays private), and a Playwright-style MCP browser that returns the whole page after every action, the way 0.1.52 browses.
- `scenarios.mjs` defines the eight tasks and how each one is checked. A run passes only if the project ends up right (for example, the tests pass after the refactor) or the answer holds the expected facts.
- `live/guard-proxy.mjs` keeps live spend safe. It allows one upstream request at a time, reads every stream to the end (a cut stream keeps billing), prices each request from the usage the API reports and checks the cap before sending. A request the upstream drops or cuts off is still logged and charged: the whole prompt at the uncached price plus at least 2,000 output tokens.

## Limits

- The mock suite fixes the model's decisions, so it shows the harness's share of the cost and the round trips it saves. It cannot show how often a real model picks the better path. The live suite covers that, but with few runs.
- Live runs vary from run to run. A single run per task is a sample, not an average.
- Maximo serves Atlas 1.5 from more than one upstream, and they count tokens differently (one about 2.1× o200k, one about 1.05×). Live token counts are therefore higher than mock ones and vary between requests of the same session; each upstream also keeps its own cache, so a session that moves between them loses its cached prefix. The ratios between versions still hold over several runs.

## Multi-agent evals

`agents/` holds 20 tasks that should be delegated to sub-agents: parallel
searches, reviews, running tests, edits, a long report, a follow-up to the
same agent, a turn limit and a read-only agent asked to edit. Each task builds
a small project, installs the agents it needs and lists the facts a correct
answer contains. A run is scored two ways:

- **Check:** the facts are in the answer and the task's own check passes (for
  example the files were really renamed). Free and repeatable.
- **Judge:** one model-graded prompt gives a 0 to 1 score, with accuracy,
  completeness and efficiency (was delegation sensible for the run's stats).
  Cost, tokens, sub-agents and tool uses are measured, not judged.

```sh
# Free: a scripted model checks the wiring (file checks are skipped).
node agents/run-agents.mjs --dry-run --build main=../dist/cli.mjs

# Live, through the budget guard (costs money):
node agents/run-agents.mjs --base-url http://127.0.0.1:8899/v1 --model maximo-atlas-1.5 \
  --judge-model maximo-atlas-1.5 --build main=../dist/cli.mjs --build old=.builds/cli-0.2.4.mjs --runs 3
```

Results go to `results/agents.json` with a table per build. Use it before and
after a sub-agent change (Explore and Plan, models per agent, long results,
nested agents) to decide with numbers. The judge still needs calibrating
against human ratings, and a Terminal-Bench subset is a later step.

## Startup benchmark

`node bench/startup.mjs` (or `bun run bench:startup`) times the built CLI with no network: `--version`, a `-p` round trip against a local mock model, and the interactive UI's first render (Linux and macOS, through `script`). It reports the median and p90 time and the median peak memory of each. `--check` fails when a median goes over `bench/startup-budget.json`; CI runs it on Linux. The budgets are loose on purpose, because shared CI machines are noisy; they catch big regressions, not small ones.

Baseline for 0.2.4 on a 4-core Linux machine (`results/startup-0.2.4-baseline.json`): `--version` 507 ms, `-p` 1,045 ms, first render 969 ms, with peak memory of 137, 202 and 202 MB.
