// Shared helpers for tests that drive the built CLI (dist/cli.mjs) against a
// local OpenAI-compatible mock model. No network, no API key, no model spend.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const cliPath = path.join(repoRoot, "dist", "cli.mjs");

/**
 * MAXIMO_TEST_CLI_BINARY=path runs the contract tests against a native
 * single-file build (scripts/build-native.mjs) instead of dist/cli.mjs.
 * Tests that preload code into the CLI can't do that with a binary and skip.
 */
export const cliBinary = process.env.MAXIMO_TEST_CLI_BINARY
  ? path.resolve(process.env.MAXIMO_TEST_CLI_BINARY)
  : null;
export const usingBinary = cliBinary !== null;

export function assertBuilt() {
  if (cliBinary) {
    if (!fs.existsSync(cliBinary)) {
      throw new Error(`MAXIMO_TEST_CLI_BINARY points at ${cliBinary}, which doesn't exist.`);
    }
    return;
  }
  if (!fs.existsSync(cliPath)) {
    throw new Error("dist/cli.mjs is missing. Run `bun run build` first.");
  }
}

/**
 * Starts a mock OpenAI-compatible server.
 *
 * `respond(body, index)` decides each chat completion. It returns either
 * `{ text }` or `{ toolCalls: [{ name, arguments }] }` (arguments is an
 * object). `{ stall: "before" | "after-first" }` keeps a streaming response
 * open without finishing it. `promptTokens` is what the reply says the request
 * cost (10 if left out). The default answers every call with `{ text: "smoke-ok" }`.
 * The returned object records every request body in `requests` and its
 * headers, at the same index, in `headers`.
 */
export async function startMockModel(respond = () => ({ text: "smoke-ok" })) {
  const requests = [];
  const headers = [];
  const other = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      if (req.method === "GET" && req.url.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "smoke-model", object: "model" }] }));
        return;
      }
      if (req.method !== "POST" || !req.url.includes("/chat/completions")) {
        // Anything else (for example a telemetry endpoint a test points at
        // this server) is recorded with its headers. Paths under /telemetry
        // are accepted; the rest get a 404.
        other.push({ method: req.method, url: req.url, headers: req.headers, body: raw });
        if (req.url.startsWith("/telemetry")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
          return;
        }
        res.writeHead(404).end();
        return;
      }
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {}
      const index = requests.length;
      requests.push(body);
      headers.push(req.headers);
      let answer;
      try {
        // respond may return a promise, to hold a reply back for a while.
        answer = (await respond(body, index)) ?? { text: "" };
      } catch (e) {
        answer = { text: `mock error: ${e?.message ?? e}` };
      }
      const prompt = answer.promptTokens ?? 10;
      const usage = { prompt_tokens: prompt, completion_tokens: 2, total_tokens: prompt + 2 };
      const toolCalls = (answer.toolCalls ?? []).map((c, i) => ({
        index: i,
        id: c.id ?? `call_${index}_${i}`,
        type: "function",
        function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) },
      }));
      const finish = toolCalls.length ? "tool_calls" : "stop";
      if (body.stream !== true) {
        const message = { role: "assistant", content: answer.text ?? null };
        if (toolCalls.length) message.tool_calls = toolCalls.map(({ index: _i, ...c }) => c);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: `cmpl-${index}`,
            object: "chat.completion",
            model: "smoke-model",
            choices: [{ index: 0, finish_reason: finish, message }],
            usage,
          })
        );
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      // `stall` simulates a connection that stays open but stops sending:
      // "before" sends nothing at all, "after-first" sends one text chunk.
      if (answer.stall === "before") {
        res.flushHeaders?.();
        return;
      }
      const chunk = (delta, finishReason = null, extra = {}) =>
        res.write(
          `data: ${JSON.stringify({
            id: `cmpl-${index}`,
            object: "chat.completion.chunk",
            model: "smoke-model",
            choices: [{ index: 0, delta, finish_reason: finishReason }],
            ...extra,
          })}\n\n`
        );
      if (answer.stall === "after-first") {
        chunk({ role: "assistant", content: answer.text ?? "partial" });
        return;
      }
      if (answer.text) chunk({ role: "assistant", content: answer.text });
      if (toolCalls.length) chunk({ role: "assistant", tool_calls: toolCalls });
      chunk({}, finish, { usage });
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/v1`,
    origin: `http://127.0.0.1:${port}`,
    requests,
    headers,
    other,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections?.();
      }),
  };
}

/** Env with every provider/config variable from the parent removed. */
export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(MAXIMO_|OPENAI_|ANTHROPIC_|CLAUDE_|GEMINI_|OPENCLAUDE_|CODEX_|OLLAMA_)/.test(k)) delete env[k];
  }
  return { ...env, ...extra };
}

/**
 * A new temp folder, by its full path. On Windows, os.tmpdir() can be a
 * short 8.3 path (C:\\Users\\RUNNER~1\\...), which the CLI treats as a
 * suspicious path; the real path avoids that.
 */
export function tempDir(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** Removes a temp folder. Windows can hold it briefly after a child exits. */
export function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // Best effort: a leftover temp folder doesn't change any result.
  }
}

/** A throwaway HOME with a config folder that has finished onboarding. */
export function makeHome() {
  const home = tempDir("msc-test-");
  const configDir = path.join(home, ".maximo");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(configDir, ".maximo.json"),
    JSON.stringify({ hasCompletedOnboarding: true, lastOnboardingVersion: "99.0.0", numStartups: 5 })
  );
  return { home, configDir, cleanup: () => removeDir(home) };
}

/** Env for a headless run against the mock model. */
export function mockEnv(home, mock, extra = {}) {
  return cleanEnv({
    HOME: home.home,
    USERPROFILE: home.home,
    MAXIMO_CONFIG_DIR: home.configDir,
    MAXIMO_SYNTAX_USE_OPENAI: "1",
    OPENAI_API_KEY: "smoke-key",
    OPENAI_BASE_URL: mock.url,
    OPENAI_MODEL: "smoke-model",
    MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    IS_SANDBOX: "1",
    NO_COLOR: "1",
    ...extra,
  });
}

/** Runs the built CLI and collects stdout, stderr and the exit code. */
export const netguardPath = path.join(repoRoot, "tests", "helpers", "netguard.mjs");

/** Runtime flags that load `file` before the CLI, for Bun or Node. */
export function preloadArgs(file, runtime = process.execPath) {
  const isBun = runtime === process.execPath ? !!process.versions.bun : /bun(\.exe)?$/i.test(runtime);
  return isBun ? ["--preload", file] : ["--import", pathToFileURL(file).href];
}

/** Reads what tests/helpers/netguard.mjs recorded. */
export function readNetLog(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** `runtime` picks the program that runs the CLI (default: the one running the tests). */
export function runCli(args, { env, cwd = repoRoot, timeoutMs = 120_000, input, preload, runtime } = {}) {
  if (cliBinary && !runtime && preload) {
    throw new Error("preload can't be used with MAXIMO_TEST_CLI_BINARY; skip this test when usingBinary");
  }
  const [command, commandArgs] =
    cliBinary && !runtime
      ? [cliBinary, args]
      : [runtime ?? process.execPath, [...(preload ? preloadArgs(preload, runtime ?? process.execPath) : []), cliPath, ...args]];
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, {
      env,
      cwd,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    if (input !== undefined) child.stdin.end(input);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, out, err });
    });
  });
}

/** Parses newline-delimited JSON, skipping non-JSON lines. */
export function parseEvents(out) {
  return out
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
}

/** Headless -p run in stream-json mode. */
export async function runPrompt(prompt, { env, cwd, extraArgs = [], timeoutMs, preload, runtime } = {}) {
  const r = await runCli(
    ["-p", prompt, "--output-format", "stream-json", "--verbose", ...extraArgs],
    { env, cwd, timeoutMs, preload, runtime }
  );
  return { ...r, events: parseEvents(r.out) };
}
