#!/usr/bin/env node
// Fixed overhead of other harnesses, measured the same way as Syntax's
// "fixed-overhead" scenario: run "say hi" in the same project against the
// recording mock and count the first agent request (system prompt + tools +
// messages) with the same o200k tokenizer. Only installed CLIs are measured.
//
//   node run-others.mjs            → results/others.json
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { startMockLLM } from "./lib/mock-llm.mjs";
import { makeProject } from "./fixtures/make-project.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const which = (b) => {
  try {
    return execFileSync("which", [b], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
};
const version = (bin) => {
  try {
    return execFileSync(bin, ["--version"], { encoding: "utf8" }).trim().split("\n")[0];
  } catch {
    return "?";
  }
};

function run(cmd, args, { cwd, env, timeoutMs = 180_000 }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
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

const cleanEnv = () => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(MAXIMO_|OPENAI_|ANTHROPIC_|CLAUDE|XAI_|GROK_|KYDANET_)/.test(k)) delete env[k];
  return env;
};

const harnesses = [
  {
    name: "Claude Code",
    bin: which("claude"),
    async go(mock, project, home) {
      const env = {
        ...cleanEnv(),
        HOME: home,
        CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
        ANTHROPIC_BASE_URL: mock.url,
        ANTHROPIC_API_KEY: "bench-key",
        DISABLE_TELEMETRY: "1",
        DISABLE_AUTOUPDATER: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      };
      return run(this.bin, ["-p", "say hi", "--output-format", "json"], { cwd: project, env });
    },
  },
  {
    name: "Grok Build",
    bin: which("grok"),
    async go(mock, project, home) {
      fs.mkdirSync(path.join(home, ".grok"), { recursive: true });
      fs.writeFileSync(path.join(home, ".grok", "config.toml"), `[endpoints]\nxai_api_base_url = "${mock.url}/v1"\n`);
      const env = { ...cleanEnv(), HOME: home, XAI_API_KEY: "bench-key" };
      return run(this.bin, ["-p", "say hi", "--always-approve"], { cwd: project, env });
    },
  },
];

const out = { date: new Date().toISOString(), method: "first agent request of 'say hi', o200k tokens, isolated HOME, same project", harnesses: {} };
for (const h of harnesses) {
  if (!h.bin) {
    out.harnesses[h.name] = { installed: false };
    continue;
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "msc-others-"));
  const project = makeProject(path.join(work, "acme-shop"));
  const home = path.join(work, "home");
  fs.mkdirSync(home, { recursive: true });
  const logFile = path.join(here, "results", "raw", `other-${h.name.replace(/\s+/g, "-").toLowerCase()}.jsonl`);
  fs.rmSync(logFile, { force: true });
  const mock = await startMockLLM({ logFile, policy: () => ({ content: "Hi." }) });
  const res = await h.go(mock, project, home);
  await mock.close();
  const agentReqs = mock.records.filter((r) => ["anthropic", "responses", "openai"].includes(r.kind) && r.tool_count > 0);
  const first = agentReqs.sort((a, b) => b.prompt_tokens - a.prompt_tokens)[0];
  out.harnesses[h.name] = {
    installed: true,
    version: version(h.bin),
    exit: res.code,
    requests: mock.records.map((r) => `${r.kind} ${r.url ?? ""}`.trim()),
    firstPrompt: first?.prompt_tokens ?? null,
    tools: first?.tool_count ?? null,
    toolsTokens: first?.tools_tokens ?? null,
    systemTokens: first?.system_tokens ?? null,
    wire: first?.kind ?? null,
    stderr: res.code ? res.err.slice(0, 600) : undefined,
  };
  console.log(h.name, JSON.stringify(out.harnesses[h.name]).slice(0, 400));
  fs.rmSync(work, { recursive: true, force: true });
}
fs.writeFileSync(path.join(here, "results", "others.json"), JSON.stringify(out, null, 2));
