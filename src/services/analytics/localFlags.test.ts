import { afterEach, describe, expect, test } from "bun:test";
import {
  checkStatsigFeatureGate_CACHED_MAY_BE_STALE,
  resetGrowthBook,
  getDynamicConfig_CACHED_MAY_BE_STALE,
  getFeatureValue_CACHED_MAY_BE_STALE,
  getFeatureValue_DEPRECATED,
} from "./featureFlags.js";
import { LOCAL_FLAG_DEFAULTS, LOCAL_FLAG_DEFAULTS_EXCLUDED } from "./localFlagDefaults.js";
import {
  getFlagOverridesFromEnv,
  getMetricsEndpoint,
  getTelemetryEndpoint,
} from "./telemetrySettings.js";

const KEYS = [
  "MAXIMO_SYNTAX_TELEMETRY_ENDPOINT",
  "MAXIMO_SYNTAX_METRICS_ENDPOINT",
  "MAXIMO_SYNTAX_FLAGS_URL",
  "MAXIMO_SYNTAX_GB_BASE_URL",
  "MAXIMO_SYNTAX_FLAGS_CLIENT_KEY",
  "MAXIMO_SYNTAX_FLAG_OVERRIDES",
  "DISABLE_TELEMETRY",
  "MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC",
];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
function clear() {
  for (const k of KEYS) delete process.env[k];
}

describe("local flag values", () => {
  test("flags read the recorded local values with no server", async () => {
    clear();
    expect(checkStatsigFeatureGate_CACHED_MAY_BE_STALE("maximo_streaming_tool_execution2")).toBe(
      LOCAL_FLAG_DEFAULTS.maximo_streaming_tool_execution2 as boolean
    );
    expect(getFeatureValue_CACHED_MAY_BE_STALE("maximo_amber_flint", false)).toBe(
      LOCAL_FLAG_DEFAULTS.maximo_amber_flint as boolean
    );
    expect(await getFeatureValue_DEPRECATED("maximo_amber_flint", false)).toBe(
      LOCAL_FLAG_DEFAULTS.maximo_amber_flint as boolean
    );
  });

  test("an unknown flag keeps the caller's default", () => {
    clear();
    expect(getFeatureValue_CACHED_MAY_BE_STALE("maximo_flag_that_does_not_exist", 42)).toBe(42);
    expect(checkStatsigFeatureGate_CACHED_MAY_BE_STALE("maximo_gate_that_does_not_exist")).toBe(false);
  });

  test("flags that steered Anthropic services are not in the table", () => {
    for (const name of LOCAL_FLAG_DEFAULTS_EXCLUDED) {
      expect(name in LOCAL_FLAG_DEFAULTS).toBe(false);
    }
    expect(getDynamicConfig_CACHED_MAY_BE_STALE("maximo_1p_event_batch_config", {})).toEqual({});
    expect(checkStatsigFeatureGate_CACHED_MAY_BE_STALE("maximo_log_datadog_events")).toBe(false);
  });

  test("no recorded value points at an Anthropic address", () => {
    expect(JSON.stringify(LOCAL_FLAG_DEFAULTS)).not.toMatch(/https?:\/\/[^"]*anthropic\.com/);
  });
});

describe("telemetry settings", () => {
  test("everything is off by default", () => {
    clear();
    expect(getTelemetryEndpoint()).toBeNull();
    expect(getMetricsEndpoint()).toBeNull();
  });

  test("endpoints are used only when set, and only http(s)", () => {
    clear();
    process.env.MAXIMO_SYNTAX_TELEMETRY_ENDPOINT = "https://telemetry.example.com/events";
    process.env.MAXIMO_SYNTAX_METRICS_ENDPOINT = "file:///etc/passwd";
    expect(getTelemetryEndpoint()).toBe("https://telemetry.example.com/events");
    expect(getMetricsEndpoint()).toBeNull();
  });

  test("DISABLE_TELEMETRY and essential-traffic mode win", () => {
    clear();
    process.env.MAXIMO_SYNTAX_TELEMETRY_ENDPOINT = "https://telemetry.example.com/events";
    process.env.DISABLE_TELEMETRY = "1";
    expect(getTelemetryEndpoint()).toBeNull();
    delete process.env.DISABLE_TELEMETRY;
    process.env.MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC = "1";
    expect(getTelemetryEndpoint()).toBeNull();
  });

  test("MAXIMO_SYNTAX_FLAG_OVERRIDES must be a JSON object", () => {
    clear();
    process.env.MAXIMO_SYNTAX_FLAG_OVERRIDES = '{"maximo_amber_flint": false}';
    expect(getFlagOverridesFromEnv()).toEqual({ maximo_amber_flint: false });
    process.env.MAXIMO_SYNTAX_FLAG_OVERRIDES = "[1,2]";
    expect(getFlagOverridesFromEnv()).toBeNull();
    process.env.MAXIMO_SYNTAX_FLAG_OVERRIDES = "not json";
    expect(getFlagOverridesFromEnv()).toBeNull();
  });
});

describe("X5: flags are local only", () => {
  test("overrides win, and old tengu_ keys count as maximo_ names", () => {
    clear();
    const oldKey = "ten" + "gu_amber_flint";
    process.env.MAXIMO_SYNTAX_FLAG_OVERRIDES = JSON.stringify({ [oldKey]: "from-old-name", maximo_some_new_flag: 7 });
    resetGrowthBook();
    expect(getFeatureValue_CACHED_MAY_BE_STALE<unknown>("maximo_amber_flint", false)).toBe("from-old-name");
    expect(getFeatureValue_CACHED_MAY_BE_STALE("maximo_some_new_flag", 0)).toBe(7);
    delete process.env.MAXIMO_SYNTAX_FLAG_OVERRIDES;
    resetGrowthBook();
    expect(getFeatureValue_CACHED_MAY_BE_STALE("maximo_some_new_flag", 0)).toBe(0);
  });

  test("no flag name in the table still uses the old prefix", () => {
    expect(Object.keys(LOCAL_FLAG_DEFAULTS).filter((k: string) => k.startsWith("ten" + "gu_"))).toEqual([]);
  });
});
