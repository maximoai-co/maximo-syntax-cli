import axios from "axios";
import { getOauthConfig } from "../../constants/oauth.js";
import { getApiKeyWithSource, getMaximoAIOAuthTokens } from "../../utils/auth.js";
import { getMaximoCodeUserAgent } from "../../utils/userAgent.js";
import { isOAuthTokenExpired, shouldUseMaximoAIAuth } from "../oauth/client.js";
import { getGlobalConfig } from "../../utils/config.js";
import { MODEL_LIST_TIMEOUT_MS } from "./streamTimeouts.js";
import { isEnvTruthy } from "../../utils/envUtils.js";
import { isAtlasOnly, rememberAtlasOnly } from "./planAccess.js";
import { getMyTabulonUsageProvider, getUsageKey } from "./usageAuth.js";

export type RateLimit = {
  utilization: number | null; // a percentage from 0 to 100
  resets_at: string | null; // ISO 8601 timestamp
};

export type ExtraUsage = {
  is_enabled: boolean;
  monthly_limit: number | null;
  used_credits: number | null;
  utilization: number | null;
};

export type BankedReset = { id: string; note?: string | null; expires_at: string };

/** A Maximo account's limits. No limits at all means it pays as it goes. */
export type MaximoUsage = {
  plan: string;
  planName: string;
  dayPass: boolean;
  five_hour: RateLimit | null;
  seven_day: RateLimit | null;
  reached: string | null;
  resets: BankedReset[];
  canReset: boolean;
  credits: {
    enabled: boolean;
    balance: number;
    paying: boolean;
    payAsYouGo: boolean;
  };
};

export type Utilization = {
  /** Only from a Maximo account. */
  data?: MaximoUsage;
  five_hour?: RateLimit | null;
  seven_day?: RateLimit | null;
  seven_day_oauth_apps?: RateLimit | null;
  seven_day_opus?: RateLimit | null;
  seven_day_sonnet?: RateLimit | null;
  extra_usage?: ExtraUsage | null;
  coding_plan?: {
    active: boolean;
    plan_id: string;
    tier: string;
    name: string;
    concurrency: number | null;
    models: string[];
    daily: Array<{
      day: string;
      requests: number;
      input_tokens: number | string;
      output_tokens: number | string;
      used_percent: number;
    }>;
  };
};

type MyTabulonPool = {
  usedPercent?: number;
  resetAt?: string | null;
} | null;

type MyTabulonCodingUsage = {
  active?: boolean;
  plan_id?: string;
  tier?: string;
  name?: string;
  concurrency?: number;
  models?: string[];
  window?: MyTabulonPool;
  weekly?: MyTabulonPool;
  daily?: Array<{
    day: string;
    requests: number;
    input_tokens: number | string;
    output_tokens: number | string;
    used_percent: number;
  }>;
  error?: { message?: string };
};

function getMyTabulonProviderConfig() {
  return getMyTabulonUsageProvider(process.env, getGlobalConfig());
}

async function fetchMyTabulonCodingPlanUsage(
  provider: { baseUrl: string; apiKey: string }
): Promise<Utilization> {
  const response = await fetch(`${provider.baseUrl}/coding-plan/usage`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${provider.apiKey}`,
      "User-Agent": getMaximoCodeUserAgent(),
    },
    signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => null)) as
    | MyTabulonCodingUsage
    | null;
  if (!response.ok || !data) {
    throw new Error(
      data?.error?.message ||
        `MyTabulon usage request failed (${response.status}).`
    );
  }
  const account = getGlobalConfig().mytabulonAccount;
  const toLimit = (pool: MyTabulonPool | undefined): RateLimit | null =>
    pool
      ? {
          utilization:
            typeof pool.usedPercent === "number" ? pool.usedPercent : null,
          resets_at: pool.resetAt || null,
        }
      : null;
  return {
    five_hour: toLimit(data.window),
    seven_day: toLimit(data.weekly),
    seven_day_oauth_apps: null,
    seven_day_opus: null,
    seven_day_sonnet: null,
    extra_usage: null,
    coding_plan: {
      active: Boolean(data.active),
      plan_id: String(
        data.plan_id || account?.codingPlanId || "coding_free_v1"
      ),
      tier: String(data.tier || account?.codingPlanTier || "free"),
      name: String(data.name || account?.codingPlanName || "Coding Free"),
      concurrency:
        typeof data.concurrency === "number" ? data.concurrency : null,
      models: Array.isArray(data.models) ? data.models : [],
      daily: Array.isArray(data.daily) ? data.daily : [],
    },
  };
}

// Use the same credentials for both account views. Never write request
// headers, key prefixes or usage responses to the terminal or debug logs.
function usageHeaders(): Record<string, string> | null {
  const tokens = getMaximoAIOAuthTokens();
  if (tokens?.accessToken && shouldUseMaximoAIAuth(tokens.scopes) &&
      !isOAuthTokenExpired(tokens.expiresAt)) {
    return { Authorization: `Bearer ${tokens.accessToken}` };
  }
  const key = getUsageKey(process.env, getGlobalConfig());
  if (key) return { "x-api-key": key };

  // CI and tests do not use the interactive login keychain.
  if (isEnvTruthy(process.env.CI) || process.env.NODE_ENV === "test") return null;

  // A direct SDK key or a helper can belong to a different service.
  const managed = getApiKeyWithSource({ skipRetrievingKeyFromApiKeyHelper: true });
  return managed.source === "/login managed key" && managed.key
    ? { "x-api-key": managed.key }
    : null;
}

async function requestUsage<T>(
  path: string,
  send?: { method: "POST" | "PUT"; data: Record<string, unknown> }
): Promise<T | null> {
  const auth = usageHeaders();
  if (!auth) return null;
  const response = await axios.request<T>({
    url: `${getOauthConfig().BASE_API_URL}/cli/${path}`,
    method: send?.method ?? "GET",
    data: send?.data,
    headers: {
      "Content-Type": "application/json",
      "User-Agent": getMaximoCodeUserAgent(),
      ...auth,
    },
    timeout: 8_000,
  });
  return response.data;
}

export async function fetchUtilization(): Promise<Utilization | null> {
  const provider = getMyTabulonProviderConfig();
  if (provider) return fetchMyTabulonCodingPlanUsage(provider);
  const usage = await requestUsage<Utilization>("oauth/usage");
  const atlasOnly = isAtlasOnly(usage);
  if (atlasOnly !== undefined) rememberAtlasOnly(atlasOnly);
  return usage ?? {};
}

/**
 * Learns whether this account covers the Atlas models only, so the first
 * message goes to a model it can use. Never stands in the way of signing in.
 */
export async function refreshPlanAccess(): Promise<void> {
  if (getMyTabulonProviderConfig()) return;
  await fetchUtilization().catch(() => null);
}

type AccountAnswer = { usage?: MaximoUsage };

/** Spends one banked reset. Asking twice with the same id spends it once. */
export async function spendBankedReset(id: string): Promise<MaximoUsage | null> {
  const answer = await requestUsage<AccountAnswer>("usage/resets/use", { method: "POST", data: { id } });
  return answer?.usage ?? null;
}

/** Chooses whether requests carry on with API credits at a limit. */
export async function setCreditsSwitch(enabled: boolean): Promise<MaximoUsage | null> {
  const answer = await requestUsage<AccountAnswer>("usage/credits", { method: "PUT", data: { enabled } });
  return answer?.usage ?? null;
}
