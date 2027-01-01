import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { artifactName, hostTarget, standaloneExternals } from "./build-native.mjs";

describe("native build helpers", () => {
  test("host targets", () => {
    expect(hostTarget("linux", "x64")).toBe("bun-linux-x64");
    expect(hostTarget("darwin", "arm64")).toBe("bun-darwin-arm64");
    expect(hostTarget("win32", "x64")).toBe("bun-windows-x64");
    expect(() => hostTarget("aix", "x64")).toThrow();
    expect(() => hostTarget("linux", "ia32")).toThrow();
  });
  test("download names", () => {
    expect(artifactName("bun-linux-x64")).toBe("maximo-syntax-linux-x64");
    expect(artifactName("bun-windows-x64")).toBe("maximo-syntax-windows-x64.exe");
    expect(artifactName("bun-linux-x64-baseline")).toBe("maximo-syntax-linux-x64");
    expect(() => artifactName("bun-freebsd-x64")).toThrow();
  });
  test("reads the standalone externals from the build script", () => {
    const src = fs.readFileSync(path.join(import.meta.dir, "build.ts"), "utf8");
    const ext = standaloneExternals(src);
    expect(ext).toContain("sharp");
    expect(ext.length).toBeGreaterThan(3);
  });
});
