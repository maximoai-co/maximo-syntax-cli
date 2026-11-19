#!/usr/bin/env node
// Small live suite on a real model (Atlas 1.5) through the budget guard.
// Runs one task at a time; the guard serialises requests and enforces the cap.
//
//   node live/run-live.mjs --guard http://127.0.0.1:8899 --spend live/spend.jsonl \
//     --build 0.1.52=.builds/cli-0.1.52.mjs --build 0.2.0=.builds/cli-0.2.0.mjs [--runs 1] [--only a,b]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { runSyntax, syntaxEnv, freshConfigDir } from "../lib/runcli.mjs";
import { makeProject } from "../fixtures/make-project.mjs";
import { startShop } from "../fixtures/shop-site.mjs";
import { scenarios, mcpConfigFile } from "../scenarios.mjs";

const args = process.argv.slice(2);
const builds = [];
let guard = "http://127.0.0.1:8899";
let spendLog = "live/spend.jsonl";
let runs = 1;
let only = ["refactor", "log-triage", "browser-local", "learning"];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--build") {
    const [label, file] = args[++i].split("=");
    builds.push({ label, cli: path.resolve(file) });
  } else if (args[i] === "--guard") guard = args[++i];
  else if (args[i] === "--spend") spendLog = args[++i];
  else if (args[i] === "--runs") runs = Number(args[++i]);
  else if (args[i] === "--only") only = args[++i].split(",");
}
const here = path.dirname(new URL(import.meta.url).pathname);
const outFile = path.join(here, "..", "results", "live.json");
const report = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : { model: "maximo-atlas-1.5", runs: [] };

const spendRows = () =>
  fs.existsSync(spendLog)
    ? fs
        .readFileSync(spendLog, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

const findFiles = (dir, name) =>
  fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((p) => path.basename(String(p)) === name).map((p) => path.join(dir, String(p))) : [];

// Live checks look at the real answer and the real project.
const liveCheck = {
  refactor: (dir, res) => scenarios.refactor.check(dir, res),
  "log-triage": (_d, res) => {
    const t = res?.result?.result ?? "";
    return /req_270x/.test(t) && /pool/i.test(t) ? true : `answer: ${t.slice(0, 160)}`;
  },
  "browser-local": (_d, res) => {
    const t = res?.result?.result ?? "";
    return /T-4471/.test(t) && /\$?12(\.00)?/.test(t) ? true : `answer: ${t.slice(0, 160)}`;
  },
  learning: (_d, res) => {
    const t = res?.result?.result ?? "";
    return /0 errors|pass/i.test(t) ? true : `answer: ${t.slice(0, 160)}`;
  },
};

for (let r = 0; r < runs; r++) {
  for (const key of only) {
    const sc = scenarios[key];
    for (const build of builds) {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), `msc-live-${key}-`));
      const project = makeProject(path.join(work, "acme-shop"));
      const shop = sc.site ? await startShop() : null;
      const ctx = { shopUrl: shop?.url };
      const configDir = freshConfigDir(`live-${key}`);
      const cliArgs = ["--tools", "default"];
      if (sc.mcp) cliArgs.push("--mcp-config", mcpConfigFile(work, sc.mcp));
      const sessions = [];
      for (let s = 0; s < (sc.sessions ?? 1); s++) {
        const before = spendRows().length;
        const res = await runSyntax({
          cli: build.cli,
          cwd: project,
          prompt: typeof sc.prompt === "function" ? sc.prompt(ctx) : sc.prompt,
          args: cliArgs,
          timeoutMs: 600_000,
          env: syntaxEnv({ baseUrl: `${guard}/v1`, configDir, model: "maximo-atlas-1.5" }),
        });
        const rows = spendRows().slice(before);
        const sum = (f) => rows.reduce((a, x) => a + (f(x) ?? 0), 0);
        const checked = liveCheck[key](project, res);
        sessions.push({
          ok: res.code === 0 && checked === true,
          check: checked,
          exit: res.code,
          wallMs: Math.round(res.ms),
          requests: rows.length,
          input: sum((x) => x.usage?.prompt_tokens),
          cached: sum((x) => x.usage?.prompt_tokens_details?.cached_tokens),
          output: sum((x) => x.usage?.completion_tokens),
          costUSD: sum((x) => x.cost),
          numTurns: res.result?.num_turns,
          answer: (res.result?.result ?? "").slice(0, 400),
          // Which tools the model chose, in order (Code scripts shown by their first line).
          tools: res.events
            .filter((e) => e.type === "assistant")
            .flatMap((e) => (e.message?.content ?? []).filter((b) => b.type === "tool_use"))
            .map((b) => (b.name === "Code" ? `Code(${String(b.input?.description ?? b.input?.code ?? "").split("\n")[0].slice(0, 60)})` : b.name === "Browser" ? `Browser.${b.input?.action}` : b.name === "Bash" ? `Bash(${String(b.input?.command ?? "").split("\n")[0].slice(0, 60)})` : b.name === "ToolSearch" ? `ToolSearch(${b.input?.query})` : b.name)),
          stderr: res.code ? (res.stderr ?? "").slice(0, 400) : undefined,
          // Lessons saved so far (0.2.0), to see what the next session starts with.
          lessons: findFiles(configDir, "lessons.jsonl").flatMap((f) =>
            fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => {
              const x = JSON.parse(l);
              return `${x.lesson} (helpful ${x.helpful}, harmful ${x.harmful})`;
            }),
          ),
        });
        const last = sessions.at(-1);
        console.log(
          `${build.label} ${key} run ${report.runs.filter((x) => x.build === build.label && x.scenario === key).length + 1}${sc.sessions ? ` session ${s + 1}` : ""}: ${last.ok ? "ok" : "FAIL"} ${last.requests} req ${last.input} in (${last.cached} cached) ${last.output} out $${last.costUSD.toFixed(4)} ${last.wallMs} ms${last.ok ? "" : ` (${String(last.check).slice(0, 120)})`}`,
        );
      }
      await shop?.close();
      const runNo = report.runs.filter((x) => x.build === build.label && x.scenario === key).length + 1;
      report.runs.push({ build: build.label, scenario: key, run: runNo, date: new Date().toISOString(), sessions });
      fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
      // Keep the session transcripts (git-ignored) to see exactly what the model did.
      const keep = path.join(here, "..", "results", "raw", "live", `${build.label}-${key}-${runNo}`);
      const projects = path.join(configDir, "projects");
      const transcripts = fs.existsSync(projects) ? fs.readdirSync(projects, { recursive: true }).map(String).filter((p) => p.endsWith(".jsonl")) : [];
      for (const f of transcripts) {
        fs.mkdirSync(keep, { recursive: true });
        fs.copyFileSync(path.join(projects, f), path.join(keep, path.basename(f)));
      }
      try {
        execFileSync("pkill", ["-f", path.join(configDir, "browser-profile")]);
      } catch {}
      fs.rmSync(work, { recursive: true, force: true });
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }
}
const total = spendRows().reduce((a, x) => a + x.cost, 0);
console.log(`live suite done; guard total $${total.toFixed(4)}`);
