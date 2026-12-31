#!/usr/bin/env node
// Runs `tsc --noEmit` and fails only on type errors that are not already
// recorded in scripts/typecheck-baseline.json.
//
// The code base carries a few thousand older type errors. Rather than block
// CI on all of them, this ratchet fails when any file gains errors, and
// tells you when a file drops below its baseline so the baseline can shrink.
//   node scripts/typecheck.mjs            # check against the baseline
//   node scripts/typecheck.mjs --update   # rewrite the baseline
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = path.join(root, "scripts", "typecheck-baseline.json");
const update = process.argv.includes("--update");

const tscBin = path.join(root, "node_modules", "typescript", "bin", "tsc");
const r = spawnSync(process.execPath, [tscBin, "--noEmit", "--pretty", "false"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});
if (r.error) throw r.error;

const counts = {};
const lines = (r.stdout + r.stderr).split(/\r?\n/);
const byFile = {};
for (const line of lines) {
  const m = /^(.+?)\(\d+,\d+\): error (TS\d+):/.exec(line);
  if (!m) continue;
  const file = m[1].split(path.sep).join("/");
  counts[file] = (counts[file] ?? 0) + 1;
  (byFile[file] ??= []).push(line);
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);

if (update) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + "\n");
  console.log(`typecheck: baseline written (${total} errors in ${Object.keys(counts).length} files)`);
  process.exit(0);
}

const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const worse = [];
const better = [];
for (const [file, n] of Object.entries(counts)) {
  const base = baseline[file] ?? 0;
  if (n > base) worse.push([file, base, n]);
}
for (const [file, base] of Object.entries(baseline)) {
  const n = counts[file] ?? 0;
  if (n < base) better.push([file, base, n]);
}

const baseTotal = Object.values(baseline).reduce((a, b) => a + b, 0);
console.log(`typecheck: ${total} errors (baseline ${baseTotal})`);
if (better.length) {
  console.log(`typecheck: ${better.length} files improved; run with --update to lower the baseline`);
}
if (worse.length) {
  console.error(`typecheck: ${worse.length} files have new type errors:`);
  for (const [file, base, n] of worse) {
    console.error(`  ${file}: ${base} -> ${n}`);
    for (const l of byFile[file]) console.error(`    ${l}`);
  }
  process.exit(1);
}
