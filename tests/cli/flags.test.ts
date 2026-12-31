// Contract tests for flags, help and settings layering in the built CLI.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertBuilt, cleanEnv, makeHome, mockEnv, runCli, runPrompt, startMockModel } from "../helpers/cliHarness.mjs";

const T = 60_000;
let home: ReturnType<typeof makeHome>;

beforeAll(() => {
  assertBuilt();
  home = makeHome();
});
afterAll(() => home?.cleanup());

const env = () => cleanEnv({ HOME: home.home, MAXIMO_CONFIG_DIR: home.configDir, NO_COLOR: "1", COLUMNS: "100" });

test(
  "--version prints a semver",
  async () => {
    const r = await runCli(["--version"], { env: env() });
    expect(r.code).toBe(0);
    expect(r.out.trim()).toMatch(/^\d+\.\d+\.\d+ \(Maximo Syntax\)$/);
  },
  T
);

test(
  "--help lists the documented flags",
  async () => {
    const r = await runCli(["--help"], { env: env() });
    expect(r.code).toBe(0);
    // Any change to flags or their help text must update this snapshot on purpose.
    expect(r.out).toMatchSnapshot("help text");
  },
  T
);

test(
  "an unknown flag fails with a non-zero exit code",
  async () => {
    const r = await runCli(["--definitely-not-a-flag"], { env: env() });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("unknown option");
  },
  T
);

test(
  "settings layer user < project < local < --settings",
  async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "msc-work-"));
    try {
      fs.writeFileSync(
        path.join(home.configDir, "settings.json"),
        JSON.stringify({ env: { LAYER: "user", ONLY_USER: "u" } })
      );
      fs.mkdirSync(path.join(work, ".maximo"));
      fs.writeFileSync(
        path.join(work, ".maximo", "settings.json"),
        JSON.stringify({ env: { LAYER: "project", ONLY_PROJECT: "p" } })
      );
      fs.writeFileSync(path.join(work, ".maximo", "settings.local.json"), JSON.stringify({ env: { LAYER: "local" } }));
      const flagFile = path.join(work, "flag.json");
      fs.writeFileSync(flagFile, JSON.stringify({ env: { LAYER: "flag" } }));

      const mock = await startMockModel((body: any) =>
        body.messages.at(-1)?.role === "tool"
          ? { text: "done" }
          : {
              toolCalls: [
                { name: "Bash", arguments: { command: 'echo "$LAYER $ONLY_USER $ONLY_PROJECT"', description: "x" } },
              ],
            }
      );
      try {
        const echo = async (extra: string[]) => {
          const r = await runPrompt("go", {
            env: mockEnv(home, mock),
            cwd: work,
            extraArgs: ["--dangerously-skip-permissions", ...extra],
          });
          return r.events.find((e: any) => e.type === "user")?.message?.content?.[0]?.content;
        };
        expect(await echo([])).toBe("local u p");
        expect(await echo(["--settings", flagFile])).toBe("flag u p");
        fs.rmSync(path.join(work, ".maximo", "settings.local.json"));
        expect(await echo([])).toBe("project u p");
      } finally {
        await mock.close();
      }
    } finally {
      fs.rmSync(path.join(home.configDir, "settings.json"), { force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
  T
);
