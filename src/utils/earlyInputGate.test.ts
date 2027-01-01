import { describe, expect, test } from "bun:test";
import { shouldCaptureEarlyInput as gate } from "./earlyInputGate";

const linux = (args: string[], env: Record<string, string> = {}) => gate(args, env, "linux");

describe("shouldCaptureEarlyInput", () => {
  test("on for a plain interactive start", () => {
    expect(linux([])).toBe(true);
    expect(linux(["--continue"])).toBe(true);
    expect(linux(["--model", "maximo-pro"])).toBe(true);
  });
  test("off for print mode, help and version", () => {
    for (const a of [["-p", "hi"], ["--print"], ["--print=x"], ["--help"], ["-h"], ["-v"], ["--version"], ["--model", "x", "-p", "hi"]]) {
      expect(linux(a)).toBe(false);
    }
  });
  test("off for subcommands and leading prompts", () => {
    expect(linux(["mcp", "list"])).toBe(false);
    expect(linux(["doctor"])).toBe(false);
    expect(linux(["fix the bug"])).toBe(false);
  });
  test("off on Windows unless forced on", () => {
    expect(gate([], {}, "win32")).toBe(false);
    expect(gate([], { MAXIMO_SYNTAX_EARLY_INPUT: "1" }, "win32")).toBe(true);
  });
  test("switches: new name, old name, and print mode still wins", () => {
    expect(linux([], { MAXIMO_SYNTAX_EARLY_INPUT: "0" })).toBe(false);
    expect(linux([], { OPENCLAUDE_ENABLE_EARLY_INPUT: "0" })).toBe(false);
    expect(linux(["mcp"], { OPENCLAUDE_ENABLE_EARLY_INPUT: "1" })).toBe(true);
    expect(linux(["-p", "x"], { MAXIMO_SYNTAX_EARLY_INPUT: "1" })).toBe(false);
    expect(linux([], { MAXIMO_SYNTAX_EARLY_INPUT: "junk" })).toBe(true);
  });
});
