// Long sub-agents and stuck ones, end to end: the built CLI driven over stdin
// as a host (Kydanet) does it, against the mock model.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { assertBuilt, cliBinary, cliPath, makeHome, mockEnv, removeDir, startMockModel, tempDir } from "../helpers/cliHarness.mjs";

const T = 60_000;
let home: ReturnType<typeof makeHome>;
let work: string;

beforeAll(() => {
  assertBuilt();
  home = makeHome();
  work = tempDir("msc-long-");
  fs.writeFileSync(path.join(work, "a.txt"), "x\n");
});
afterAll(() => {
  home?.cleanup();
  removeDir(work);
});

const all = (body: any): string => JSON.stringify((body.messages ?? []).filter((m: any) => m.role !== "system"));
const whoAsks = (body: any): string => all(body).match(/You are \\"([^"\\]+)\\", a sub-agent/)?.[1] ?? "main";
const last = (body: any) => body.messages?.at(-1);
const lastText = (body: any) => JSON.stringify(last(body)?.content ?? "");
const spawnAgents = (...names: string[]) => ({
  toolCalls: names.map((name) => ({ name: "Agent", arguments: { name, description: `Part ${name}`, prompt: `Do part ${name}` } })),
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function host(mock: any, env: Record<string, string> = {}) {
  const args = ["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"];
  const child = spawn(cliBinary ?? process.execPath, cliBinary ? args : [cliPath, ...args], {
    env: mockEnv(home, mock, { MAXIMO_SYNTAX_CREW: "1", ...env }),
    cwd: work,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines: any[] = [];
  let buffer = "";
  let err = "";
  const watchers = new Set<() => void>();
  child.stderr.on("data", (d) => (err += d));
  child.stdout.on("data", (d) => {
    buffer += d;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      try {
        lines.push(JSON.parse(line));
      } catch {}
    }
    for (const w of [...watchers]) w();
  });
  const send = (o: unknown) => child.stdin.write(`${JSON.stringify(o)}\n`);
  const until = (pick: (l: any) => boolean, ms = 25_000) =>
    new Promise<any>((resolve, reject) => {
      const look = () => {
        const hit = lines.find(pick);
        if (!hit) return;
        clearTimeout(timer);
        watchers.delete(look);
        resolve(hit);
      };
      const timer = setTimeout(() => {
        watchers.delete(look);
        reject(new Error(`not seen in time. stderr: ${err.slice(-500)}\nlast: ${lines.slice(-4).map((l) => JSON.stringify(l).slice(0, 300)).join("\n")}`));
      }, ms);
      watchers.add(look);
      look();
    });
  return {
    lines,
    send,
    until,
    say: (text: string) => send({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, session_id: "" }),
    control: (id: string, request: unknown) => send({ type: "control_request", request_id: id, request }),
    answer: (id: string, response: unknown) => send({ type: "control_response", response: { subtype: "success", request_id: id, response } }),
    result: () => until((l) => l.type === "result"),
    crew: (event: string) => lines.filter((l) => l.subtype === "crew" && l.event === event),
    close: async () => {
      child.stdin.end();
      const gone = new Promise((r) => child.once("close", r));
      const timer = setTimeout(() => child.kill("SIGKILL"), 4_000);
      await gone;
      clearTimeout(timer);
    },
  };
}

async function run(respond: (body: any) => any, env: Record<string, string>, steps: (h: ReturnType<typeof host>, mock: any) => Promise<void>) {
  const mock = await startMockModel(respond);
  const h = host(mock, env);
  try {
    await steps(h, mock);
  } finally {
    await h.close();
    await mock.close();
  }
}


const step = (command: string) => ({ toolCalls: [{ name: "Bash", arguments: { command, description: "Next step" } }] });
/** How many answers a request already carries. */
const answers = (body: any) => (body.messages ?? []).filter((m: any) => m.role === "tool").length;

describe("long sub-agents", () => {
  test("260 steps that move forward run to the end", async () => {
    let steps = 0;
    await run(
      (body: any) => {
        if (whoAsks(body) !== "main") return steps < 260 ? step(`echo "part $((${++steps} * 7)) of the job"`) : { text: "long-answer" };
        if (all(body).includes("long-answer")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("long");
      },
      {},
      async (h, mock) => {
        h.say("go");
        await h.until((l) => l.type === "result" && l.result === "all-done", 100_000);
        expect(h.crew("end")).toHaveLength(1);
        expect(h.crew("end")[0]).toMatchObject({ status: "done", result: "long-answer" });
        expect(mock.requests.filter((b: any) => whoAsks(b) === "long")).toHaveLength(261);
        expect(JSON.stringify(mock.requests)).not.toContain("Loop check");
      },
    );
  }, 110_000);

  test("one that outgrows its window is summarised and carries on", async () => {
    let steps = 0;
    let summaries = 0;
    let after = 0;
    await run(
      (body: any) => {
        const text = all(body);
        if (lastText(body).includes("detailed summary of the conversation")) {
          summaries++;
          return { text: "<summary>SUMMARY-SO-FAR</summary>" };
        }
        if (text.includes("SUMMARY-SO-FAR") && !text.includes("started")) after++;
        if (whoAsks(body) !== "main" || text.includes("SUMMARY-SO-FAR")) {
          return steps < 60 ? { promptTokens: Math.round(text.length / 4), ...step(`node -e "for(let i=0;i<150;i++)console.log('row',i,'of page ${++steps} with words that fill the window')"`) } : { text: "long-answer" };
        }
        if (text.includes("long-answer")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("long");
      },
      { MAXIMO_SYNTAX_AUTO_COMPACT_WINDOW: "60000", MAXIMO_SYNTAX_LEAN_CONTEXT: "0" },
      async (h) => {
        h.say("go");
        await h.until((l) => l.subtype === "crew" && l.event === "end", 80_000);
        expect(h.crew("end")[0]).toMatchObject({ status: "done", result: "long-answer" });
        expect(steps).toBe(60);
        expect(summaries).toBeGreaterThan(0);
        expect(after).toBeGreaterThan(0);
      },
    );
  }, 90_000);
});

describe("a sub-agent going in circles", () => {
  test("is reminded twice, paused, and the main session is told why and can go on with it", async () => {
    let asked = 0;
    let continued = false;
    await run(
      (body: any) => {
        const text = all(body);
        if (whoAsks(body) !== "main") {
          if (text.includes("Look in b.txt instead")) return { text: "found-it" };
          asked++;
          return asked > 60 ? { text: "never-paused" } : { text: "Checking once more.", ...step("cat a.txt") };
        }
        if (text.includes("found-it")) return { text: "all-done" };
        if (text.includes("was paused before finishing") && !continued) {
          continued = true;
          return { toolCalls: [{ name: "Crew", arguments: { action: "message", to: "loop", text: "Look in b.txt instead" } }] };
        }
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("loop");
      },
      {},
      async (h, mock) => {
        h.say("go");
        await h.until((l) => l.type === "result" && l.result === "all-done");
        const [paused, done] = h.crew("end");
        expect(paused.status).toBe("stopped");
        expect(paused.error).toContain("it kept repeating the same step with the same result, 12 times in a row");
        expect(done).toMatchObject({ status: "done", result: "found-it" });
        expect(asked).toBe(13);
        const sub = mock.requests.filter((b: any) => whoAsks(b) === "loop");
        expect(all(sub[12])).toContain("you will be paused and your work handed back");
        const main = mock.requests.filter((b: any) => whoAsks(b) === "main").map(all).join("\n");
        expect(main).toContain("it kept repeating steps with the same result, 12 in a row (latest: Bash: cat a.txt)");
        expect(main).toContain("say what to do differently");
      },
    );
  }, T);

  test("does not hold back the others, who finish as usual", async () => {
    await run(
      async (body: any) => {
        const who = whoAsks(body);
        const text = all(body);
        if (who === "loop") return step("cat a.txt");
        if (who === "fine") return answers(body) < 30 ? step(`echo fine-${answers(body)}`) : { text: "fine-answer" };
        if (text.includes("fine-answer") && text.includes("was paused before finishing")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : last(body).role === "user" && answers(body) === 0 ? spawnAgents("loop", "fine") : { text: "waiting" };
      },
      {},
      async (h) => {
        h.say("go");
        await h.until((l) => l.type === "result" && l.result === "all-done", 40_000);
        expect(h.crew("end").map((e) => e.status).sort()).toEqual(["done", "stopped"]);
      },
    );
  }, T);

  test("the check can be turned off, and a turn limit still works when set", async () => {
    await run(
      (body: any) => {
        if (whoAsks(body) !== "main") return step("cat a.txt");
        if (all(body).includes("turn limit before finishing")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("loop");
      },
      { MAXIMO_SYNTAX_AGENT_STUCK_CHECK: "0", MAXIMO_SYNTAX_AGENT_DEFAULT_MAX_TURNS: "20" },
      async (h, mock) => {
        h.say("go");
        await h.until((l) => l.type === "result" && l.result === "all-done");
        expect(h.crew("end")[0].status).toBe("partial");
        expect(mock.requests.filter((b: any) => whoAsks(b) === "loop")).toHaveLength(20);
      },
    );
  }, T);

  test("without the crew too: the Agent call's result says it was paused", async () => {
    await run(
      (body: any) => {
        const text = all(body);
        if (text.includes("Do part loop") && !text.includes("go-main")) return step("cat a.txt");
        return last(body).role === "tool" ? { text: lastText(body).includes("status: paused before finishing") ? "told" : "not-told" } : spawnAgents("loop");
      },
      { MAXIMO_SYNTAX_CREW: "0" },
      async (h) => {
        h.say("go-main");
        expect((await h.result()).result).toBe("told");
      },
    );
  }, T);
});
