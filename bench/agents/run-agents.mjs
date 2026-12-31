#!/usr/bin/env node
// A8: multi-agent evals. Runs each task on each build, checks the answer
// against the task's facts, asks a judge model for a 0-1 score, and records
// requests, sub-agents, tool uses, tokens and cost.
//
// Live (costs money; point both at the budget guard in bench/live):
//   node agents/run-agents.mjs --base-url http://127.0.0.1:8899/v1 --model maximo-atlas-1.5 \
//     --judge-model maximo-atlas-1.5 --build main=../dist/cli.mjs [--build old=...] [--runs 3] [--only a,b]
// Dry run (free; a scripted model checks the wiring, no judge call):
//   node agents/run-agents.mjs --dry-run --build main=../dist/cli.mjs [--only a,b]
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { freshConfigDir, runSyntax, syntaxEnv } from "../lib/runcli.mjs";
import { buildJudgeMessages, callJudge } from "./judge.mjs";
import { checkTask, setupTask, TASKS } from "./tasks.mjs";

// Windows can still hold a folder just after the CLI exits; cleanup is best effort.
function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {}
}

function parseArgs(argv) {
  const o = { builds: [], runs: 1, only: null, dryRun: false, model: "maximo-atlas-1.5", baseUrl: "", apiKey: process.env.BENCH_API_KEY ?? "bench-key", judgeModel: "", judgeBaseUrl: "", out: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--build") {
      const [label, file] = argv[++i].split("=");
      o.builds.push({ label, cli: path.resolve(file) });
    } else if (a === "--runs") o.runs = Number(argv[++i]);
    else if (a === "--only") o.only = argv[++i].split(",");
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--model") o.model = argv[++i];
    else if (a === "--base-url") o.baseUrl = argv[++i];
    else if (a === "--judge-model") o.judgeModel = argv[++i];
    else if (a === "--judge-base-url") o.judgeBaseUrl = argv[++i];
    else if (a === "--out") o.out = argv[++i];
  }
  return o;
}

/** Numbers from a run's stream-json events. */
export function runStats(res) {
  const events = res.events ?? [];
  let agents = 0;
  let toolUses = 0;
  for (const e of events) {
    if (e.type !== "assistant") continue;
    for (const b of e.message?.content ?? []) {
      if (b.type !== "tool_use") continue;
      toolUses++;
      if (b.name === "Agent" || b.name === "Task") agents++;
    }
  }
  const subTools = events
    .filter((e) => e.type === "user" && e.tool_use_result?.totalToolUseCount !== undefined)
    .reduce((n, e) => n + e.tool_use_result.totalToolUseCount, 0);
  const u = res.result?.usage ?? {};
  return {
    ok: res.result?.subtype === "success",
    turns: res.result?.num_turns ?? null,
    subAgents: agents,
    toolUses: toolUses + subTools,
    inputTokens: u.input_tokens ?? null,
    outputTokens: u.output_tokens ?? null,
    costUSD: res.result?.total_cost_usd ?? null,
    seconds: Math.round(res.ms / 100) / 10,
  };
}

/** A plain string that matches a fact pattern (its first alternative). */
export function sampleFromPattern(pattern) {
  return pattern
    .split("|")[0]
    .replace(/\\b/g, "")
    .replace(/\.\?/g, "")
    .replace(/\(([^)|]*)[^)]*\)\??/g, "$1")
    .replace(/\\(.)/g, "$1");
}

/**
 * Dry-run model: the parent delegates to the task's first agent; the
 * sub-agent answers with the task's reference facts; the parent passes the
 * answer on. It only proves the wiring and the scoring work.
 */
function startScriptedModel(task) {
  const reply = (res, msg) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const id = "dry";
    const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: "dry", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    if (msg.tool) {
      res.write(chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call_dry", type: "function", function: { name: msg.tool.name, arguments: JSON.stringify(msg.tool.args) } }] }));
      res.write(chunk({}, "tool_calls"));
    } else {
      res.write(chunk({ role: "assistant", content: msg.text }));
      res.write(chunk({}, "stop"));
    }
    res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  };
  const factsText = task.facts.map(sampleFromPattern).join(", ");
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end('{"data":[]}');
      const body = JSON.parse(raw || "{}");
      const msgs = body.messages ?? [];
      const all = JSON.stringify(msgs);
      const last = msgs.at(-1);
      if (all.includes("DRY-SUB")) return reply(res, { text: `Found: ${factsText}` });
      if (last?.role === "tool") return reply(res, { text: `Answer: ${typeof last.content === "string" ? last.content.split("\nagentId:")[0] : JSON.stringify(last.content)}` });
      return reply(res, { tool: { name: "Agent", args: { description: "dry run", prompt: `DRY-SUB ${task.prompt}`, subagent_type: task.agents[0] } } });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise((r) => server.close(r)) })));
}

export async function main(argv = process.argv.slice(2)) {
  const o = parseArgs(argv);
  if (!o.builds.length) throw new Error("give at least one --build label=path/to/cli.mjs");
  if (!o.dryRun && !o.baseUrl) throw new Error("live runs need --base-url (use the budget guard in bench/live)");
  const tasks = TASKS.filter((t) => !o.only || o.only.includes(t.id));
  const rows = [];
  for (let r = 0; r < o.runs; r++) {
    for (const task of tasks) {
      for (const build of o.builds) {
        // The real path: on Windows os.tmpdir() can be a short 8.3 path, which
        // the CLI treats as suspicious.
        const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `msc-agents-${task.id}-`)));
        setupTask(task, work);
        const scripted = o.dryRun ? await startScriptedModel(task) : null;
        const configDir = freshConfigDir(`agents-${task.id}`);
        const env = syntaxEnv({ baseUrl: scripted?.url ?? o.baseUrl, model: o.dryRun ? "dry" : o.model, apiKey: o.apiKey, configDir });
        const res = await runSyntax({ cli: build.cli, cwd: work, prompt: task.prompt, env, timeoutMs: o.dryRun ? 60_000 : 600_000 });
        await scripted?.close();
        const answer = res.result?.result ?? "";
        const stats = runStats(res);
        // A dry run's scripted model edits nothing, so only the facts are checked.
        const check = checkTask(o.dryRun ? { ...task, check: undefined } : task, work, answer);
        let judge = null;
        if (!o.dryRun && o.judgeModel) {
          judge = await callJudge({ baseUrl: o.judgeBaseUrl || o.baseUrl, apiKey: o.apiKey, model: o.judgeModel }, buildJudgeMessages(task, answer, stats));
        }
        rows.push({ run: r + 1, task: task.id, kind: task.kind, build: build.label, check: check === true ? "pass" : check, judge, ...stats });
        console.log(`${build.label} ${task.id}: ${check === true ? "pass" : check}${judge?.score !== undefined ? ` judge ${judge.score}` : ""} (${stats.subAgents} agents, ${stats.toolUses} tools, $${stats.costUSD ?? "?"})`);
        removeDir(work);
        removeDir(configDir);
      }
    }
  }
  const out = o.out || path.join(path.dirname(new URL(import.meta.url).pathname), "..", "results", o.dryRun ? "agents-dry.json" : "agents.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ model: o.dryRun ? "dry-run" : o.model, judgeModel: o.judgeModel || null, date: new Date().toISOString(), rows }, null, 2));
  console.log(`\n${summaryTable(rows)}\nwrote ${out}`);
  return rows;
}

/** Markdown table per build: pass rate, mean judge score, cost, agents and tools. */
export function summaryTable(rows) {
  const by = new Map();
  for (const r of rows) {
    const b = by.get(r.build) ?? [];
    b.push(r);
    by.set(r.build, b);
  }
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const fmt = (n, d = 2) => (n === null || n === undefined ? "–" : n.toFixed(d));
  const lines = ["| Build | Pass | Judge score | Cost (USD) | Sub-agents | Tool uses |", "|---|---:|---:|---:|---:|---:|"];
  for (const [build, rs] of by) {
    const scores = rs.map((r) => r.judge?.score).filter((s) => typeof s === "number");
    const costs = rs.map((r) => r.costUSD).filter((c) => typeof c === "number");
    lines.push(`| ${build} | ${rs.filter((r) => r.check === "pass").length}/${rs.length} | ${fmt(mean(scores))} | ${fmt(costs.reduce((a, b) => a + b, 0), 4)} | ${fmt(mean(rs.map((r) => r.subAgents)), 1)} | ${fmt(mean(rs.map((r) => r.toolUses)), 1)} |`);
  }
  return lines.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
