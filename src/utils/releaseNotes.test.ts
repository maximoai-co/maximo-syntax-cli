import { expect, test } from "bun:test";
import { CHANGELOG_URL, getAllReleaseNotes, getRecentReleaseNotes, parseChangelog } from "./releaseNotes.js";

const changelog = `# Changelog

## Unreleased

### Added

- Not released yet.

## 0.2.4

### Fixed

- Fixed one thing.

## 0.2.3

- Older change.
`;

test("X1: release notes come from Maximo Syntax's own changelog", () => {
  expect(CHANGELOG_URL).toContain("github.com/maximoai-co/maximo-syntax-cli");
});

test("the Unreleased section is skipped and versions still sort", () => {
  expect(Object.keys(parseChangelog(changelog))).toEqual(["0.2.4", "0.2.3"]);
  expect(getRecentReleaseNotes("0.2.4", "0.2.3", changelog)).toEqual(["Fixed one thing."]);
  expect(getAllReleaseNotes(changelog).map(([v]) => v)).toEqual(["0.2.3", "0.2.4"]);
});
