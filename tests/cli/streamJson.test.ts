// Contract tests for headless (-p) stream-json output and the core tools.
// These drive the built CLI against a local mock model; run `bun run build`
// first (`bun run test:cli` does both).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { assertBuilt, makeHome, mockEnv, runPrompt, startMockModel, tempDir, removeDir } from "../helpers/cliHarness.mjs";
import { requestText, shapeOf } from "../helpers/shape.mjs";

const T = 60_000;
let home: ReturnType<typeof makeHome>;
let work: string;

beforeAll(() => {
  assertBuilt();
  home = makeHome();
  work = tempDir("msc-work-");
  fs.writeFileSync(path.join(work, "alpha.txt"), "needle here\n");
  fs.mkdirSync(path.join(work, "sub"));
  fs.writeFileSync(path.join(work, "sub", "beta.md"), "# beta\nneedle\n");
  fs.writeFileSync(path.join(work, "sub", "gamma.ts"), "export const x = 1\n");
});

afterAll(() => {
  home?.cleanup();
  removeDir(work);
});

/** Mock that makes one tool call, then answers "done" after the tool result. */
function oneToolCall(name: string, args: Record<string, unknown>) {
  return startMockModel((body: any) =>
    body.messages.at(-1)?.role === "tool" ? { text: "done" } : { toolCalls: [{ name, arguments: args }] }
  );
}

async function runWithTool(
  name: string,
  args: Record<string, unknown>,
  extraArgs: string[] = [],
  extraEnv: Record<string, string> = {}
) {
  const mock = await oneToolCall(name, args);
  try {
    const r = await runPrompt("go", { env: mockEnv(home, mock, extraEnv), cwd: work, extraArgs });
    const toolResult = r.events.find((e: any) => e.type === "user")?.message?.content?.[0];
    return { ...r, toolResult, mock };
  } finally {
    await mock.close();
  }
}

describe("stream-json events", () => {
  test(
    "a plain answer emits init, assistant and result events with a stable shape",
    async () => {
      const mock = await startMockModel(() => ({ text: "contract-ok" }));
      try {
        const r = await runPrompt("hi", { env: mockEnv(home, mock), cwd: work });
        expect(r.code).toBe(0);
        expect(r.events.map((e: any) => e.type)).toEqual(["system", "assistant", "result"]);
        const [init, assistant, result] = r.events;
        expect(init.subtype).toBe("init");
        expect(init.tools).toEqual(expect.arrayContaining(["Bash", "Glob", "Grep", "Read", "Edit", "Write"]));
        expect(result.subtype).toBe("success");
        expect(result.is_error).toBe(false);
        expect(result.result).toBe("contract-ok");
        expect(result.num_turns).toBe(1);
        expect(assistant.message.content).toEqual([{ type: "text", text: "contract-ok" }]);
        // Field names are a public contract for SDK and CI users.
        expect(shapeOf(init)).toMatchSnapshot("init shape");
        expect(shapeOf(assistant)).toMatchSnapshot("assistant shape");
        expect(shapeOf(result)).toMatchSnapshot("result shape");
      } finally {
        await mock.close();
      }
    },
    T
  );

  test(
    "a tool round trip emits a user event carrying the tool result",
    async () => {
      const r = await runWithTool("Bash", { command: "echo contract-bash-ok", description: "echo" });
      expect(r.code).toBe(0);
      expect(r.events.map((e: any) => e.type)).toEqual(["system", "assistant", "user", "assistant", "result"]);
      const user = r.events[2];
      expect(r.toolResult).toMatchObject({ type: "tool_result", content: "contract-bash-ok", is_error: false });
      expect(shapeOf(user)).toMatchSnapshot("tool result user event shape");
      expect(r.events.at(-1).num_turns).toBe(2);
    },
    T
  );
});

// Glob and Grep give paths with the platform separator (sub\\beta.md on Windows).
const BETA = path.join("sub", "beta.md");
const GAMMA = path.join("sub", "gamma.ts");

describe("core tools", () => {
  test(
    "Bash returns stdout and reports a failing exit code as an error",
    async () => {
      const ok = await runWithTool("Bash", { command: "echo one && echo two", description: "echo" }, [
        "--dangerously-skip-permissions",
      ]);
      expect(ok.toolResult.content).toBe("one\ntwo");
      const bad = await runWithTool("Bash", { command: "exit 3", description: "fail" }, [
        "--dangerously-skip-permissions",
      ]);
      expect(bad.toolResult.is_error).toBe(true);
      expect(String(bad.toolResult.content)).toContain("3");
    },
    T
  );

  test(
    "Glob lists matching files relative to the working directory",
    async () => {
      const r = await runWithTool("Glob", { pattern: "**/*.md" });
      expect(r.toolResult.content).toBe(BETA);
      const all = await runWithTool("Glob", { pattern: "**/*.{md,ts,txt}" });
      expect(String(all.toolResult.content).split("\n").sort()).toEqual(["alpha.txt", BETA, GAMMA]);
    },
    T
  );

  test(
    "Grep finds files with matches and matching lines",
    async () => {
      const files = await runWithTool("Grep", { pattern: "needle", output_mode: "files_with_matches" });
      const lines = String(files.toolResult.content).split("\n");
      expect(lines[0]).toBe("Found 2 files");
      expect(lines.slice(1).sort()).toEqual(["alpha.txt", BETA]);
      const content = await runWithTool("Grep", { pattern: "needle", output_mode: "content", "-n": true, glob: "*.txt" });
      expect(String(content.toolResult.content)).toContain("alpha.txt:1:needle here");
      const none = await runWithTool("Grep", { pattern: "no-such-text-anywhere", output_mode: "files_with_matches" });
      expect(String(none.toolResult.content)).toContain("No files found");
    },
    T
  );
});

describe("search without a ripgrep binary", () => {
  const js = { MAXIMO_SYNTAX_RIPGREP: "js" };
  const NOTE = "ripgrep was not found";

  test(
    "Glob and Grep still work and say once that they used the fallback",
    async () => {
      const glob = await runWithTool("Glob", { pattern: "**/*.md" }, [], js);
      const [first, ...rest] = String(glob.toolResult.content).split("\n\n");
      expect(first).toBe(BETA);
      expect(rest.join("\n")).toContain(NOTE);
      const grep = await runWithTool("Grep", { pattern: "needle", output_mode: "files_with_matches" }, [], js);
      const lines = String(grep.toolResult.content).split("\n\n")[0]!.split("\n");
      expect(lines[0]).toBe("Found 2 files");
      expect(lines.slice(1).sort()).toEqual(["alpha.txt", BETA]);
    },
    T
  );

  test(
    "custom agents in .maximo/agents load without ripgrep",
    async () => {
      const agents = path.join(work, ".maximo", "agents");
      fs.mkdirSync(agents, { recursive: true });
      fs.writeFileSync(
        path.join(agents, "contract-reviewer.md"),
        "---\nname: contract-reviewer\ndescription: Reviews things for the contract test\n---\nYou review things.\n"
      );
      try {
        for (const env of [{}, js]) {
          const mock = await startMockModel(() => ({ text: "ok" }));
          try {
            const r = await runPrompt("hi", { env: mockEnv(home, mock, env), cwd: work });
            expect(r.events[0].agents).toContain("contract-reviewer");
          } finally {
            await mock.close();
          }
        }
      } finally {
        fs.rmSync(path.join(work, ".maximo"), { recursive: true, force: true });
      }
    },
    T
  );
});

describe("sub-agent result", () => {
  test(
    "an Agent call returns the sub-agent's answer with id and usage",
    async () => {
      const mock = await startMockModel((body: any) => {
        const last = body.messages.at(-1);
        if (requestText(body).includes("SUBAGENT-PROMPT") && !requestText(body).includes("MAIN-PROMPT")) {
          return { text: "sub-agent-answer" };
        }
        if (last?.role === "tool") return { text: "main-done" };
        return {
          toolCalls: [
            {
              name: "Agent",
              arguments: { description: "probe", prompt: "SUBAGENT-PROMPT", subagent_type: "general-purpose" },
            },
          ],
        };
      });
      try {
        const r = await runPrompt("MAIN-PROMPT", { env: mockEnv(home, mock), cwd: work });
        expect(r.code).toBe(0);
        const user = r.events.find((e: any) => e.type === "user" && e.parent_tool_use_id === null);
        const block = user.message.content[0];
        expect(block.type).toBe("tool_result");
        const text = block.content.map((c: any) => c.text).join("\n");
        expect(text).toContain("sub-agent-answer");
        expect(text).toMatch(/agentId: [0-9a-f]+/);
        expect(text).toMatch(/<usage>total_tokens: \d+/);
        const meta = user.tool_use_result;
        expect(meta.agentType).toBe("general-purpose");
        expect(meta.content).toEqual([{ type: "text", text: "sub-agent-answer" }]);
        expect(shapeOf(meta)).toMatchSnapshot("agent tool_use_result shape");
      } finally {
        await mock.close();
      }
    },
    T
  );
});
