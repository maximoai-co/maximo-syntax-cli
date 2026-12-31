import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// C7: background config writes (MAXIMO_SYNTAX_ASYNC_CONFIG_WRITES=1).
const fixture = path.join(import.meta.dir, "__fixtures__", "configWriter.ts");
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function configDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "msc-cfg-"));
  dirs.push(d);
  return d;
}

function run(dir: string, env: Record<string, string>): Promise<{ code: number | null; out: any; err: string }> {
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== "NODE_ENV" && !/^(MAXIMO|CLAUDE|OPENCLAUDE)_/.test(k)) childEnv[k] = v;
  }
  Object.assign(childEnv, { MAXIMO_CONFIG_DIR: dir, ...env });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fixture], { env: childEnv });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => {
      let parsed: any = null;
      try {
        parsed = JSON.parse(out.trim().split("\n").pop() ?? "");
      } catch {}
      resolve({ code, out: parsed, err });
    });
  });
}

const readConfig = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, ".maximo.json"), "utf8"));
const ON = { MAXIMO_SYNTAX_ASYNC_CONFIG_WRITES: "1" };

describe("background config writes", () => {
  test("many saves are applied in memory at once and written as one file write", async () => {
    const dir = configDir();
    const r = await run(dir, { ...ON, KEY: "a", COUNT: "40" });
    expect(r.code).toBe(0);
    expect(r.out.inMemory).toBe(39);
    expect(r.out.writesBeforeFlush).toBe(0);
    expect(r.out.writes).toBe(1);
    expect(readConfig(dir).a).toBe(39);
    expect(fs.readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  }, 30000);

  test("pending saves are written when the process exits", async () => {
    const dir = configDir();
    const r = await run(dir, { ...ON, KEY: "b", COUNT: "5", MODE: "exit" });
    expect(r.code).toBe(0);
    expect(readConfig(dir).b).toBe(4);
  }, 30000);

  test("two processes saving at the same time keep both changes", async () => {
    const dir = configDir();
    fs.writeFileSync(path.join(dir, ".maximo.json"), JSON.stringify({ existing: true }));
    const results = await Promise.all(
      ["x", "y", "z"].map((KEY) => run(dir, { ...ON, KEY, COUNT: "20" }))
    );
    for (const r of results) expect(r.code).toBe(0);
    const cfg = readConfig(dir);
    expect([cfg.x, cfg.y, cfg.z, cfg.existing]).toEqual([19, 19, 19, true]);
  }, 30000);

  test.skipIf(process.platform === "win32")("a symlinked config file stays a symlink", async () => {
    const dir = configDir();
    const real = path.join(dir, "dotfiles-maximo.json");
    fs.writeFileSync(real, JSON.stringify({ keep: 1 }));
    fs.symlinkSync(real, path.join(dir, ".maximo.json"));
    const r = await run(dir, { ...ON, KEY: "c", COUNT: "3" });
    expect(r.code).toBe(0);
    expect(fs.lstatSync(path.join(dir, ".maximo.json")).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(real, "utf8"))).toMatchObject({ keep: 1, c: 2 });
  }, 30000);

  test("with the switch off, each save writes straight away as before", async () => {
    const dir = configDir();
    const r = await run(dir, { KEY: "d", COUNT: "3" });
    expect(r.code).toBe(0);
    expect(r.out.writesBeforeFlush).toBeGreaterThan(0);
    expect(readConfig(dir).d).toBe(2);
  }, 30000);
});
