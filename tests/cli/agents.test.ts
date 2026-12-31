// Contract tests for sub-agents (A items), driving the built CLI against the
// mock model. The mock tells the parent and a sub-agent apart by a marker in
// the sub-agent's system prompt.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertBuilt, makeHome, mockEnv, runPrompt, startMockModel } from "../helpers/cliHarness.mjs";

const T = 90_000;
let home: ReturnType<typeof makeHome>;
let work: string;

export function writeAgent(dir: string, name: string, frontmatter: Record<string, string | number>, body: string) {
  const agents = path.join(dir, ".maximo", "agents");
  fs.mkdirSync(agents, { recursive: true });
  const fm = Object.entries({ name, description: `${name} test agent`, ...frontmatter })
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  fs.writeFileSync(path.join(agents, `${name}.md`), `---\n${fm}\n---\n${body}\n`);
}

const systemText = (body: any) =>
  (body.messages ?? [])
    .filter((m: any) => m.role === "system")
    .map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
    .join("\n");
const isSub = (body: any, marker: string) => systemText(body).includes(marker);
const lastIsTool = (body: any) => body.messages?.at(-1)?.role === "tool";
const toolText = (body: any) => {
  const c = body.messages?.at(-1)?.content;
  return typeof c === "string" ? c : JSON.stringify(c);
};

beforeAll(() => {
  assertBuilt();
  home = makeHome();
  work = fs.mkdtempSync(path.join(os.tmpdir(), "msc-agents-"));
  fs.writeFileSync(path.join(work, "a.txt"), "x\n");
  writeAgent(work, "looper", { maxTurns: 2, tools: "Glob" }, "LOOPER-MARKER. Keep searching.");
  writeAgent(work, "finisher", { tools: "Glob" }, "FINISHER-MARKER. Answer at once.");
});
afterAll(() => {
  home?.cleanup();
  fs.rmSync(work, { recursive: true, force: true });
});

function callAgent(type: string) {
  return { toolCalls: [{ name: "Agent", arguments: { description: "test run", prompt: "do it", subagent_type: type } }] };
}

describe("A1: sub-agent results say how the run ended", () => {
  test("an agent that hits its turn limit is reported as partial, with turns", async () => {
    const mock = await startMockModel((body: any) => {
      if (isSub(body, "LOOPER-MARKER")) return { toolCalls: [{ name: "Glob", arguments: { pattern: "*.txt" } }] };
      return lastIsTool(body) ? { text: "parent-done" } : callAgent("looper");
    });
    try {
      const r = await runPrompt("go", { env: mockEnv(home, mock), cwd: work, timeoutMs: T });
      expect(r.code).toBe(0);
      const parentFinal = mock.requests.filter((b: any) => !isSub(b, "LOOPER-MARKER")).at(-1);
      const text = toolText(parentFinal);
      expect(text).toContain("status: partial");
      expect(text).toContain("2-turn limit");
      expect(text).toMatch(/turns: 2/);
      const result = r.events.find((e: any) => e.type === "user" && e.tool_use_result?.outcome)?.tool_use_result;
      expect(result?.outcome).toBe("partial_max_turns");
      expect(result?.turns).toBe(2);
      expect(result?.maxTurns).toBe(2);
      expect(result?.totalUsage?.total_tokens).toBeGreaterThan(0);
    } finally {
      await mock.close();
    }
  }, T);

  test("a normal run is completed and its text comes first, unchanged", async () => {
    const mock = await startMockModel((body: any) => {
      if (isSub(body, "FINISHER-MARKER")) return { text: "sub-answer" };
      return lastIsTool(body) ? { text: "parent-done" } : callAgent("finisher");
    });
    try {
      const r = await runPrompt("go", { env: mockEnv(home, mock), cwd: work, timeoutMs: T });
      expect(r.code).toBe(0);
      const text = toolText(mock.requests.filter((b: any) => !isSub(b, "FINISHER-MARKER")).at(-1));
      expect(text.indexOf("sub-answer")).toBeGreaterThanOrEqual(0);
      expect(text.indexOf("sub-answer")).toBeLessThan(text.indexOf("agentId:"));
      expect(text).not.toContain("status: partial");
      expect(text).toMatch(/turns: 1/);
      const result = r.events.find((e: any) => e.type === "user" && e.tool_use_result?.outcome)?.tool_use_result;
      expect(result?.outcome).toBe("completed");
      expect(result?.totalUsage).toEqual({
        input_tokens: 10,
        output_tokens: 2,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        total_tokens: 12,
      });
    } finally {
      await mock.close();
    }
  }, T);
});
