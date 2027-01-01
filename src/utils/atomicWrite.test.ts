import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msc-atomic-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("writeFileAtomic", () => {
  test("creates a new file with owner-only permissions", async () => {
    const f = path.join(dir, "new.json");
    await writeFileAtomic(f, '{"a":1}');
    expect(fs.readFileSync(f, "utf8")).toBe('{"a":1}');
    if (process.platform !== "win32") expect(fs.statSync(f).mode & 0o777).toBe(0o600);
  });
  test("replaces an existing file and leaves no temp files", async () => {
    const f = path.join(dir, "existing.json");
    fs.writeFileSync(f, "old");
    await writeFileAtomic(f, "new");
    expect(fs.readFileSync(f, "utf8")).toBe("new");
    expect(fs.readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
  test.skipIf(process.platform === "win32")("keeps a symlinked config file a symlink", async () => {
    const real = path.join(dir, "real.json");
    const link = path.join(dir, "link.json");
    fs.writeFileSync(real, "old");
    fs.symlinkSync(real, link);
    await writeFileAtomic(link, "through-link");
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, "utf8")).toBe("through-link");
  });
  test("many writers at once: the file is always one complete version", async () => {
    const f = path.join(dir, "race.json");
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeFileAtomic(f, JSON.stringify({ i, pad: "x".repeat(5000) }))));
    const parsed = JSON.parse(fs.readFileSync(f, "utf8"));
    expect(typeof parsed.i).toBe("number");
  });
});
