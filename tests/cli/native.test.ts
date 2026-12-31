import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { cleanEnv, makeHome, runCli, usingBinary } from "../helpers/cliHarness.mjs";

// C10: things only a native single-file build does. These run when the suite
// is pointed at one with MAXIMO_TEST_CLI_BINARY (see the native CI job).
const homes: ReturnType<typeof makeHome>[] = [];
afterAll(() => homes.forEach((h) => h.cleanup()));

function fakeNpm(version: string) {
  const home = makeHome();
  homes.push(home);
  const bin = path.join(home.home, "bin");
  fs.mkdirSync(bin);
  const log = path.join(home.home, "npm.log");
  fs.writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$1" = "view" ]; then echo '{"version":"${version}"}'; exit 0; fi\nexit 1\n`,
    { mode: 0o755 }
  );
  const env = cleanEnv({
    HOME: home.home,
    USERPROFILE: home.home,
    MAXIMO_CONFIG_DIR: home.configDir,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    NO_COLOR: "1",
  });
  delete env.DISABLE_AUTOUPDATER;
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
  return { env, calls };
}

describe.skipIf(!usingBinary || process.platform === "win32")("native build", () => {
  test("`update` points to the download page instead of installing through npm", async () => {
    const npm = fakeNpm("999.0.0");
    const r = await runCli(["update"], { env: npm.env, timeoutMs: 60_000 });
    expect(r.code).toBe(0);
    expect(r.out).toContain("New version available: 999.0.0");
    expect(r.out).toContain("github.com/maximoai-co/maximo-syntax-cli/releases/latest");
    expect(npm.calls().filter((l) => /^(install|i) /.test(l))).toEqual([]);
  }, 90_000);

  test("`update` says when the build is current", async () => {
    const npm = fakeNpm("0.0.1");
    const r = await runCli(["update"], { env: npm.env, timeoutMs: 60_000 });
    expect(r.code).toBe(0);
    expect(r.out).toContain("up to date");
  }, 90_000);
});
