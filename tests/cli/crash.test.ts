// C6: an uncaught error stops the CLI with a clear message after saving the
// transcript; the stack trace can be mapped back to src/ with the build's map.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertBuilt, makeHome, mockEnv, preloadArgs, runPrompt, startMockModel, usingBinary } from "../helpers/cliHarness.mjs";
// @ts-ignore plain JS
import { loadMap, symbolicate } from "../../scripts/symbolicate.mjs";

let home: ReturnType<typeof makeHome>;
let boom: string;

beforeAll(() => {
  assertBuilt();
  home = makeHome();
  boom = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "msc-boom-")), "boom.mjs");
  // Throws from a timer once the CLI is mid-request (the mock stalls).
  fs.writeFileSync(boom, `setTimeout(() => { throw new TypeError("boom from test"); }, Number(process.env.BOOM_AFTER_MS || 1500));\n`);
});
afterAll(() => home?.cleanup());

function findTranscripts(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".jsonl")) out.push(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

// Preloads a module into the CLI, which a native binary can't take.
describe.skipIf(usingBinary)("uncaught errors", () => {
  test(
    "stop the CLI with a clear message and keep the transcript",
    async () => {
      const mock = await startMockModel(() => ({ stall: "before" }));
      try {
        const r = await runPrompt("remember-this-prompt", {
          // Wait long enough for the transcript write on a busy machine.
          env: mockEnv(home, mock, { BOOM_AFTER_MS: "4000" }),
          preload: boom,
          timeoutMs: 30_000,
        });
        expect(r.code).toBe(1);
        expect(r.err).toContain("hit an unexpected error and stopped: TypeError: boom from test");
        expect(r.err).toContain("maximo --continue");
        const transcripts = findTranscripts(path.join(home.configDir, "projects"));
        expect(transcripts.some((f) => fs.readFileSync(f, "utf8").includes("remember-this-prompt"))).toBe(true);
      } finally {
        await mock.close();
      }
    },
    45_000
  );

  test(
    "MAXIMO_SYNTAX_CONTINUE_ON_ERROR=1 keeps the old log-and-continue behaviour",
    async () => {
      // The stream stalls after one chunk; the error fires during the stall,
      // then the watchdog retries without streaming and the run finishes.
      const mock = await startMockModel((body: any) =>
        body.stream === true ? { stall: "after-first", text: "partial" } : { text: "still-alive" }
      );
      try {
        const r = await runPrompt("hi", {
          env: mockEnv(home, mock, {
            MAXIMO_SYNTAX_CONTINUE_ON_ERROR: "1",
            BOOM_AFTER_MS: "1500",
            MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS: "3000",
          }),
          preload: boom,
          timeoutMs: 30_000,
        });
        expect(r.code).toBe(0);
        expect(r.events.find((e: any) => e.type === "result")?.result).toContain("still-alive");
      } finally {
        await mock.close();
      }
    },
    45_000
  );
});

describe("symbolicate", () => {
  const mapFile = path.resolve(import.meta.dir, "../../dist/cli.mjs.map");
  test.skipIf(!fs.existsSync(mapFile))("maps a dist position back to src/", () => {
    const map = loadMap(mapFile);
    const src = fs.readFileSync(path.resolve(import.meta.dir, "../../dist/cli.mjs"), "utf8");
    // Find the minified position of a known string literal and map it.
    const needle = "hit an unexpected error and stopped";
    const idx = src.indexOf(needle);
    expect(idx).toBeGreaterThan(0);
    const before = src.slice(0, idx);
    const line = before.split("\n").length;
    const col = idx - before.lastIndexOf("\n");
    const out = symbolicate(`    at x (/usr/lib/node_modules/pkg/dist/cli.mjs:${line}:${col})`, map);
    expect(out).toContain("src/utils/gracefulShutdown.ts:");
  });
});
