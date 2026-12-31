import { describe, expect, test } from "bun:test";
import {
  getAutoUpdateMode,
  isAutoUpdateSchedulerOptedIn,
  npmTagForChannel,
  parseAutoUpdateMode,
  parseNpmReleaseView,
  parseReleaseRollout,
  shouldInstallNow,
} from "./updatePolicy";

describe("update mode", () => {
  test("defaults to notify", () => {
    expect(getAutoUpdateMode({}, {})).toBe("notify");
  });
  test("setting, then env override", () => {
    expect(getAutoUpdateMode({}, { autoUpdateMode: "background" })).toBe("background");
    expect(getAutoUpdateMode({ MAXIMO_SYNTAX_AUTO_UPDATE_MODE: "on-start" }, { autoUpdateMode: "background" })).toBe("on-start");
  });
  test("accepts a few spellings and ignores junk", () => {
    expect(parseAutoUpdateMode("ON_START")).toBe("on-start");
    expect(parseAutoUpdateMode("install")).toBe("background");
    expect(parseAutoUpdateMode("sometimes")).toBeUndefined();
    expect(getAutoUpdateMode({ MAXIMO_SYNTAX_AUTO_UPDATE_MODE: "junk" }, {})).toBe("notify");
  });
  test("when each mode installs", () => {
    expect(shouldInstallNow("notify", "startup")).toBe(false);
    expect(shouldInstallNow("notify", "interval")).toBe(false);
    expect(shouldInstallNow("notify", "manual")).toBe(true);
    expect(shouldInstallNow("on-start", "startup")).toBe(true);
    expect(shouldInstallNow("on-start", "scheduler")).toBe(true);
    expect(shouldInstallNow("on-start", "interval")).toBe(false);
    expect(shouldInstallNow("background", "interval")).toBe(true);
  });
});

describe("daily scheduler", () => {
  test("is off unless opted in", () => {
    expect(isAutoUpdateSchedulerOptedIn({}, {})).toBe(false);
    expect(isAutoUpdateSchedulerOptedIn({}, { autoUpdateScheduler: true })).toBe(true);
    expect(isAutoUpdateSchedulerOptedIn({ MAXIMO_SYNTAX_AUTO_UPDATE_SCHEDULER: "1" }, {})).toBe(true);
    expect(isAutoUpdateSchedulerOptedIn({ MAXIMO_SYNTAX_AUTO_UPDATE_SCHEDULER: "0" }, { autoUpdateScheduler: true })).toBe(false);
  });
});

describe("channels and release metadata", () => {
  test("channel to npm tag", () => {
    expect(npmTagForChannel("stable")).toBe("stable");
    expect(npmTagForChannel("next")).toBe("next");
    expect(npmTagForChannel("latest")).toBe("latest");
    expect(npmTagForChannel(undefined)).toBe("latest");
  });
  test("parses npm view output with and without metadata", () => {
    expect(parseNpmReleaseView('"0.2.5"')).toEqual({ version: "0.2.5", rollout: {} });
    expect(parseNpmReleaseView("0.2.5\n")).toEqual({ version: "0.2.5", rollout: {} });
    expect(
      parseNpmReleaseView(JSON.stringify({ version: "0.2.5", maximoUpdate: { rolloutPercent: 25, maxVersion: "0.2.4" } }))
    ).toEqual({ version: "0.2.5", rollout: { rolloutPercent: 25, maxVersion: "0.2.4" } });
    expect(parseNpmReleaseView("")).toEqual({ version: null, rollout: {} });
    expect(parseNpmReleaseView('{"error":"x"}').version).toBeNull();
  });
  test("drops malformed rollout values", () => {
    expect(
      parseReleaseRollout({
        rolloutPercent: 250,
        maxVersion: "latest; rm -rf /",
        securityMinVersion: "0.2.6",
        securityCutoffDate: "not a date",
        extra: 1,
      })
    ).toEqual({ rolloutPercent: 100, securityMinVersion: "0.2.6" });
    expect(parseReleaseRollout(["x"])).toEqual({});
  });
});
