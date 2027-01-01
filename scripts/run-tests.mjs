#!/usr/bin/env node
// Runs every test file in the repo under `bun test`.
//
// Test files import either `bun:test` or `node:test`. Bun runs both, and it
// resolves the `.js` specifiers that point at `.ts` sources, which plain
// `node --test` cannot. Usage:
//   node scripts/run-tests.mjs            # everything
//   node scripts/run-tests.mjs src/tools  # only files under these paths
//   node scripts/run-tests.mjs --cli      # only tests/cli (needs dist/cli.mjs)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const cliOnly = argv.includes("--cli");
const filters = argv.filter((a) => a !== "--cli").map((p) => path.resolve(p));
// tests/cli drives the built CLI, so it runs separately, after a build.
const cliDir = path.join(root, "tests", "cli");
const SKIP = new Set(["node_modules", "dist", ".git", "bench", "reports"]);
const TEST_RE = /\.test\.(ts|tsx|mts|mjs)$/;

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (TEST_RE.test(entry.name)) out.push(full);
  }
  return out;
}

const files = walk(root, [])
  .filter((f) => (cliOnly ? f.startsWith(cliDir + path.sep) : !f.startsWith(cliDir + path.sep)))
  .filter((f) => !filters.length || filters.some((p) => f.startsWith(p)))
  .sort();

let unknown = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  if (!/["'](bun:test|node:test)["']/.test(src)) {
    console.error(`run-tests: ${path.relative(root, f)} imports neither bun:test nor node:test`);
    unknown++;
  }
}

if (!files.length) {
  console.error("run-tests: no test files matched");
  process.exit(1);
}

// bun treats bare names as filters, so pass explicit ./ paths with forward slashes.
const args = files.map((f) => "./" + path.relative(root, f).split(path.sep).join("/"));
console.log(`run-tests: ${files.length} test files`);
const r = spawnSync("bun", ["test", ...args], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exitCode = r.status === 0 && unknown === 0 ? 0 : 1;
