import { expect, test } from "bun:test";
import { isCompiledBinary, isInBundledMode } from "./bundledMode.js";

test("a script run by bun is neither a compiled binary nor bundled", () => {
  expect(isCompiledBinary()).toBe(false);
  expect(isInBundledMode()).toBe(false);
});
