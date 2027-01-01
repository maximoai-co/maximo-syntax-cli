import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import {
  displayEnvValue,
  ENV_DESCRIPTIONS,
  ENV_NAMES,
  getEnvGroup,
  getLegacyEnvNotices,
  getUnknownMaximoEnv,
} from "./envCatalog.js";

const root = path.resolve(import.meta.dir, "../../..");

describe("environment catalog", () => {
  // The safeguard against a variable going undocumented: adding one to the
  // code without running `bun run env:catalog` fails here.
  test("the generated catalog, docs and schema match the source", () => {
    const r = spawnSync(process.execPath, ["run", path.join(root, "scripts/env-catalog.ts"), "--check"], { cwd: root, encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  }, 30000);

  test("every hand-written description is for a variable the code reads", () => {
    const known = new Set(ENV_NAMES);
    expect(Object.keys(ENV_DESCRIPTIONS).filter((k) => !known.has(k))).toEqual([]);
  });

  test("groups", () => {
    expect(getEnvGroup("OPENAI_BASE_URL")).toBe("Provider and model");
    expect(getEnvGroup("AWS_REGION")).toBe("Cloud providers");
    expect(getEnvGroup("MAXIMO_SYNTAX_AUTO_UPDATE_MODE")).toBe("Updates");
    expect(getEnvGroup("DISABLE_TELEMETRY")).toBe("Privacy and telemetry");
    expect(getEnvGroup("MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS")).toBe("Network and timeouts");
  });

  test("secrets are hidden, long values shortened, counts are not secrets", () => {
    expect(displayEnvValue("OPENAI_API_KEY", "sk-123")).toBe("(set, hidden)");
    expect(displayEnvValue("GITHUB_TOKEN", "x")).toBe("(set, hidden)");
    expect(displayEnvValue("MAX_MCP_OUTPUT_TOKENS", "25000")).toBe("25000");
    expect(displayEnvValue("X", "a".repeat(100))).toHaveLength(60);
  });

  test("older names get a notice that names the current one when there is one", () => {
    const known = new Set(["MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS", "CLAUDE_STREAM_IDLE_TIMEOUT_MS", "MAXIMO_SYNTAX_DEBUG", "OPENCLAUDE_USE_READABLE_STDIN"]);
    const notices = getLegacyEnvNotices(
      { CLAUDE_STREAM_IDLE_TIMEOUT_MS: "5", CLAUDE_CODE_DEBUG: "1", OPENCLAUDE_USE_READABLE_STDIN: "1", CLAUDE_PID: "9", OTHER: "1" },
      known
    );
    expect(notices).toEqual([
      { name: "CLAUDE_CODE_DEBUG", replacement: "MAXIMO_SYNTAX_DEBUG", stillRead: false },
      { name: "CLAUDE_PID", replacement: undefined, stillRead: false },
      { name: "CLAUDE_STREAM_IDLE_TIMEOUT_MS", replacement: "MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS", stillRead: true },
      { name: "OPENCLAUDE_USE_READABLE_STDIN", replacement: "MAXIMO_SYNTAX_USE_READABLE_STDIN", stillRead: true },
    ]);
  });

  test("unknown MAXIMO_* names are flagged", () => {
    expect(getUnknownMaximoEnv({ MAXIMO_SYNTAX_TYPO: "1", MAXIMO_CONFIG_DIR: "/x" }, new Set(["MAXIMO_CONFIG_DIR"]))).toEqual(["MAXIMO_SYNTAX_TYPO"]);
  });
});
