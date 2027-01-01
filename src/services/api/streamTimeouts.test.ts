import { describe, expect, test } from "bun:test";
import {
  DEFAULT_MAX_RETRY_AFTER_MS,
  DEFAULT_STREAM_FIRST_CHUNK_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  StreamIdleTimeoutError,
  getMaxRetryAfterMs,
  getStreamTimeouts,
  parseRetryAfterMs,
  readWithTimeouts,
} from "./streamTimeouts";
import { getRetryDelay } from "./withRetry";

describe("getStreamTimeouts", () => {
  test("on by default with 90 s idle and 5 min first chunk", () => {
    const t = getStreamTimeouts({});
    expect(t.enabled).toBe(true);
    expect(t.idleMs).toBe(DEFAULT_STREAM_IDLE_TIMEOUT_MS);
    expect(t.firstChunkMs).toBe(DEFAULT_STREAM_FIRST_CHUNK_TIMEOUT_MS);
  });
  test("can be switched off with the new or the old name", () => {
    expect(getStreamTimeouts({ MAXIMO_SYNTAX_DISABLE_STREAM_WATCHDOG: "1" }).enabled).toBe(false);
    expect(getStreamTimeouts({ CLAUDE_ENABLE_STREAM_WATCHDOG: "0" }).enabled).toBe(false);
    expect(getStreamTimeouts({ MAXIMO_SYNTAX_ENABLE_STREAM_WATCHDOG: "false" }).enabled).toBe(false);
  });
  test("reads limits from MAXIMO_ names, then the old CLAUDE_ name", () => {
    expect(getStreamTimeouts({ CLAUDE_STREAM_IDLE_TIMEOUT_MS: "5000" }).idleMs).toBe(5000);
    const t = getStreamTimeouts({
      MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS: "2000",
      CLAUDE_STREAM_IDLE_TIMEOUT_MS: "5000",
      MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS: "3000",
    });
    expect(t.idleMs).toBe(2000);
    expect(t.firstChunkMs).toBe(3000);
  });
  test("ignores junk values", () => {
    expect(getStreamTimeouts({ MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS: "abc" }).idleMs).toBe(
      DEFAULT_STREAM_IDLE_TIMEOUT_MS
    );
  });
});

function fakeReader(chunks: Array<{ delayMs: number; value?: string; done?: boolean }>) {
  let i = 0;
  let cancelled = false;
  return {
    get cancelled() {
      return cancelled;
    },
    read: () => {
      const c = chunks[i++];
      if (!c) return new Promise<ReadableStreamReadResult<Uint8Array>>(() => {});
      return new Promise<ReadableStreamReadResult<Uint8Array>>((r) =>
        setTimeout(
          () =>
            r(c.done ? { done: true, value: undefined } : { done: false, value: new TextEncoder().encode(c.value) }),
          c.delayMs
        )
      );
    },
    cancel: async () => {
      cancelled = true;
    },
  } as any;
}

describe("readWithTimeouts", () => {
  test("passes chunks through while they keep arriving", async () => {
    const reader = fakeReader([
      { delayMs: 5, value: "a" },
      { delayMs: 5, value: "b" },
      { delayMs: 5, done: true },
    ]);
    const read = readWithTimeouts(reader, { enabled: true, idleMs: 100, firstChunkMs: 100 });
    expect((await read()).done).toBe(false);
    expect((await read()).done).toBe(false);
    expect((await read()).done).toBe(true);
  });
  test("fails on the first read with phase first_chunk", async () => {
    const reader = fakeReader([]);
    const read = readWithTimeouts(reader, { enabled: true, idleMs: 1000, firstChunkMs: 20 });
    const err = await read().catch((e) => e);
    expect(err).toBeInstanceOf(StreamIdleTimeoutError);
    expect(err.phase).toBe("first_chunk");
    expect(reader.cancelled).toBe(true);
  });
  test("fails with phase idle once chunks stop", async () => {
    const reader = fakeReader([{ delayMs: 1, value: "a" }]);
    const read = readWithTimeouts(reader, { enabled: true, idleMs: 20, firstChunkMs: 1000 });
    await read();
    const err = await read().catch((e) => e);
    expect(err.phase).toBe("idle");
  });
  test("does nothing extra when switched off", async () => {
    const reader = fakeReader([{ delayMs: 30, done: true }]);
    const read = readWithTimeouts(reader, { enabled: false, idleMs: 1, firstChunkMs: 1 });
    expect((await read()).done).toBe(true);
  });
});

describe("Retry-After", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  test("parses seconds, decimals and HTTP dates", () => {
    expect(parseRetryAfterMs("7", now)).toBe(7000);
    expect(parseRetryAfterMs("1.5", now)).toBe(1500);
    expect(parseRetryAfterMs("Thu, 31 Dec 2026 12:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfterMs("Thu, 31 Dec 2026 11:00:00 GMT", now)).toBe(0);
  });
  test("rejects junk", () => {
    expect(parseRetryAfterMs(null, now)).toBeNull();
    expect(parseRetryAfterMs("", now)).toBeNull();
    expect(parseRetryAfterMs("soon", now)).toBeNull();
    expect(parseRetryAfterMs("-5", now)).toBeNull();
  });
  test("cap defaults to 5 minutes and can be changed", () => {
    expect(getMaxRetryAfterMs({})).toBe(DEFAULT_MAX_RETRY_AFTER_MS);
    expect(getMaxRetryAfterMs({ MAXIMO_SYNTAX_MAX_RETRY_AFTER_MS: "1000" })).toBe(1000);
  });
  test("getRetryDelay honours and caps the header", () => {
    expect(getRetryDelay(1, "3")).toBe(3000);
    expect(getRetryDelay(1, "86400")).toBe(DEFAULT_MAX_RETRY_AFTER_MS);
    expect(getRetryDelay(1, "3600", 32000, 6 * 3600 * 1000)).toBe(3_600_000);
    expect(getRetryDelay(1, "86400", 32000, 6 * 3600 * 1000)).toBe(6 * 3600 * 1000);
    const d = getRetryDelay(1, "not-a-number");
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThanOrEqual(32000);
  });
});
