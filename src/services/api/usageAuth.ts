/** A saved key can belong to a different provider after switching profiles. */
function hasOrigin(url: string | undefined, origin: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

type SavedProvider = { openAIBaseUrl?: string; maximoApiKey?: string };

export function isMaximoApiUrl(url: string | undefined): boolean {
  return hasOrigin(url, "https://api.maximoai.co");
}

export function getMyTabulonUsageProvider(env: NodeJS.ProcessEnv, saved: SavedProvider) {
  const origin = "https://api.mytabulon.com";
  const baseUrl = (env.OPENAI_BASE_URL || saved.openAIBaseUrl || "").replace(/\/+$/, "");
  if (!hasOrigin(baseUrl, origin)) return null;
  const savedKey = hasOrigin(saved.openAIBaseUrl, origin) ? saved.maximoApiKey : undefined;
  const apiKey = env.OPENAI_API_KEY || savedKey;
  return apiKey ? { baseUrl, apiKey } : null;
}

export function getUsageKey(
  env: NodeJS.ProcessEnv,
  saved: SavedProvider
): string | undefined {
  if (isMaximoApiUrl(env.OPENAI_BASE_URL || saved.openAIBaseUrl) && env.OPENAI_API_KEY) {
    return env.OPENAI_API_KEY;
  }
  if (env.MAXIMO_API_KEY && (!env.MAXIMO_BASE_URL || isMaximoApiUrl(env.MAXIMO_BASE_URL))) {
    return env.MAXIMO_API_KEY;
  }
  if (!saved.openAIBaseUrl || isMaximoApiUrl(saved.openAIBaseUrl)) {
    return saved.maximoApiKey;
  }
  return undefined;
}
