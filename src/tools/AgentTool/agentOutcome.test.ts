import { describe, expect, test } from "bun:test";
import {
  countAgentTurns,
  estimateAgentCostUSD,
  markMaxTurnsReached,
  outcomeNote,
  sumAgentUsage,
  takeMaxTurnsReached,
  textLength,
} from "./agentOutcome.js";

const usage = (i: number, o: number, cr = 0, cw = 0) => ({
  input_tokens: i,
  output_tokens: o,
  cache_read_input_tokens: cr,
  cache_creation_input_tokens: cw,
});
const asst = (id: string, u: ReturnType<typeof usage>, uuid = `${id}-${Math.random()}`) =>
  ({ type: "assistant", uuid, message: { id, model: "gpt-4o", usage: u, content: [] } }) as any;

describe("agent outcome", () => {
  // A response's content blocks arrive as separate messages sharing an id.
  const messages = [
    asst("r1", usage(100, 10, 50, 5)),
    asst("r1", usage(100, 10, 50, 5)),
    { type: "user" } as any,
    asst("r2", usage(200, 20)),
  ];

  test("turns count responses, not content blocks", () => {
    expect(countAgentTurns(messages)).toBe(2);
  });

  test("usage is summed over the whole run, each response once", () => {
    expect(sumAgentUsage(messages)).toEqual({
      input_tokens: 300,
      output_tokens: 30,
      cache_read_input_tokens: 50,
      cache_creation_input_tokens: 5,
      total_tokens: 385,
    });
  });

  test("cost is a non-negative estimate", () => {
    expect(estimateAgentCostUSD(messages, "gpt-4o")).toBeGreaterThanOrEqual(0);
    expect(estimateAgentCostUSD([], "gpt-4o")).toBe(0);
  });

  test("text length counts characters, not blocks", () => {
    expect(textLength([{ type: "text", text: "hello" }, { type: "text", text: "you" }])).toBe(8);
  });

  test("the turn-limit mark is read once per run", () => {
    markMaxTurnsReached("agent-1", 5);
    expect(takeMaxTurnsReached("agent-1")).toBe(5);
    expect(takeMaxTurnsReached("agent-1")).toBeUndefined();
  });

  test("notes for the parent model", () => {
    expect(outcomeNote("completed", undefined, "a")).toBe("");
    expect(outcomeNote(undefined, undefined, "a")).toBe("");
    expect(outcomeNote("partial_max_turns", 3, "a1")).toContain("stopped at its 3-turn limit");
    expect(outcomeNote("partial_max_turns", 3, "a1")).toContain("to: 'a1'");
    expect(outcomeNote("error", undefined, "a")).toContain("status: error");
    expect(outcomeNote("cancelled", undefined, "a")).toContain("status: cancelled");
  });
});
