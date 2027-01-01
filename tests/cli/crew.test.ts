// The crew, end to end: the built CLI driven over stdin as a host (Kydanet)
// does it, against the mock model. A sub-agent is told apart by its briefing.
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
  work = tempDir("msc-crew-");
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

describe("crew", () => {
  test("agents run at the same time, and their results wake the main session once", async () => {
    let atOnce = 0;
    let most = 0;
    await run(
      async (body: any) => {
        const who = whoAsks(body);
        if (who !== "main") {
          most = Math.max(most, ++atOnce);
          await sleep(who === "one" ? 300 : 900);
          atOnce--;
          return { text: `${who}-answer` };
        }
        const text = all(body);
        if (text.includes("one-answer") && text.includes("two-answer")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("one", "two");
      },
      {},
      async (h, mock) => {
        h.say("go");
        const result = await h.result();
        expect(result.result).toBe("all-done");
        expect(h.lines.filter((l) => l.type === "result")).toHaveLength(1);
        expect(most).toBe(2);
        // go → started → all-done: one wake-up for both results.
        expect(mock.requests.filter((b: any) => whoAsks(b) === "main")).toHaveLength(3);
        const starts = h.crew("start");
        expect(starts.map((s) => s.name).sort()).toEqual(["one", "two"]);
        expect(starts[0]).toMatchObject({ title: "Part one", model: "smoke-model", background: true, resumed: false });
        expect(h.crew("end").map((e) => e.result).sort()).toEqual(["one-answer", "two-answer"]);
        // The one result carries every request of the turn: three by the main session, one by each agent.
        const whole = (u: any) => u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
        expect(result.crewUsage).toHaveLength(1);
        expect(result.crewUsage[0].model).toBe("smoke-model");
        expect(whole(result.usage) / 3).toBe(whole(result.crewUsage[0].usage) / 2);
        expect(result.usage.output_tokens / 3).toBe(result.crewUsage[0].usage.output_tokens / 2);
      },
    );
  }, T);

  test("only as many as the host allows work at once; the next one waits its turn", async () => {
    let atOnce = 0;
    let most = 0;
    await run(
      async (body: any) => {
        const who = whoAsks(body);
        if (who !== "main") {
          most = Math.max(most, ++atOnce);
          await sleep(300);
          atOnce--;
          return { text: `${who}-answer` };
        }
        const text = all(body);
        if (text.includes("one-answer") && text.includes("two-answer")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("one", "two");
      },
      { MAXIMO_SYNTAX_MAX_CONCURRENT_AGENTS: "1" },
      async (h) => {
        h.say("go");
        expect((await h.result()).result).toBe("all-done");
        expect(most).toBe(1);
        expect(h.crew("end")).toHaveLength(2);
        // The one that waited says so, and that it is over.
        const queued = h.crew("step").filter((l) => l.step.tool === "Queue");
        expect(queued).toHaveLength(1);
        expect(h.crew("step_done").map((l) => l.step_id)).toContain(queued[0].step.id);
      },
    );
  }, T);

  test("the host is asked once for the whole group, and can pick the effort", async () => {
    await run(
      (body: any) => {
        if (whoAsks(body) !== "main") return { text: "part" };
        if (all(body).includes("task-notification")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("one", "two", "three");
      },
      { MAXIMO_SYNTAX_CREW_APPROVAL: "ask" },
      async (h, mock) => {
        h.say("go");
        const ask = await h.until((l) => l.type === "control_request" && l.request.subtype === "crew_start");
        expect(ask.request.agents.map((a: any) => a.name)).toEqual(["one", "two", "three"]);
        expect(ask.request.agents[0]).toMatchObject({ title: "Part one", model: "smoke-model", prompt: "Do part one" });
        await sleep(200);
        expect(mock.requests.some((b: any) => whoAsks(b) !== "main")).toBe(false);
        h.answer(ask.request_id, { behavior: "allow" });
        expect((await h.result()).result).toBe("all-done");
        expect(h.lines.filter((l) => l.type === "control_request")).toHaveLength(1);
        expect(h.crew("start")).toHaveLength(3);
      },
    );
  }, T);

  test("a no means the main session does the work itself", async () => {
    await run(
      (body: any) => {
        if (last(body).role === "tool") return { text: lastText(body).includes("without sub-agents") ? "did-it-myself" : "wrong" };
        return spawnAgents("one", "two");
      },
      { MAXIMO_SYNTAX_CREW_APPROVAL: "ask" },
      async (h, mock) => {
        h.say("go");
        const ask = await h.until((l) => l.type === "control_request");
        h.answer(ask.request_id, { behavior: "deny" });
        expect((await h.result()).result).toBe("did-it-myself");
        expect(mock.requests).toHaveLength(2);
        expect(h.crew("start")).toHaveLength(0);
      },
    );
  }, T);

  test("set_crew turns the question off for the next message", async () => {
    await run(
      (body: any) => {
        if (whoAsks(body) !== "main") return { text: "part" };
        if (all(body).includes("task-notification")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("one");
      },
      { MAXIMO_SYNTAX_CREW_APPROVAL: "ask" },
      async (h) => {
        h.control("c1", { subtype: "set_crew", approval: "off" });
        await h.until((l) => l.type === "control_response" && l.response.request_id === "c1");
        h.say("go");
        expect((await h.result()).result).toBe("all-done");
        expect(h.lines.some((l) => l.type === "control_request")).toBe(false);
      },
    );
  }, T);

  test("agents talk to each other, share notes and read each other's work", async () => {
    await run(
      async (body: any) => {
        const who = whoAsks(body);
        const text = all(body);
        if (who === "writer") {
          if (text.includes("PRICE-20")) return { text: "written with PRICE-20" };
          if (last(body).role !== "tool") return { toolCalls: [{ name: "Crew", arguments: { action: "wait", to: "finder", seconds: 20 } }] };
          return { text: "no price came" };
        }
        if (who === "finder") {
          const turns = body.messages.filter((m: any) => m.role === "assistant").length;
          if (turns === 0) return { toolCalls: [{ name: "Crew", arguments: { action: "note", text: "Use June numbers" } }] };
          if (turns === 1) return { toolCalls: [{ name: "Crew", arguments: { action: "message", to: "writer", text: "PRICE-20" } }] };
          if (turns === 2) return { toolCalls: [{ name: "Crew", arguments: { action: "read", to: "main" } }] };
          return { text: lastText(body).includes("MY-PLAN") ? "found, and read main" : `could not read main: ${lastText(body)}` };
        }
        if (text.includes("written with") || text.includes("no price came")) {
          return last(body).role === "tool" ? { text: lastText(body).includes("June numbers") ? "all-done" : "no note" } : { toolCalls: [{ name: "Crew", arguments: { action: "notes" } }] };
        }
        return last(body).role === "tool" ? { text: "started" } : { text: "MY-PLAN: two parts", ...spawnAgents("finder", "writer") };
      },
      {},
      async (h) => {
        h.say("go");
        expect((await h.result()).result).toBe("all-done");
        const ends = Object.fromEntries(h.crew("end").map((e) => [h.crew("start").find((s) => s.id === e.id).name, e.result]));
        expect(ends).toEqual({ finder: "found, and read main", writer: "written with PRICE-20" });
        expect(h.crew("message")[0]).toMatchObject({ from: "finder", to: "writer", text: "PRICE-20" });
        expect(h.crew("note")[0]).toMatchObject({ from: "finder", text: "Use June numbers" });
        expect(h.crew("step").some((s) => s.step.tool === "Crew")).toBe(true);
      },
    );
  }, T);

  test("a message that lands while an agent writes its last words is still read", async () => {
    await run(
      async (body: any) => {
        const who = whoAsks(body);
        if (who === "slow") {
          if (all(body).includes("USE-BLUE")) return { text: "done in blue" };
          await sleep(1_500);
          return { text: "done in red" };
        }
        if (all(body).includes("task-notification")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("slow");
      },
      {},
      async (h) => {
        h.say("go");
        await h.until((l) => l.event === "start");
        await sleep(300);
        h.control("m1", { subtype: "crew_message", to: "slow", text: "USE-BLUE" });
        const ack = await h.until((l) => l.type === "control_response" && l.response.request_id === "m1");
        expect(ack.response).toMatchObject({ subtype: "success", response: { delivered: ["slow"] } });
        await h.result();
        expect(h.crew("end")[0].result).toBe("done in blue");
        expect(h.crew("message")[0]).toMatchObject({ from: "person", to: "slow" });
        h.control("m2", { subtype: "crew_message", to: "slow", text: "again" });
        const late = await h.until((l) => l.type === "control_response" && l.response.request_id === "m2");
        expect(late.response).toMatchObject({ subtype: "error", error: "finished" });
      },
    );
  }, T);

  test("one agent can be stopped while the others go on", async () => {
    await run(
      async (body: any) => {
        const who = whoAsks(body);
        if (who === "stuck") {
          await sleep(8_000);
          return { text: "too late" };
        }
        if (who === "fine") {
          await sleep(1_200);
          return { text: "fine-answer" };
        }
        if (all(body).includes("fine-answer")) return { text: "all-done" };
        return last(body).role === "tool" ? { text: "started" } : all(body).includes("task-notification") ? { text: "one stopped" } : spawnAgents("stuck", "fine");
      },
      {},
      async (h) => {
        h.say("go");
        const stuck = await h.until((l) => l.event === "start" && l.name === "stuck");
        h.control("s1", { subtype: "stop_task", task_id: stuck.id });
        await h.until((l) => l.event === "end" && l.id === stuck.id);
        expect(h.crew("end")[0].status).toBe("stopped");
        expect((await h.result()).result).toBe("all-done");
      },
    );
  }, T);

  test("stopping the main session stops everyone, and nothing wakes it again", async () => {
    await run(
      async (body: any) => {
        if (whoAsks(body) !== "main") {
          await sleep(6_000);
          return { text: "too late" };
        }
        return last(body).role === "tool" ? { text: "started" } : spawnAgents("one", "two");
      },
      {},
      async (h, mock) => {
        h.say("go");
        await h.until((l) => l.type === "assistant" && JSON.stringify(l).includes("started"));
        h.control("i1", { subtype: "interrupt" });
        await h.result();
        expect(h.crew("end").map((e) => e.status)).toEqual(["stopped", "stopped"]);
        const before = mock.requests.length;
        await sleep(600);
        expect(mock.requests.length).toBe(before);
      },
    );
  }, T);

  test("a finished agent given more work remembers what it did", async () => {
    await run(
      (body: any) => {
        const text = all(body);
        if (whoAsks(body) === "one") return { text: text.includes("MORE-WORK") ? (text.includes("first-answer") ? "second-answer" : "forgot") : "first-answer" };
        if (text.includes("second-answer")) return { text: "all-done" };
        if (text.includes("forgot")) return { text: "it forgot" };
        if (last(body).role === "tool") return { text: "ok" };
        if (text.includes("first-answer")) return { toolCalls: [{ name: "Crew", arguments: { action: "message", to: "one", text: "MORE-WORK" } }] };
        return spawnAgents("one");
      },
      {},
      async (h) => {
        h.say("go");
        expect((await h.result()).result).toBe("all-done");
        expect(h.crew("start").map((s) => s.resumed)).toEqual([false, true]);
      },
    );
  }, T);

  test("off by default: no Crew tool, and agents answer in place as before", async () => {
    await run(
      (body: any) => {
        const system = JSON.stringify(body.messages);
        if (system.includes("Do part one") && last(body).role !== "tool" && !system.includes('"go"')) return { text: "sub-answer" };
        return last(body).role === "tool" ? { text: lastText(body).includes("sub-answer") ? "in place" : "not in place" } : spawnAgents("one");
      },
      { MAXIMO_SYNTAX_CREW: "0" },
      async (h, mock) => {
        h.say("go");
        expect((await h.result()).result).toBe("in place");
        expect(mock.requests[0].tools.some((t: any) => (t.function?.name ?? t.name) === "Crew")).toBe(false);
        expect(h.lines.some((l) => l.subtype === "crew")).toBe(false);
      },
    );
  }, T);
});
