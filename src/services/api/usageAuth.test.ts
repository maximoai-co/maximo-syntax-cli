import { expect, test } from "bun:test";
import { getMyTabulonUsageProvider, getUsageKey, isMaximoApiUrl } from "./usageAuth.js";

test("usage accepts only keys for the Maximo API", () => {
  const saved = { openAIBaseUrl: "https://api.maximoai.co/v1", maximoApiKey: "saved" };
  expect(getUsageKey({ OPENAI_API_KEY: "current" }, saved)).toBe("current");
  expect(getUsageKey({ MAXIMO_API_KEY: "explicit" }, saved)).toBe("explicit");
  expect(getUsageKey({}, saved)).toBe("saved");
  for (const url of ["invalid", "http://api.maximoai.co", "https://api.maximoai.co.invalid", "https://example.org/maximoai.co"]) {
    expect(isMaximoApiUrl(url)).toBe(false);
    const env = { OPENAI_API_KEY: "other", OPENAI_BASE_URL: url };
    expect(getUsageKey(env, { ...saved, openAIBaseUrl: url })).toBeUndefined();
    expect(getUsageKey(env, saved)).toBe("saved");
  }
});

test("MyTabulon usage keeps keys scoped to the selected provider", () => {
  const baseUrl = "https://api.mytabulon.com/v1";
  const saved = { openAIBaseUrl: baseUrl, maximoApiKey: "saved" };
  expect(getUsageKey({}, saved)).toBeUndefined();
  expect(getMyTabulonUsageProvider({}, saved)).toEqual({ baseUrl, apiKey: "saved" });
  expect(getMyTabulonUsageProvider({ OPENAI_BASE_URL: baseUrl }, {
    openAIBaseUrl: "https://api.maximoai.co/v1",
    maximoApiKey: "other",
  })).toBeNull();
  for (const url of ["http://api.mytabulon.com", "https://api.mytabulon.com.invalid"]) {
    expect(getMyTabulonUsageProvider({ OPENAI_BASE_URL: url, OPENAI_API_KEY: "current" }, saved)).toBeNull();
  }
});
