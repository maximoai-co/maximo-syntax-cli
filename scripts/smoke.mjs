#!/usr/bin/env node
// Headless smoke test for the built CLI.
//
// 1. `--version` prints a version and exits 0.
// 2. A `-p` run against a tiny local OpenAI-compatible mock returns a
//    successful stream-json `result` event.
//
// Needs `bun run build` first. No network, no API key, no model spend.
import {
  assertBuilt,
  cleanEnv,
  makeHome,
  mockEnv,
  runCli,
  runPrompt,
  startMockModel,
} from "../tests/helpers/cliHarness.mjs";

const REPLY = "smoke-ok";

const fail = (msg, r) => {
  console.error(`smoke: FAIL ${msg}`);
  if (r) console.error(`exit=${r.code}\nstdout:\n${r.out.slice(-2000)}\nstderr:\n${r.err.slice(-2000)}`);
  process.exit(1);
};

try {
  assertBuilt();
} catch (e) {
  fail(e.message);
}

const home = makeHome();
try {
  const t0 = performance.now();
  const v = await runCli(["--version"], {
    env: cleanEnv({ HOME: home.home, MAXIMO_CONFIG_DIR: home.configDir }),
    timeoutMs: 30_000,
  });
  if (v.code !== 0 || !/\d+\.\d+\.\d+/.test(v.out)) fail("--version", v);
  console.log(`smoke: --version ok (${Math.round(performance.now() - t0)} ms): ${v.out.trim()}`);

  const mock = await startMockModel(() => ({ text: REPLY }));
  const t1 = performance.now();
  const p = await runPrompt("Reply with one word.", { env: mockEnv(home, mock) });
  await mock.close();
  const result = p.events.findLast((e) => e.type === "result");
  if (p.code !== 0 || !result || result.is_error || !String(result.result ?? "").includes(REPLY)) {
    fail("-p stream-json run", p);
  }
  console.log(`smoke: -p ok (${Math.round(performance.now() - t1)} ms, ${p.events.length} events)`);
} finally {
  home.cleanup();
}
