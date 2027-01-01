import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeHome, mockEnv, repoRoot, runCli, startMockModel } from "../helpers/cliHarness.mjs";

const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const legacyBrand = /anthropic|claude/i;

test("the published guide and release notes identify Maximo Syntax", () => {
  expect(pkg.author).toBe("Maximo AI Ltd");
  for (const name of ["README.md", "CHANGELOG.md"]) {
    const text = readFileSync(join(repoRoot, name), "utf8");
    expect(text).toContain("Maximo Syntax");
    expect(text).not.toMatch(legacyBrand);
  }
});

test("help, version and a new session use Maximo Syntax by default", async () => {
  const home = makeHome();
  const model = await startMockModel();
  try {
    const opts = { env: mockEnv(home, model), cwd: home.home };
    const version = await runCli(["--version"], opts);
    expect(version.code).toBe(0);
    expect(version.out.trim()).toBe(`${pkg.version} (Maximo Syntax)`);
    const help = await runCli(["--help"], opts);
    expect(help.code).toBe(0);
    expect(help.out).toContain("Maximo Syntax CLI");
    expect(help.out + help.err).not.toMatch(legacyBrand);
    writeFileSync(join(home.home, "MAXIMO.md"), "Read the project checklist.");
    const result = await runCli(["-p", "Say hello"], opts);
    expect(result.code).toBe(0);
    expect(result.out.trim()).toBe("smoke-ok");
    expect(model.requests).toHaveLength(1);
    const system = model.requests[0].messages.filter((m: { role: string }) => m.role === "system");
    expect(JSON.stringify(system)).toContain("Maximo Syntax");
    const messages = JSON.stringify(model.requests[0].messages);
    expect(messages).toContain("Read the project checklist.");
    expect(messages).toContain("# maximoMd");
    expect(messages).not.toMatch(legacyBrand);
  } finally {
    await model.close();
    home.cleanup();
  }
}, 120_000);
