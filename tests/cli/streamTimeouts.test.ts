// C3: a stream that stops sending must not hang the CLI. The mock model
// keeps the connection open without finishing; with short limits the CLI
// gives up on the stream and asks again without streaming.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { assertBuilt, makeHome, mockEnv, runPrompt, startMockModel } from "../helpers/cliHarness.mjs";

const T = 60_000;
let home: ReturnType<typeof makeHome>;

beforeAll(() => {
  assertBuilt();
  home = makeHome();
});
afterAll(() => home?.cleanup());

async function runWithStall(stall: "before" | "after-first", extra: Record<string, string>) {
  const mock = await startMockModel((body: any) =>
    body.stream === true ? { stall, text: "partial" } : { text: "recovered-ok" }
  );
  try {
    const started = Date.now();
    const r = await runPrompt("hi", {
      env: mockEnv(home, mock, extra),
      timeoutMs: 45_000,
    });
    return { ...r, ms: Date.now() - started, mock };
  } finally {
    await mock.close();
  }
}

describe("stream watchdog", () => {
  test(
    "a stream that goes quiet after the first chunk is abandoned and retried",
    async () => {
      const r = await runWithStall("after-first", {
        MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS: "1500",
        MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS: "1500",
      });
      expect(r.signal).toBeNull();
      const result = r.events.find((e: any) => e.type === "result");
      expect(result?.subtype).toBe("success");
      expect(result?.result).toContain("recovered-ok");
      expect(r.mock.requests.some((b: any) => b.stream !== true)).toBe(true);
      expect(r.ms).toBeLessThan(30_000);
    },
    T
  );

  test(
    "a stream that never sends anything is abandoned after the first-chunk limit",
    async () => {
      const r = await runWithStall("before", {
        MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS: "1500",
      });
      expect(r.signal).toBeNull();
      expect(r.events.find((e: any) => e.type === "result")?.result).toContain("recovered-ok");
      expect(r.ms).toBeLessThan(30_000);
    },
    T
  );
});
