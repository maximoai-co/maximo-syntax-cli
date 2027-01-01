import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { cleanEnv, makeHome, runCli } from "../helpers/cliHarness.mjs";

// C11: `maximo config doctor` and `maximo config schema`.
const home = makeHome();
afterAll(() => home.cleanup());
fs.writeFileSync(
  path.join(home.configDir, "settings.json"),
  JSON.stringify({ model: "test-model", env: { OPENAI_API_KEY: "sk-in-settings-secret" } })
);
const project = path.join(home.home, "project");
fs.mkdirSync(path.join(project, ".maximo"), { recursive: true });
fs.writeFileSync(path.join(project, ".maximo", "settings.json"), JSON.stringify({ model: "project-model" }));

const env = cleanEnv({
  HOME: home.home,
  USERPROFILE: home.home,
  MAXIMO_CONFIG_DIR: home.configDir,
  OPENAI_API_KEY: "sk-shell-secret",
  CLAUDE_STREAM_IDLE_TIMEOUT_MS: "5000",
  MAXIMO_SYNTAX_TYPO_SETTING: "1",
  NO_COLOR: "1",
});

describe("config doctor", () => {
  test("--json reports sources, winners, env and notices without secrets", async () => {
    const r = await runCli(["config", "doctor", "--json"], { env, cwd: project, timeoutMs: 60_000 });
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("sk-shell-secret");
    expect(r.out).not.toContain("sk-in-settings-secret");
    const report = JSON.parse(r.out);
    expect(report.settings.find((s: any) => s.key === "model")).toEqual({ key: "model", value: '"project-model"', source: "project" });
    expect(report.settings.find((s: any) => s.key === "env").source).toBe("user");
    expect(report.env.find((e: any) => e.name === "OPENAI_API_KEY").value).toBe("(set, hidden)");
    expect(report.legacy).toContainEqual({
      name: "CLAUDE_STREAM_IDLE_TIMEOUT_MS",
      replacement: "MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS",
      stillRead: true,
    });
    expect(report.unknown).toContain("MAXIMO_SYNTAX_TYPO_SETTING");
  }, 90_000);

  test("the text report explains notices and changes nothing", async () => {
    const before = fs.readFileSync(path.join(home.configDir, "settings.json"), "utf8");
    const r = await runCli(["config", "doctor"], { env, cwd: project, timeoutMs: 60_000 });
    expect(r.code).toBe(0);
    expect(r.out).toContain("model = \"project-model\"  (project)");
    expect(r.out).toContain("CLAUDE_STREAM_IDLE_TIMEOUT_MS is an older name. It still works; MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS is the current one.");
    expect(r.out).toContain("MAXIMO_SYNTAX_TYPO_SETTING isn't read by this version");
    expect(r.out).not.toContain("secret");
    expect(fs.readFileSync(path.join(home.configDir, "settings.json"), "utf8")).toBe(before);
  }, 90_000);

  test("config schema prints the settings.json JSON schema", async () => {
    const r = await runCli(["config", "schema"], { env, cwd: project, timeoutMs: 60_000 });
    expect(r.code).toBe(0);
    const schema = JSON.parse(r.out);
    expect(schema.properties.model).toBeDefined();
    expect(schema.properties.autoUpdateMode).toBeDefined();
  }, 90_000);

  test("works in CI with no API key set", async () => {
    // CI=true with no key made a startup migration throw, which stopped the
    // command before it ran: no output, exit 0.
    const ciHome = makeHome();
    try {
      const ciEnv = cleanEnv({
        HOME: ciHome.home,
        USERPROFILE: ciHome.home,
        MAXIMO_CONFIG_DIR: ciHome.configDir,
        CI: "true",
        NO_COLOR: "1",
      });
      const r = await runCli(["config", "schema"], { env: ciEnv, cwd: project, timeoutMs: 60_000 });
      expect(r.code).toBe(0);
      expect(JSON.parse(r.out).properties.model).toBeDefined();
    } finally {
      ciHome.cleanup();
    }
  }, 90_000);
});
