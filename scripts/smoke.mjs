#!/usr/bin/env node
// Headless smoke test for the built CLI.
//
// 1. `--version` prints a version and exits 0.
// 2. A `-p` run against a tiny local OpenAI-compatible mock returns a
//    successful stream-json `result` event.
//
// Needs `bun run build` first. No network, no API key, no model spend.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const cli = path.join(root, "dist", "cli.mjs");
if (!fs.existsSync(cli)) {
  console.error("smoke: dist/cli.mjs is missing. Run `bun run build` first.");
  process.exit(1);
}

const REPLY = "smoke-ok";

/** Minimal OpenAI-compatible server: every chat completion answers REPLY. */
function startMock() {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.method === "GET" && req.url.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "smoke-model", object: "model" }] }));
        return;
      }
      if (req.method !== "POST" || !req.url.includes("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      let stream = false;
      try {
        stream = JSON.parse(body || "{}").stream === true;
      } catch {}
      const usage = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 };
      if (!stream) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "cmpl-smoke",
            object: "chat.completion",
            model: "smoke-model",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: REPLY } }],
            usage,
          })
        );
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const chunk = (delta, finish = null, extra = {}) =>
        res.write(
          `data: ${JSON.stringify({
            id: "cmpl-smoke",
            object: "chat.completion.chunk",
            model: "smoke-model",
            choices: [{ index: 0, delta, finish_reason: finish }],
            ...extra,
          })}\n\n`
        );
      chunk({ role: "assistant", content: REPLY });
      chunk({}, "stop", { usage });
      res.end("data: [DONE]\n\n");
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function run(args, env, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

function cleanEnv(extra) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(MAXIMO_|OPENAI_|ANTHROPIC_|CLAUDE_|GEMINI_|OPENCLAUDE_)/.test(k)) delete env[k];
  }
  return { ...env, ...extra };
}

const fail = (msg, r) => {
  console.error(`smoke: FAIL ${msg}`);
  if (r) console.error(`exit=${r.code}\nstdout:\n${r.out.slice(-2000)}\nstderr:\n${r.err.slice(-2000)}`);
  process.exit(1);
};

const home = fs.mkdtempSync(path.join(os.tmpdir(), "msc-smoke-"));
const configDir = path.join(home, ".maximo");
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(
  path.join(configDir, ".maximo.json"),
  JSON.stringify({ hasCompletedOnboarding: true, lastOnboardingVersion: "99.0.0", numStartups: 5 })
);

const t0 = performance.now();
const v = await run(["--version"], cleanEnv({ HOME: home, MAXIMO_CONFIG_DIR: configDir }), 30_000);
if (v.code !== 0 || !/\d+\.\d+\.\d+/.test(v.out)) fail("--version", v);
console.log(`smoke: --version ok (${Math.round(performance.now() - t0)} ms): ${v.out.trim()}`);

const server = await startMock();
const { port } = server.address();
const env = cleanEnv({
  HOME: home,
  USERPROFILE: home,
  MAXIMO_CONFIG_DIR: configDir,
  MAXIMO_SYNTAX_USE_OPENAI: "1",
  OPENAI_API_KEY: "smoke-key",
  OPENAI_BASE_URL: `http://127.0.0.1:${port}/v1`,
  OPENAI_MODEL: "smoke-model",
  MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_AUTOUPDATER: "1",
  IS_SANDBOX: "1",
});
const t1 = performance.now();
const p = await run(["-p", "Reply with one word.", "--output-format", "stream-json", "--verbose"], env);
server.close();
const events = p.out
  .split("\n")
  .filter(Boolean)
  .map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  })
  .filter(Boolean);
const result = events.findLast((e) => e.type === "result");
if (p.code !== 0 || !result || result.is_error || !String(result.result ?? "").includes(REPLY)) fail("-p stream-json run", p);
console.log(`smoke: -p ok (${Math.round(performance.now() - t1)} ms, ${events.length} events)`);
fs.rmSync(home, { recursive: true, force: true });
