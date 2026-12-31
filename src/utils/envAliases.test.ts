import { describe, expect, test } from "bun:test";
import {
  formatLegacyEnvNotice,
  getEnv,
  getLegacyEnvInUse,
  getLegacyEnvName,
  LEGACY_ENV_NOTICE_SHOWN,
  LEGACY_ENV_RENAMES,
  SET_BY_OTHER_PROGRAMS,
  warnLegacyEnvOnce,
} from "./envAliases.js";

describe("X6: older environment variable names", () => {
  test("every old name maps to a MAXIMO_SYNTAX_ name, and no two old names share one", () => {
    const targets = Object.values(LEGACY_ENV_RENAMES);
    for (const [oldName, newName] of Object.entries(LEGACY_ENV_RENAMES)) {
      expect(oldName).toMatch(/^(ANTHROPIC|CLAUDE|OPENCLAUDE)_/);
      expect(newName).toMatch(/^MAXIMO_SYNTAX_/);
    }
    expect(new Set(targets).size).toBe(targets.length);
    for (const name of SET_BY_OTHER_PROGRAMS) expect(LEGACY_ENV_RENAMES[name]).toBeDefined();
  });

  test("the SDK-standard ANTHROPIC_ names are not renamed", () => {
    for (const name of [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_BEDROCK_BASE_URL",
      "ANTHROPIC_VERTEX_PROJECT_ID",
      "ANTHROPIC_FOUNDRY_API_KEY",
      "ANTHROPIC_FOUNDRY_BASE_URL",
      "ANTHROPIC_FOUNDRY_RESOURCE",
    ]) {
      expect(LEGACY_ENV_RENAMES[name]).toBeUndefined();
    }
  });

  test("getEnv reads the new name, falls back to the old one, and the new one wins", () => {
    expect(getEnv("MAXIMO_SYNTAX_MODEL", {})).toBeUndefined();
    expect(getEnv("MAXIMO_SYNTAX_MODEL", { ANTHROPIC_MODEL: "old" })).toBe("old");
    expect(getEnv("MAXIMO_SYNTAX_MODEL", { ANTHROPIC_MODEL: "old", MAXIMO_SYNTAX_MODEL: "new" })).toBe("new");
    // A new name set to "" is still a choice, so the old one isn't used.
    expect(getEnv("MAXIMO_SYNTAX_MODEL", { ANTHROPIC_MODEL: "old", MAXIMO_SYNTAX_MODEL: "" })).toBe("");
    expect(getEnv("MAXIMO_SYNTAX_REPL", { CLAUDE_REPL_MODE: "1" })).toBe("1");
    expect(getEnv("MAXIMO_SYNTAX_USE_READABLE_STDIN", { OPENCLAUDE_USE_READABLE_STDIN: "1" })).toBe("1");
    // Names with no older name read only themselves.
    expect(getEnv("OPENAI_MODEL", { OPENAI_MODEL: "x" })).toBe("x");
    expect(getLegacyEnvName("MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL")).toBe("ANTHROPIC_DEFAULT_SONNET_MODEL");
    expect(getLegacyEnvName("OPENAI_MODEL")).toBeUndefined();
  });

  test("getEnv sees an old name set after startup", () => {
    const env: Record<string, string | undefined> = {};
    expect(getEnv("MAXIMO_SYNTAX_BETAS", env)).toBeUndefined();
    env.ANTHROPIC_BETAS = "a,b";
    expect(getEnv("MAXIMO_SYNTAX_BETAS", env)).toBe("a,b");
  });

  test("the notice is one line naming each old and new name, and skips names another program sets", () => {
    const inUse = getLegacyEnvInUse({
      CLAUDE_REPL_MODE: "1",
      ANTHROPIC_MODEL: "m",
      CLAUDE_AGENT_SDK_VERSION: "1.0",
      ANTHROPIC_API_KEY: "k",
    });
    expect(inUse).toEqual([
      { name: "ANTHROPIC_MODEL", replacement: "MAXIMO_SYNTAX_MODEL" },
      { name: "CLAUDE_REPL_MODE", replacement: "MAXIMO_SYNTAX_REPL" },
    ]);
    const line = formatLegacyEnvNotice(inUse)!;
    expect(line).not.toContain("\n");
    expect(line).toContain("ANTHROPIC_MODEL -> MAXIMO_SYNTAX_MODEL");
    expect(line).toContain("CLAUDE_REPL_MODE -> MAXIMO_SYNTAX_REPL");
    expect(line).toContain("still work");
    expect(formatLegacyEnvNotice([])).toBeNull();
    expect(formatLegacyEnvNotice([{ name: "ANTHROPIC_MODEL", replacement: "MAXIMO_SYNTAX_MODEL" }])).toContain("still works");
  });

  test("the notice prints once and marks itself shown for child processes", () => {
    const env: Record<string, string | undefined> = { ANTHROPIC_SMALL_FAST_MODEL: "x" };
    const lines: string[] = [];
    expect(warnLegacyEnvOnce(env, (l) => lines.push(l))).toBe(true);
    expect(warnLegacyEnvOnce(env, (l) => lines.push(l))).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEndWith("\n");
    expect(env[LEGACY_ENV_NOTICE_SHOWN]).toBe("1");
  });

  test("nothing prints when no old name is set, or when the person hid it", () => {
    const lines: string[] = [];
    expect(warnLegacyEnvOnce({ MAXIMO_SYNTAX_MODEL: "x" }, (l) => lines.push(l))).toBe(false);
    expect(warnLegacyEnvOnce({ CLAUDE_AGENT_SDK_CLIENT_APP: "app/1" }, (l) => lines.push(l))).toBe(false);
    expect(warnLegacyEnvOnce({ ANTHROPIC_MODEL: "x", [LEGACY_ENV_NOTICE_SHOWN]: "1" }, (l) => lines.push(l))).toBe(false);
    expect(lines).toEqual([]);
  });

  test("a stderr that throws doesn't stop the CLI", () => {
    expect(
      warnLegacyEnvOnce({ ANTHROPIC_MODEL: "x" }, () => {
        throw new Error("EPIPE");
      }),
    ).toBe(true);
  });

  test("no source file reads an old name directly any more", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(import.meta.dir, "..");
    const offenders: string[] = [];
    const names = Object.keys(LEGACY_ENV_RENAMES).filter(
      // The stream watchdog and early-input gate already read both names
      // themselves (with their own tests).
      (n) => !["CLAUDE_ENABLE_STREAM_WATCHDOG", "CLAUDE_STREAM_IDLE_TIMEOUT_MS", "OPENCLAUDE_ENABLE_EARLY_INPUT"].includes(n),
    );
    const re = new RegExp(`process\\.env\\s*(?:\\.\\s*|\\[\\s*['"])(${names.join("|")})\\b`);
    const walk = (dir: string) => {
      for (const e of readdirSync(dir)) {
        const p = join(dir, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e) && !/\.test\./.test(e) && re.test(readFileSync(p, "utf8"))) offenders.push(p);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
