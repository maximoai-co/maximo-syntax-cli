// C1: the CLI no longer sends usage data, flag lookups or the user's key to
// Anthropic. These runs leave telemetry at its defaults (no
// DISABLE_NONESSENTIAL_TRAFFIC, no NODE_ENV=test) and record every outbound
// request through tests/helpers/netguard.mjs, which also keeps them offline.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertBuilt,
  makeHome,
  mockEnv,
  netguardPath,
  readNetLog,
  runPrompt,
  startMockModel,
  usingBinary,
} from "../helpers/cliHarness.mjs";

const T = 90_000;
let home: ReturnType<typeof makeHome>;
let mock: Awaited<ReturnType<typeof startMockModel>>;
let tmp: string;

beforeAll(async () => {
  assertBuilt();
  home = makeHome();
  mock = await startMockModel(() => ({ text: "telemetry-ok" }));
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "msc-net-"));
});

afterAll(async () => {
  await mock?.close();
  home?.cleanup();
  fs.rmSync(tmp, { recursive: true, force: true });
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
