#!/usr/bin/env node
// Startup benchmark for the built CLI (dist/cli.mjs).
//
// Measures, over several runs each, the median and p90 of:
//   - version:      time to `--version`
//   - print:        a `-p` round trip against a local mock model
//   - first_render: time to the interactive UI's first render (needs `script`
//                   for a pseudo-terminal, so Linux and macOS only)
// and the median peak resident memory of each.
//
//   node bench/startup.mjs                 # print a table
//   node bench/startup.mjs --runs 20       # more runs
//   node bench/startup.mjs --json out.json # also write the numbers
//   node bench/startup.mjs --check         # fail if a median is over budget
//   node bench/startup.mjs --via-bin       # start through bin/maximo-syntax-cli
//                                          # (what users run; uses the compile cache)
//   node bench/startup.mjs --binary dist/native/maximo-syntax-linux-x64
//                                          # time a native single-file build
//
// Budgets live in bench/startup-budget.json. They are deliberately loose
// (shared CI machines are noisy) and exist to catch large regressions, such
// as a heavy module landing on the startup path.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertBuilt, cleanEnv, cliPath, makeHome, mockEnv, startMockModel } from "../tests/helpers/cliHarness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const probe = path.join(here, "lib", "rss-probe.mjs");
const budgetPath = path.join(here, "startup-budget.json");

const args = process.argv.slice(2);
const entry = args.includes("--via-bin")
  ? fileURLToPath(new URL("../bin/maximo-syntax-cli", import.meta.url))
  : cliPath;
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const runs = Math.max(1, Number(opt("--runs", "7")));
// --binary <path>: time a native single-file build (scripts/build-native.mjs).
// It can't load the memory probe, so the memory column only covers first render.
const binary = opt("--binary", null) ? path.resolve(opt("--binary", null)) : null;
/** Command and arguments that start the CLI with `cliArgs`. */
const launch = (cliArgs) => (binary ? [binary, cliArgs] : [process.execPath, ["--import", probe, entry, ...cliArgs]]);
const jsonOut = opt("--json", null);
const check = args.includes("--check");

if (!binary) assertBuilt();

function percentile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
const median = (v) => percentile(v, 50);

function timed(command, argv, env, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const child = spawn(command, argv, { env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      const ms = performance.now() - t0;
      if (code !== 0) reject(new Error(`${argv.join(" ")} exited ${code}: ${err.slice(-500)}`));
      else resolve(ms);
    });
  });
}

const home = makeHome();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "msc-bench-"));
const rssFile = path.join(tmp, "rss");
const readRssMb = () => {
  // One line per process (see bench/lib/rss-probe.mjs); report the largest,
  // then clear the file for the next run.
  let text = "";
  try {
    text = fs.readFileSync(rssFile, "utf8");
  } catch {}
  fs.rmSync(rssFile, { force: true });
  const kb = text.split("\n").filter(Boolean).map(Number).filter(Number.isFinite);
  return kb.length ? Math.round(Math.max(...kb) / 1024) : null;
};

async function measure(name, once) {
  // One warm-up run so disk caches don't skew the first sample.
  await once();
  const times = [];
  const rss = [];
  for (let i = 0; i < runs; i++) {
    const r = await once();
    times.push(r.ms);
    if (r.rssMb) rss.push(r.rssMb);
  }
  return { name, median_ms: Math.round(median(times)), p90_ms: Math.round(percentile(times, 90)), peak_rss_mb: rss.length ? median(rss) : null };
}

const results = [];
try {
  const baseEnv = cleanEnv({
    HOME: home.home,
    USERPROFILE: home.home,
    MAXIMO_CONFIG_DIR: home.configDir,
    MAXIMO_BENCH_RSS_FILE: rssFile,
    DISABLE_AUTOUPDATER: "1",
  });

  results.push(
    await measure("version", async () => ({
      ms: await timed(...launch(["--version"]), baseEnv),
      rssMb: binary ? null : readRssMb(),
    }))
  );

  const mock = await startMockModel(() => ({ text: "bench-ok" }));
  try {
    const env = { ...mockEnv(home, mock), MAXIMO_BENCH_RSS_FILE: rssFile };
    results.push(
      await measure("print", async () => ({
        ms: await timed(...launch(["-p", "hi"]), env),
        rssMb: binary ? null : readRssMb(),
      }))
    );

    const hasScript = process.platform !== "win32" && spawnSync("script", ["--version"]).error === undefined;
    if (hasScript) {
      const report = path.join(tmp, "render.json");
      const renderEnv = {
        ...env,
        MAXIMO_SYNTAX_EXIT_AFTER_FIRST_RENDER: "1",
        MAXIMO_SYNTAX_FIRST_RENDER_REPORT: report,
        TERM: "xterm-256color",
      };
      const cmd = binary ? `"${binary}"` : `"${process.execPath}" "${entry}"`;
      // util-linux and BSD `script` take different arguments.
      const scriptArgs = process.platform === "darwin" ? ["-q", "/dev/null", "sh", "-c", cmd] : ["-qec", cmd, "/dev/null"];
      results.push(
        await measure("first_render", async () => {
          fs.rmSync(report, { force: true });
          await timed("script", scriptArgs, renderEnv);
          const r = JSON.parse(fs.readFileSync(report, "utf8"));
          return { ms: r.firstRenderMs, rssMb: Math.round(r.maxRssKb / 1024) };
        })
      );
    } else {
      console.log("first_render: skipped (no `script` for a pseudo-terminal on this platform)");
    }
  } finally {
    await mock.close();
  }
} finally {
  home.cleanup();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nStartup benchmark (${runs} runs each, node ${process.version}, ${process.platform}-${process.arch})`);
console.table(Object.fromEntries(results.map(({ name, ...r }) => [name, r])));

if (jsonOut) {
  fs.writeFileSync(jsonOut, JSON.stringify({ runs, node: process.version, platform: `${process.platform}-${process.arch}`, results }, null, 2) + "\n");
}

if (check) {
  const budget = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
  const over = [];
  for (const r of results) {
    const b = budget[r.name];
    if (!b) continue;
    if (b.median_ms && r.median_ms > b.median_ms) over.push(`${r.name}: median ${r.median_ms} ms > budget ${b.median_ms} ms`);
    if (b.peak_rss_mb && r.peak_rss_mb && r.peak_rss_mb > b.peak_rss_mb) {
      over.push(`${r.name}: peak memory ${r.peak_rss_mb} MB > budget ${b.peak_rss_mb} MB`);
    }
  }
  if (over.length) {
    console.error("startup budget exceeded:\n  " + over.join("\n  "));
    process.exit(1);
  }
  console.log("startup budget: ok");
}
