#!/usr/bin/env node
// Free, reproducible harness benchmark: runs each scenario on each CLI build
// against the recording mock model and writes results/harness-<label>.json.
//
//   node run-harness.mjs --build 0.1.52=.builds/cli-0.1.52.mjs --build 0.2.0=../dist/cli.mjs [--runs 3] [--only refactor]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startMockLLM } from "./lib/mock-llm.mjs";
import { runSyntax, syntaxEnv, freshConfigDir } from "./lib/runcli.mjs";
import { costUSD } from "./lib/tokens.mjs";
import { makeProject } from "./fixtures/make-project.mjs";
import { startShop } from "./fixtures/shop-site.mjs";
import { scenarios, mcpConfigFile } from "./scenarios.mjs";

const args = process.argv.slice(2);
const builds = [];
let runs = 3;
let only = null;
let extraEnv = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--build") {
    const [label, file] = args[++i].split("=");
    builds.push({ label, cli: path.resolve(file) });
  } else if (args[i] === "--runs") runs = Number(args[++i]);
  else if (args[i] === "--only") only = args[++i].split(",");
  else if (args[i] === "--env") {
    const [k, v] = args[++i].split("=");
    extraEnv[k] = v;
  }
}
const here = path.dirname(new URL(import.meta.url).pathname);
const outDir = path.join(here, "results");
fs.mkdirSync(path.join(outDir, "raw"), { recursive: true });

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

// The Kydanet tool list is private, so it is not in the repo. Without it the
// two Kydanet tasks are skipped (see README, "Running it").
const hasKydanetTools = fs.existsSync(path.join(here, "fixtures", "kydanet-mcp-tools.json"));

for (const build of builds) {
  const report = { label: build.label, cli: build.cli, date: new Date().toISOString(), node: process.version, scenarios: {} };
  for (const [key, sc] of Object.entries(scenarios)) {
    if (only && !only.includes(key)) continue;
    if (sc.mcp === true && !hasKydanetTools) {
      console.log(`${build.label} ${key}: skipped, fixtures/kydanet-mcp-tools.json is not here`);
      continue;
    }
    const trials = [];
    for (let r = 0; r < runs; r++) {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), `msc-${key}-`));
      const project = makeProject(path.join(work, "acme-shop"));
      const logFile = path.join(outDir, "raw", `${build.label}-${key}-${r}.jsonl`);
      fs.rmSync(logFile, { force: true });
      const shop = sc.site ? await startShop() : null;
      const ctx = { shopUrl: shop?.url };
      const mock = await startMockLLM({ logFile, policy: (h) => sc.policy(h) });
      const configDir = freshConfigDir(key);
      const cliArgs = ["--tools", "default"];
      if (sc.mcp) cliArgs.push("--mcp-config", mcpConfigFile(work, sc.mcp));
      // Multi-session scenarios run the same prompt again in the same project
      // and config; only the last session is measured.
      let res;
      let firstSession = null;
      for (let s = 0; s < (sc.sessions ?? 1); s++) {
        if (s > 0) firstSession = { requests: mock.records.filter((x) => x.kind === "openai").length };
        mock.records.length = 0;
        res = await runSyntax({
          cli: build.cli,
          cwd: project,
          prompt: typeof sc.prompt === "function" ? sc.prompt(ctx) : sc.prompt,
          args: cliArgs,
          env: syntaxEnv({ baseUrl: `${mock.url}/v1`, configDir, extra: extraEnv }),
        });
      }
      await mock.close();
      await shop?.close();
      const reqs = mock.records.filter((x) => x.kind === "openai");
      const input = reqs.reduce((a, x) => a + x.prompt_tokens, 0);
      const cached = reqs.reduce((a, x) => a + x.cached_tokens, 0);
      const output = reqs.reduce((a, x) => a + x.completion_tokens, 0);
      const checked = sc.check ? sc.check(project, res) : true;
      trials.push({
        ok: res.code === 0 && res.result?.subtype === "success" && checked === true,
        check: checked,
        exit: res.code,
        resultText: res.result?.result?.slice(0, 300),
        wallMs: Math.round(res.ms),
        mockMs: reqs.reduce((a, x) => a + x.ms, 0),
        requests: reqs.length,
        input,
        cached,
        output,
        costUSD: costUSD({ input, cached, output }),
        firstPrompt: reqs[0]?.prompt_tokens ?? 0,
        firstTools: reqs[0]?.tools_tokens ?? 0,
        firstSystem: reqs[0]?.system_tokens ?? 0,
        toolCount: reqs[0]?.tool_count ?? 0,
        maxPrompt: Math.max(0, ...reqs.map((x) => x.prompt_tokens)),
        // Tool output the model is carrying at the end (after any masking).
        toolResultTokens: reqs.at(-1)?.tool_result_tokens ?? 0,
        // Tool output the model read over the whole task (sum of new results per request).
        toolResultTokensSeen: reqs.reduce((a, x) => a + (x.new_tool_result_tokens ?? 0), 0),
        perRequest: reqs.map((x) => ({ step: x.step, prompt: x.prompt_tokens, cached: x.cached_tokens, out: x.completion_tokens, tools: x.tool_count, toolsTok: x.tools_tokens })),
        stderr: res.code ? res.stderr : undefined,
        firstSessionRequests: firstSession?.requests,
      });
      fs.rmSync(work, { recursive: true, force: true });
      fs.rmSync(configDir, { recursive: true, force: true });
      process.stdout.write(`${build.label} ${key} #${r + 1}: ${trials.at(-1).ok ? "ok" : "FAIL"} ${trials.at(-1).requests} req, ${input} in (${cached} cached), ${trials.at(-1).wallMs} ms\n`);
    }
    const t0 = trials[0];
    report.scenarios[key] = {
      title: sc.title,
      okRate: trials.filter((t) => t.ok).length / trials.length,
      requests: t0.requests,
      input: t0.input,
      cached: t0.cached,
      output: t0.output,
      costUSD: t0.costUSD,
      firstPrompt: t0.firstPrompt,
      firstTools: t0.firstTools,
      firstSystem: t0.firstSystem,
      toolCount: t0.toolCount,
      maxPrompt: t0.maxPrompt,
      toolResultTokens: t0.toolResultTokens,
      toolResultTokensSeen: t0.toolResultTokensSeen,
      wallMsMedian: median(trials.map((t) => t.wallMs)),
      perRequest: t0.perRequest,
      trials,
    };
  }
  const file = path.join(outDir, `harness-${build.label}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`wrote ${file}`);
}
