import { expect, test } from "bun:test";
import { cloudSettings } from "./cloudSettings.js";
import { isProviderManagedEnvVar } from "./managedEnvConstants.js";

test("Syntax cloud settings override SDK defaults without changing the process", () => {
  for (const [suffix, field] of [
    ["BEDROCK_BASE_URL", "bedrockUrl"],
    ["FOUNDRY_BASE_URL", "foundryUrl"],
    ["FOUNDRY_RESOURCE", "foundryResource"],
    ["FOUNDRY_API_KEY", "foundryKey"],
    ["VERTEX_PROJECT_ID", "vertexProject"],
  ] as const) {
    const name = "MAXIMO_SYNTAX_" + suffix;
    const settings = { ["ANTHROPIC_" + suffix]: "sdk" };
    expect(cloudSettings(settings)[field]).toBe("sdk");
    expect(cloudSettings({ ...settings, [name]: "syntax" })[field]).toBe("syntax");
    expect(cloudSettings(settings)[field]).toBe("sdk");
    expect(isProviderManagedEnvVar(name)).toBe(true);
  }
});

test("a Syntax Foundry endpoint replaces the opposite legacy setting", () => {
  expect(cloudSettings({
    MAXIMO_SYNTAX_FOUNDRY_RESOURCE: "project",
    ANTHROPIC_FOUNDRY_BASE_URL: "https://example.org",
  }).foundryUrl).toBe("");
  expect(cloudSettings({
    MAXIMO_SYNTAX_FOUNDRY_BASE_URL: "https://example.org",
    ANTHROPIC_FOUNDRY_RESOURCE: "project",
  }).foundryResource).toBe("");
});
