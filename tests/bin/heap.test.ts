// C5: the CLI gets a bigger heap for itself without leaking NODE_OPTIONS.
import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
// @ts-ignore plain JS module
import { DEFAULT_TARGET_HEAP_MB, planMainHeap } from "../../bin/heap.mjs";
import { getHeapLevel, getMemoryThresholds } from "../../src/utils/memoryGuard";

const base = { heapLimitMb: 2096, totalMemMb: 16384, nodeOptions: "", execArgv: [] as string[], env: {} };

describe("planMainHeap", () => {
  test("raises a small default heap to 6 GB", () => {
    expect(planMainHeap(base)).toBe(DEFAULT_TARGET_HEAP_MB);
  });
  test("never asks for more than half the machine's memory", () => {
    expect(planMainHeap({ ...base, totalMemMb: 8192 })).toBe(4096);
    expect(planMainHeap({ ...base, totalMemMb: 4096 })).toBeNull();
  });
  test("leaves a big enough default alone", () => {
    expect(planMainHeap({ ...base, heapLimitMb: 8240 })).toBeNull();
    expect(planMainHeap({ ...base, heapLimitMb: 5800 })).toBeNull();
  });
  test("a heap flag from the user always wins", () => {
    expect(planMainHeap({ ...base, nodeOptions: "--max-old-space-size=3000" })).toBeNull();
    expect(planMainHeap({ ...base, nodeOptions: "--max_old_space_size=3000" })).toBeNull();
    expect(planMainHeap({ ...base, execArgv: ["--max-old-space-size=3000"] })).toBeNull();
  });
  test("MAXIMO_SYNTAX_HEAP_MB sets or turns off the restart", () => {
    expect(planMainHeap({ ...base, env: { MAXIMO_SYNTAX_HEAP_MB: "0" } })).toBeNull();
    expect(planMainHeap({ ...base, env: { MAXIMO_SYNTAX_HEAP_MB: "3072" } })).toBe(3072);
    expect(planMainHeap({ ...base, env: { MAXIMO_SYNTAX_HEAP_MB: "junk" } })).toBeNull();
  });
  test("never under Bun", () => {
    expect(planMainHeap({ ...base, isBun: true })).toBeNull();
  });
});

describe("memory guard thresholds", () => {
  const GB = 1024 ** 3;
  test("follow the heap ceiling", () => {
    const t = getMemoryThresholds(2 * GB);
    expect(getHeapLevel(1.1 * GB, t)).toBe("normal");
    expect(getHeapLevel(1.3 * GB, t)).toBe("high");
    expect(getHeapLevel(1.7 * GB, t)).toBe("critical");
    expect(getHeapLevel(1.85 * GB, t)).toBe("extreme");
  });
  test("fall back to fixed sizes when the ceiling is unknown", () => {
    const t = getMemoryThresholds(null);
    expect(getHeapLevel(1.4 * GB, t)).toBe("normal");
    expect(getHeapLevel(2.6 * GB, t)).toBe("critical");
  });
});

const binPath = path.resolve(import.meta.dir, "../../bin/maximo-syntax-cli");
const distExists = fs.existsSync(path.resolve(import.meta.dir, "../../dist/cli.mjs"));

function runNode(args: string[], env: Record<string, string | undefined>) {
  return new Promise<{ code: number | null; signal: string | null; stdout: string; stderr: string }>((resolve) => {
    const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv;
    const c = spawn("node", args, { env: clean });
    let stdout = "";
    let stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("exit", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

describe.skipIf(!distExists)("bin wrapper", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msc-heap-"));
  const probe = path.join(dir, "probe.mjs");
  fs.writeFileSync(
    probe,
    `import v8 from "node:v8";\nprocess.stderr.write("HEAP " + Math.round(v8.getHeapStatistics().heap_size_limit / 1048576) + " " + (process.env.NODE_OPTIONS ?? "") + "\\n");\n`
  );
  // Ask for 1 GB more than this machine's default so a restart is always due.
  const { execFileSync } = require("node:child_process") as typeof import("node:child_process");
  const defaultHeapMb = Number(
    execFileSync("node", ["-p", "Math.round(require('v8').getHeapStatistics().heap_size_limit/1048576)"], {
      env: { ...process.env, NODE_OPTIONS: "" },
    })
      .toString()
      .trim()
  );
  const wantMb = defaultHeapMb + 1024;
  const env: Record<string, string | undefined> = { ...process.env, NODE_OPTIONS: "", MAXIMO_SYNTAX_HEAP_MB: String(wantMb) };

  test(
    "restarts with the heap for the CLI only and keeps NODE_OPTIONS clean",
    async () => {
      // --bogus exits with an error; the point is which processes ran.
      const r = await runNode(["--import", probe, binPath, "--definitely-not-a-flag"], env);
      const heaps = r.stderr.split("\n").filter((l) => l.startsWith("HEAP "));
      expect(heaps.length).toBe(2);
      expect(Number(heaps[1]!.split(" ")[1])).toBeGreaterThanOrEqual(wantMb);
      for (const h of heaps) expect(h).not.toContain("max-old-space-size");
      expect(r.code).toBe(1);
    },
    30_000
  );

  test(
    "skips the restart for --version",
    async () => {
      const r = await runNode(["--import", probe, binPath, "--version"], env);
      expect(r.stderr.split("\n").filter((l) => l.startsWith("HEAP ")).length).toBe(1);
      expect(r.stdout).toContain("Maximo Syntax");
    },
    30_000
  );

  test(
    "a heap flag in NODE_OPTIONS is respected",
    async () => {
      const { MAXIMO_SYNTAX_HEAP_MB: _drop, ...rest } = env;
      const r = await runNode(["--import", probe, binPath, "--definitely-not-a-flag"], {
        ...rest,
        NODE_OPTIONS: "--max-old-space-size=1500",
      });
      const heaps = r.stderr.split("\n").filter((l) => l.startsWith("HEAP "));
      expect(heaps.length).toBe(1);
    },
    30_000
  );
});

describe("reexecWithHeap", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msc-reexec-"));
  const heapMod = path.resolve(import.meta.dir, "../../bin/heap.mjs");
  const child = path.join(dir, "child.mjs");
  fs.writeFileSync(
    child,
    `if (process.argv[2] === "exit") process.exit(Number(process.argv[3]));\nconsole.log("child-ready " + process.pid);\nsetInterval(() => {}, 1000);\n`
  );
  const parent = path.join(dir, "parent.mjs");
  fs.writeFileSync(
    parent,
    `import { reexecWithHeap } from ${JSON.stringify(pathToFileURL(heapMod).href)};\nawait reexecWithHeap(1024, ${JSON.stringify(child)}, process.argv.slice(2));\n`
  );

  test("passes the exit code through", async () => {
    const r = await runNode([parent, "exit", "7"], { ...process.env, NODE_OPTIONS: "" });
    expect(r.code).toBe(7);
  });

  test.skipIf(process.platform === "win32")(
    "SIGTERM to the wrapper stops the restarted process too",
    async () => {
      const p = spawn("node", [parent], { env: { ...process.env, NODE_OPTIONS: "" } });
      const childPid = await new Promise<number>((resolve) =>
        p.stdout.on("data", (d) => {
          const m = /child-ready (\d+)/.exec(String(d));
          if (m) resolve(Number(m[1]));
        })
      );
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) =>
        p.on("exit", (code, signal) => r({ code, signal }))
      );
      p.kill("SIGTERM");
      const res = await exited;
      expect(res.signal).toBe("SIGTERM");
      let alive = true;
      try {
        process.kill(childPid, 0);
      } catch {
        alive = false;
      }
      expect(alive).toBe(false);
    },
    20_000
  );
});
