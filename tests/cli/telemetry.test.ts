// C1: the CLI no longer sends usage data, flag lookups or the user's key to
// Anthropic. These runs leave telemetry at its defaults (no
// DISABLE_NONESSENTIAL_TRAFFIC, no NODE_ENV=test) and record every outbound
// request through tests/helpers/netguard.mjs, which also keeps them offline.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { assertBuilt, makeHome, mockEnv, netguardPath, readNetLog, runPrompt, startMockModel, usingBinary, tempDir, removeDir } from "../helpers/cliHarness.mjs";

const T = 90_000;
let home: ReturnType<typeof makeHome>;
let mock: Awaited<ReturnType<typeof startMockModel>>;
let tmp: string;

beforeAll(async () => {
  assertBuilt();
  home = makeHome();
  mock = await startMockModel(() => ({ text: "telemetry-ok" }));
  tmp = tempDir("msc-net-");
});

afterAll(async () => {
  await mock?.close();
  home?.cleanup();
  removeDir(tmp);
});

function defaultTelemetryEnv(extra: Record<string, string> = {}) {
  const env = mockEnv(home, mock, { ANTHROPIC_API_KEY: "sk-test-not-a-real-key" });
  delete env.MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC;
  delete env.DISABLE_TELEMETRY;
  delete env.NODE_ENV;
  return { ...env, ...extra };
}

const ANALYTICS_PATHS = /\/api\/(event_logging|eval|maximo_syntax\/metrics|maximo_syntax\/organizations\/metrics_enabled)/;

// Preloads a network recorder into the CLI, which a native binary can't take.
describe.skipIf(usingBinary)("telemetry defaults", () => {
  test(
    "a normal run sends no analytics or flag requests and no key leaves the machine",
    async () => {
      const netlog = path.join(tmp, "default.jsonl");
      const r = await runPrompt("hi", {
        env: defaultTelemetryEnv({ NETGUARD_FILE: netlog }),
        preload: netguardPath,
      });
      const result = r.events.find((e: any) => e.type === "result");
      expect(result?.subtype).toBe("success");

      const log = readNetLog(netlog);
      // The model call itself went through the guard.
      expect(log.some((e: any) => e.host.startsWith("127.0.0.1"))).toBe(true);
      const offMachine = log.filter((e: any) => !/^(127\.0\.0\.1|localhost)/.test(e.host));
      expect(offMachine.filter((e: any) => e.auth)).toEqual([]);
      expect(offMachine.filter((e: any) => /datadoghq\.com$/.test(e.host))).toEqual([]);
      expect(
        offMachine.filter((e: any) => /anthropic\.com$/.test(e.host) && ANALYTICS_PATHS.test(e.path))
      ).toEqual([]);
      // Nothing but model calls reached the mock server.
      expect(mock.other.filter((o: any) => o.method === "POST")).toEqual([]);
    },
    T
  );

  test(
    "X1: a run that uses WebFetch contacts no Anthropic or Claude host",
    async () => {
      const netlog = path.join(tmp, "webfetch.jsonl");
      let calls = 0;
      const fetcher = await startMockModel((body: any) => {
        calls++;
        const last = body.messages?.at(-1);
        if (last?.role === "tool") return { text: "fetch-done" };
        return { toolCalls: [{ name: "WebFetch", arguments: { url: "https://example.com/page", prompt: "summarise" } }] };
      });
      try {
        const env = mockEnv(home, fetcher, { ANTHROPIC_API_KEY: "sk-test-not-a-real-key", NETGUARD_FILE: netlog });
        delete env.MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC;
        delete env.NODE_ENV;
        const r = await runPrompt("fetch it", { env, preload: netguardPath, extraArgs: ["--allowedTools", "WebFetch"] });
        expect(r.events.find((e: any) => e.type === "result")?.subtype).toBe("success");
        expect(calls).toBeGreaterThan(1);
        const log = readNetLog(netlog);
        expect(log.some((e: any) => e.host.startsWith("example.com"))).toBe(true);
        expect(log.filter((e: any) => /(anthropic\.com|claude\.ai|claudeusercontent\.com)(:\d+)?$/.test(e.host))).toEqual([]);
      } finally {
        await fetcher.close();
      }
    },
    T
  );

  test(
    "opting in sends events only to the chosen endpoint, without the key",
    async () => {
      const netlog = path.join(tmp, "optin.jsonl");
      mock.other.length = 0;
      const r = await runPrompt("hi", {
        env: defaultTelemetryEnv({
          NETGUARD_FILE: netlog,
          MAXIMO_SYNTAX_TELEMETRY_ENDPOINT: `${mock.origin}/telemetry/events`,
        }),
        preload: netguardPath,
      });
      expect(r.events.find((e: any) => e.type === "result")?.subtype).toBe("success");

      const posts = mock.other.filter((o: any) => o.method === "POST" && o.url === "/telemetry/events");
      expect(posts.length).toBeGreaterThan(0);
      for (const p of posts) {
        expect(p.headers.authorization).toBeUndefined();
        expect(p.headers["x-api-key"]).toBeUndefined();
        expect(JSON.parse(p.body).events.length).toBeGreaterThan(0);
        expect(p.body).not.toContain("sk-test-not-a-real-key");
      }
      const offMachine = readNetLog(netlog).filter((e: any) => !/^(127\.0\.0\.1|localhost)/.test(e.host));
      expect(offMachine.filter((e: any) => e.auth)).toEqual([]);
      expect(offMachine.filter((e: any) => ANALYTICS_PATHS.test(e.path))).toEqual([]);
    },
    T
  );

  test(
    "DISABLE_TELEMETRY wins over a configured endpoint",
    async () => {
      mock.other.length = 0;
      const r = await runPrompt("hi", {
        env: defaultTelemetryEnv({
          DISABLE_TELEMETRY: "1",
          MAXIMO_SYNTAX_TELEMETRY_ENDPOINT: `${mock.origin}/telemetry/events`,
        }),
        preload: netguardPath,
      });
      expect(r.events.find((e: any) => e.type === "result")?.subtype).toBe("success");
      expect(mock.other.filter((o: any) => o.url.startsWith("/telemetry"))).toEqual([]);
    },
    T
  );
});

// X1: the endpoints that sent feedback, transcripts, org metrics checks, MCP
// registry lookups, WebFetch hostnames and Chrome traffic to Anthropic are gone
// from the built CLI.
test("X1: the bundle has no removed Anthropic endpoints", () => {
  const bundle = fs.readFileSync(path.join(import.meta.dir, "../../dist/cli.mjs"), "utf8");
  for (const gone of [
    "claude_cli_feedback",
    "shared_session_transcripts",
    "organizations/metrics_enabled",
    "mcp-registry/v0",
    "api/web/domain_info",
    "claudeusercontent.com",
    "status.anthropic.com",
    "anthropic.com/supported-countries",
    "github.com/anthropics/claude-code/issues",
  ]) {
    expect(bundle.includes(gone) ? gone : null).toBeNull();
  }
});

test("X4: no staff-only branches are left in the source", () => {
  const root = path.join(import.meta.dir, "../../src");
  const check = /(?:USER_TYPE\s*[!=]==?\s*['"]ant['"]|['"]external['"]\s*[!=]==?\s*['"]ant['"])/;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) {
        // Split on CRLF too: a Windows checkout may have it, and "." stops at "\r".
        fs.readFileSync(p, "utf8").split(/\r?\n/).forEach((line, i) => {
          const code = line.replace(/\/\/.*$/, "");
          if (!/^\s*\*/.test(line) && check.test(code)) hits.push(`${path.relative(root, p)}:${i + 1}`);
        });
      }
    }
  };
  walk(root);
  expect(hits).toEqual([]);
});

test("X4: setting USER_TYPE=ant unlocks nothing", async () => {
  const home = makeHome();
  const mock = await startMockModel([{ text: "done" }]);
  try {
    const r = await runPrompt("hi", { env: mockEnv(home, mock, { USER_TYPE: "ant" }) });
    expect(r.code).toBe(0);
    expect(String(r.out ?? "") + String(r.err ?? "")).not.toContain("ANT-ONLY");
    expect(r.events.find((e: any) => e.type === "result")?.subtype).toBe("success");
  } finally {
    await mock.close();
  }
}, T);

test("X3: only the four build flags still in use appear in the source", () => {
  const root = path.join(import.meta.dir, "../../src");
  const on = new Set(["VOICE_MODE", "COORDINATOR_MODE", "TRANSCRIPT_CLASSIFIER", "MESSAGE_ACTIONS"]);
  const off: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) {
        const code = fs.readFileSync(p, "utf8").split(/\r?\n/).filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).map((l) => l.replace(/\/\/.*$/, "")).join("\n");
        for (const m of code.matchAll(/\bfeature\(\s*['"]([A-Z0-9_]+)['"]\s*\)/g)) {
          if (!on.has(m[1]!)) off.push(`${path.relative(root, p)}: ${m[1]}`);
        }
      }
    }
  };
  walk(root);
  expect(off).toEqual([]);
  const build = fs.readFileSync(path.join(import.meta.dir, "../../scripts/build.ts"), "utf8");
  for (const flag of on) expect(build).toContain(`${flag}: true`);
});

test("X2: Anthropic screens and upsells are gone", () => {
  const root = path.join(import.meta.dir, "../../src");
  for (const p of [
    "services/api/grove.ts",
    "components/grove",
    "commands/privacy-settings",
    "services/api/referral.ts",
    "commands/passes",
    "services/api/overageCreditGrant.ts",
    "components/DesktopUpsell",
    "commands/desktop",
    "components/ClaudeCodeHint",
    "components/FeedbackSurvey",
    "components/LspRecommendation",
  ]) {
    expect(fs.existsSync(path.join(root, p))).toBe(false);
  }
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) {
        const code = fs.readFileSync(p, "utf8");
        for (const m of code.matchAll(/anthropic\.com\/(legal|news)\/[\w-]*|clau\.de\/desktop|\/api\/oauth\/organizations\/[^"'`]*\/referral/g)) {
          hits.push(`${path.relative(root, p)}: ${m[0]}`);
        }
      }
    }
  };
  walk(root);
  expect(hits).toEqual([]);
  const bundle = fs.readFileSync(path.join(import.meta.dir, "../../dist/cli.mjs"), "utf8");
  for (const s of ["anthropic.com/legal/terms", "maximo_syntax_grove", "/referral/eligibility", "guest passes"]) {
    expect(bundle.includes(s)).toBe(false);
  }
});

test("X2: hint tags are still removed from tool output", async () => {
  const { extractMaximoCodeHints } = await import("../../src/utils/claudeCodeHints.ts");
  const r = extractMaximoCodeHints('ok\n<claude-code-hint v="1" type="plugin" value="x@y" />\ndone', "tool --x");
  expect(r.stripped).not.toContain("claude-code-hint");
  expect(r.stripped).toContain("ok");
  expect(r.stripped).toContain("done");
});

test("X7: unused and stubbed packages are gone", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dir, "../../package.json"), "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.optionalDependencies };
  for (const name of ["@anthropic-ai/sandbox-runtime", "@growthbook/growthbook", "code-excerpt", "stack-utils"]) {
    expect(name in deps).toBe(false);
  }
  // Providers listed in the README stay.
  for (const name of ["@anthropic-ai/bedrock-sdk", "@anthropic-ai/vertex-sdk", "@anthropic-ai/foundry-sdk", "google-auth-library"]) {
    expect(name in deps).toBe(true);
  }
  const build = fs.readFileSync(path.join(import.meta.dir, "../../scripts/build.ts"), "utf8");
  for (const name of ["@anthropic-ai/sandbox-runtime", "code-excerpt", "stack-utils"]) {
    expect(build.includes(`"${name}"`)).toBe(false);
  }
  const src = path.join(import.meta.dir, "../../src");
  expect(fs.existsSync(path.join(src, "services/analytics/datadog.ts"))).toBe(false);
  const bundle = fs.readFileSync(path.join(import.meta.dir, "../../dist/cli.mjs"), "utf8");
  expect(bundle.includes("datadoghq.com")).toBe(false);
});
