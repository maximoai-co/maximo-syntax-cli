import { describe, expect, test } from "bun:test";
import { formatCrashMessage, shouldExitOnUncaughtException } from "./gracefulShutdown";

// The build inlines MACRO; tests provide it.
(globalThis as any).MACRO ??= { VERSION: "99.0.0", DISPLAY_VERSION: "0.2.4" };

describe("shouldExitOnUncaughtException", () => {
  test("stops on ordinary errors", () => {
    expect(shouldExitOnUncaughtException(new TypeError("x"), {})).toBe(true);
    expect(shouldExitOnUncaughtException("string thrown", {})).toBe(true);
  });
  test("keeps going for writes to a closed pipe or socket", () => {
    expect(shouldExitOnUncaughtException(Object.assign(new Error("w"), { code: "EPIPE" }), {})).toBe(false);
    expect(shouldExitOnUncaughtException(Object.assign(new Error("r"), { code: "ECONNRESET" }), {})).toBe(false);
  });
  test("MAXIMO_SYNTAX_CONTINUE_ON_ERROR restores the old behaviour", () => {
    expect(shouldExitOnUncaughtException(new Error("x"), { MAXIMO_SYNTAX_CONTINUE_ON_ERROR: "1" })).toBe(false);
  });
});

describe("formatCrashMessage", () => {
  test("names the error, the way back and where to report it", () => {
    const msg = formatCrashMessage(new RangeError("bad thing"));
    expect(msg).toContain("RangeError: bad thing");
    expect(msg).toContain("Maximo Syntax 0.2.4");
    expect(msg).toContain("maximo --continue");
    expect(msg).toContain("github.com/maximoai-co/maximo-syntax-cli/issues");
  });
  test("handles non-Error values", () => {
    expect(formatCrashMessage(undefined)).toContain("Error: unknown");
  });
});
