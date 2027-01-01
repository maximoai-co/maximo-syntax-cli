import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../helpers/cliHarness.mjs";

// C12: the npm package carries only what the CLI runs, and everything the
// launcher imports is in it.
test("the published package holds exactly the runtime files", () => {
  const r = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: repoRoot,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  expect(r.status).toBe(0);
  const files = JSON.parse(r.stdout)[0].files.map((f: { path: string }) => f.path).sort();
  expect(files).toEqual(["CHANGELOG.md", "README.md", "bin/heap.mjs", "bin/maximo-syntax-cli", "dist/cli.mjs", "package.json"]);

  const launcher = fs.readFileSync(path.join(repoRoot, "bin", "maximo-syntax-cli"), "utf8");
  for (const m of launcher.matchAll(/import\(\s*["'](\.{1,2}\/[^"']+)["']/g)) {
    const rel = path.posix.join("bin", m[1]);
    expect(files).toContain(rel);
  }
}, 60_000);
