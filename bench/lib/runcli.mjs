// Run one CLI turn headlessly against a model endpoint, in an isolated config.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function syntaxEnv({ baseUrl, model = "maximo-atlas-1.5", configDir, apiKey = "bench-key", home, extra = {} }) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(MAXIMO_|OPENAI_|ANTHROPIC_|CLAUDE_|KYDANET_)/.test(k)) delete env[k];
  }
  return {
    ...env,
    MAXIMO_SYNTAX_USE_OPENAI: "1",
    OPENAI_API_KEY: apiKey,
    OPENAI_BASE_URL: baseUrl,
    OPENAI_MODEL: model,
    MAXIMO_CONFIG_DIR: configDir,
    MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    IS_SANDBOX: "1",
    // A clean HOME keeps this Mac's personal skills and memories out of the
    // measurement, so every version sees the same environment.
    HOME: home ?? path.dirname(configDir),
    ...extra,
  };
}

export function freshConfigDir(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `msc-bench-${tag}-`));
  fs.writeFileSync(path.join(dir, ".maximo.json"), JSON.stringify({ hasCompletedOnboarding: true, lastOnboardingVersion: "99.0.0", numStartups: 5 }));
  return dir;
}

/** Spawn `node cli -p prompt` and resolve with timing + stream-json events. */
export function runSyntax({ cli, cwd, prompt, env, args = [], timeoutMs = 300_000 }) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(
      process.execPath,
      [cli, "-p", prompt, "--output-format", "stream-json", "--verbose", "--always-approve", "--allow-dangerously-skip-permissions", ...args],
      { cwd, env, stdio: ["ignore", "pipe", "pipe"] }
    );
    let out = "";
    let err = "";
    let firstByte = null;
    child.stdout.on("data", (d) => {
      if (firstByte === null) firstByte = performance.now() - t0;
      out += d;
    });
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      const events = out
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
      resolve({ code, ms: performance.now() - t0, firstByteMs: firstByte, events, result, stderr: err.slice(-4000) });
    });
  });
}
