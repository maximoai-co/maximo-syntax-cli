import { expect, test } from "bun:test";
// The build inlines MACRO; tests provide it.
(globalThis as any).MACRO ??= { VERSION: "99.0.0", DISPLAY_VERSION: "0.2.4" };
const { createGitHubIssueUrl } = await import("./Feedback.js");

test("X1: /bug drafts an issue on the Maximo Syntax repo with secrets removed", () => {
  const url = createGitHubIssueUrl("Crash on start", "it broke with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", [
    { error: "boom", timestamp: "now" },
  ]);
  expect(url.startsWith("https://github.com/maximoai-co/maximo-syntax-cli/issues/new?")).toBe(true);
  const body = decodeURIComponent(url);
  expect(body).toContain("Crash on start");
  expect(body).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
  expect(body).not.toContain("Feedback ID");
});
