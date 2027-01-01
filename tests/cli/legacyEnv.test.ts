// X6: older variable names (ANTHROPIC_MODEL, CLAUDE_*, OPENCLAUDE_*) keep
// working, with one line on stderr naming the MAXIMO_SYNTAX_ ones.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { assertBuilt, makeHome, mockEnv, repoRoot, runPrompt, startMockModel } from "../helpers/cliHarness.mjs";

const T = 90_000;
let home: ReturnType<typeof makeHome>;

beforeAll(() => {
  assertBuilt();
  home = makeHome();
});
afterAll(() => home?.cleanup());

async function run(extra: Record<string, string>) {
  const mock = await startMockModel(() => ({ text: "legacy-ok" }));
  try {
    const r = await runPrompt("hi", { env: mockEnv(home, mock, extra), timeoutMs: 60_000 });
    return { ...r, models: mock.requests.map((b: any) => b.model) };
  } finally {
    await mock.close();
  }
}

const noticeCount = (err: string) => err.split("\n").filter((l) => l.startsWith("Maximo Syntax: ") && l.includes("older setting name")).length;

describe("X6: older variable names", () => {
  test("ANTHROPIC_MODEL still picks the model, with one notice on stderr and clean stdout", async () => {
    const r = await run({ ANTHROPIC_MODEL: "legacy-model-x" });
    expect(r.code).toBe(0);
    expect(r.models.length).toBeGreaterThan(0);
    expect(r.models.every((m: string) => m === "legacy-model-x")).toBe(true);
    expect(noticeCount(r.err)).toBe(1);
    expect(r.err).toContain("ANTHROPIC_MODEL -> MAXIMO_SYNTAX_MODEL");
    // Every stdout line is still a stream-json event.
    const lines = r.out.split("\n").filter(Boolean);
    expect(lines.length).toBe(r.events.length);
    expect(r.out).not.toContain("older setting name");
  }, T);

  test("MAXIMO_SYNTAX_MODEL picks the model and wins over the old name", async () => {
    const only = await run({ MAXIMO_SYNTAX_MODEL: "new-model-y" });
    expect(only.code).toBe(0);
    expect(only.models.every((m: string) => m === "new-model-y")).toBe(true);
    expect(noticeCount(only.err)).toBe(0);
    const both = await run({ MAXIMO_SYNTAX_MODEL: "new-model-y", ANTHROPIC_MODEL: "legacy-model-x" });
    expect(both.models.every((m: string) => m === "new-model-y")).toBe(true);
  }, T);

  test("the notice can be hidden, and names an Agent SDK sets get none", async () => {
    const hidden = await run({ ANTHROPIC_MODEL: "legacy-model-x", MAXIMO_SYNTAX_LEGACY_ENV_NOTICE_SHOWN: "1" });
    expect(hidden.code).toBe(0);
    expect(noticeCount(hidden.err)).toBe(0);
    const sdk = await run({ CLAUDE_AGENT_SDK_VERSION: "9.9.9" });
    expect(sdk.code).toBe(0);
    expect(noticeCount(sdk.err)).toBe(0);
  }, T);
});

describe("X6: fork names removed from the source", () => {
  test("no Anthropic staging or local-dev OAuth settings remain", () => {
    const oauth = fs.readFileSync(path.join(repoRoot, "src/constants/oauth.ts"), "utf8");
    const product = fs.readFileSync(path.join(repoRoot, "src/constants/product.ts"), "utf8");
    for (const s of ["staging.ant.dev", "CLAUDE_LOCAL_OAUTH", "STAGING_OAUTH_CONFIG", "getLocalOauthConfig", "localhost:8000"]) {
      expect(oauth).not.toContain(s);
    }
    expect(product).not.toContain("staging.ant.dev");
  });

  test("helpers no longer carry Anthropic in their names", () => {
    const auth = fs.readFileSync(path.join(repoRoot, "src/utils/auth.ts"), "utf8");
    expect(auth).toContain("export function getApiKeyWithSource(");
    expect(auth).toContain("export function isAccountAuthEnabled(");
    expect(auth).not.toMatch(/\bgetAnthropicApiKey(WithSource)?\b|\bisAnthropicAuthEnabled\b/);
  });

  test("the provider profile is .maximo-profile.json, and the old file is still read", () => {
    const launch = fs.readFileSync(path.join(repoRoot, "scripts/provider-launch.ts"), "utf8");
    const bootstrap = fs.readFileSync(path.join(repoRoot, "scripts/provider-bootstrap.ts"), "utf8");
    expect(bootstrap).toContain("'.maximo-profile.json'");
    expect(bootstrap).not.toContain("'.openclaude-profile.json'");
    expect(launch).toContain("'.maximo-profile.json'");
    expect(launch).toContain("'.openclaude-profile.json'");
  });
});
