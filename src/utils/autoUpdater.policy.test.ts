import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// C9: the real update engine against a fake npm, in a child process.
const fixture = path.join(import.meta.dir, "__fixtures__", "updateCheck.ts");
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function setup(view: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msc-upd-"));
  dirs.push(dir);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const log = path.join(dir, "npm.log");
  fs.writeFileSync(path.join(dir, "view.json"), JSON.stringify(view));
  fs.writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$1" = "view" ]; then cat "${path.join(dir, "view.json")}"; exit 0; fi\nif [ "$1" = "prefix" ]; then echo "${dir}/prefix"; exit 0; fi\nexit 1\n`,
    { mode: 0o755 }
  );
  return { dir, bin, log };
}

function run(s: ReturnType<typeof setup>, env: Record<string, string> = {}): Promise<any> {
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== "NODE_ENV" && k !== "DISABLE_AUTOUPDATER" && !/^(MAXIMO|CLAUDE|OPENCLAUDE)_/.test(k)) childEnv[k] = v;
  }
  Object.assign(childEnv, {
    MAXIMO_CONFIG_DIR: s.dir,
    HOME: s.dir,
    PATH: `${s.bin}${path.delimiter}${process.env.PATH}`,
    ...env,
  });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fixture], { env: childEnv });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => {
      try {
        resolve({ code, ...JSON.parse(out.trim().split("\n").pop() ?? "") });
      } catch {
        resolve({ code, out, err });
      }
    });
  });
}

const npmCalls = (log: string) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
const installs = (log: string) => npmCalls(log).filter((l) => /^(install|i) /.test(l));

describe.skipIf(process.platform === "win32")("update modes", () => {
  test("by default a newer release is announced, not installed", async () => {
    const s = setup({ version: "0.2.9" });
    const r = await run(s);
    expect(r.code).toBe(0);
    expect(r.result).toEqual({ version: "0.2.9", status: "update_available" });
    expect(r.pending).toBe("0.2.9");
    expect(installs(s.log)).toEqual([]);
    expect(npmCalls(s.log)[0]).toContain("@maximoai/maximo-syntax-cli@latest version maximoUpdate --json");
  }, 30000);

  test("on-start installs at startup but not on the in-session check", async () => {
    const s = setup({ version: "0.2.9" });
    const mid = await run(s, { MAXIMO_SYNTAX_AUTO_UPDATE_MODE: "on-start", TRIGGER: "interval" });
    expect(mid.result.status).toBe("update_available");
    const start = await run(s, { MAXIMO_SYNTAX_AUTO_UPDATE_MODE: "on-start", TRIGGER: "startup" });
    // Past the mode gate: it goes on to install (this test checkout counts
    // as a development build, which the installer refuses).
    expect(start.result.status).not.toBe("update_available");
  }, 30000);

  test("background mode keeps the old install-as-soon-as-found behaviour", async () => {
    const s = setup({ version: "0.2.9" });
    const r = await run(s, { MAXIMO_SYNTAX_AUTO_UPDATE_MODE: "background" });
    expect(r.result.status).not.toBe("update_available");
  }, 30000);

  test("the next channel reads the next dist-tag", async () => {
    const s = setup({ version: "0.3.0-beta.1" });
    fs.writeFileSync(path.join(s.dir, "settings.json"), JSON.stringify({ autoUpdatesChannel: "next" }));
    await run(s);
    expect(npmCalls(s.log)[0]).toContain("@maximoai/maximo-syntax-cli@next");
  }, 30000);

  test("Maximo's release metadata can hold an update back", async () => {
    const s = setup({ version: "0.2.9", maximoUpdate: { maxVersion: "0.2.4" } });
    const r = await run(s);
    expect(r.result).toEqual({ version: "0.2.4", status: "success" });
    expect(r.pending).toBeNull();
    expect(r.rollout).toEqual({ maxVersion: "0.2.4" });
  }, 30000);

  test("a critical security release past its cutoff installs even in notify mode", async () => {
    const s = setup({
      version: "0.2.9",
      maximoUpdate: { securityMinVersion: "0.2.6", securityCutoffDate: "2020-01-01T00:00:00Z" },
    });
    const r = await run(s);
    expect(r.result.status).not.toBe("update_available");
  }, 30000);

  test("already up to date clears a pending notice", async () => {
    const s = setup({ version: "0.2.9" });
    expect((await run(s)).pending).toBe("0.2.9");
    const r = await run(s, { FAKE_CURRENT_VERSION: "0.2.9" });
    expect(r.result).toEqual({ version: "0.2.9", status: "success" });
    expect(r.pending).toBeNull();
  }, 30000);
});
