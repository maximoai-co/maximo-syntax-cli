import axios from "axios";
import { getOauthConfig } from "../../constants/oauth.js";
import { getApiKeyWithSource, getMaximoAIOAuthTokens } from "../../utils/auth.js";
import { getMaximoCodeUserAgent } from "../../utils/userAgent.js";
import { isOAuthTokenExpired, shouldUseMaximoAIAuth } from "../oauth/client.js";
import { getGlobalConfig } from "../../utils/config.js";
import { MODEL_LIST_TIMEOUT_MS } from "./streamTimeouts.js";
import { isEnvTruthy } from "../../utils/envUtils.js";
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

export type Utilization = {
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

// New detailed usage types
export type AllocationWindow = {
  limit: number;
  used: number;
  remaining: number;
  percentUsed: number;
  percentRemaining: number;
  resetAt: string;
};

export type Allocations = {
  daily: AllocationWindow;
  fiveHour: AllocationWindow;
  weekly: AllocationWindow;
};

export type SubscriptionInfo = {
  planType: string;
  isActive: boolean;
  status: string;
  nextPaymentDate: string | null;
  lastPaymentDate: string | null;
  displayAmount: string | null;
  currency: string;
};

export type BillingData = {
  walletBalance: number;
  totalSpent: number;
  totalDeposited: number;
  currency: string;
};

export type LifetimeStats = {
  totalRequests: number;
  totalTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCost: number;
  freeAllocationUsed: number;
  paidFromBalance: number;
};

export type SourceBreakdown = {
  source: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cost: number;
  freeAllocationCovered: number;
};

export type DailyHistoryItem = {
  date: string;
  requests: number;
  allocatedUsd: number;
  paidUsd: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
};

export type FairUsageWindow = {
  window: string;
  percentRemaining: number;
  resetAt: string;
};

export type FairUsageStatus = {
  isWithinLimits: boolean;
  warning: boolean;
  message: string;
  nearLimitWindows: FairUsageWindow[];
};

export type DetailedUsageResponse = {
  success: boolean;
  data: {
    plan: string;
    subscription: SubscriptionInfo;
    allocations: Allocations | null;
    billing: BillingData;
    lifetimeStats: LifetimeStats;
    sourceBreakdown: SourceBreakdown[];
    dailyHistory: DailyHistoryItem[];
    fairUsageStatus: FairUsageStatus;
  };
};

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

async function requestUsage<T>(path: string, timeout: number): Promise<T | null> {
  const auth = usageHeaders();
  if (!auth) return null;
  const response = await axios.get<T>(`${getOauthConfig().BASE_API_URL}/cli/${path}`, {
    headers: {
      "Content-Type": "application/json",
      "User-Agent": getMaximoCodeUserAgent(),
      ...auth,
    },
    timeout,
  });
  return response.data;
}

export async function fetchUtilization(): Promise<Utilization | null> {
  const provider = getMyTabulonProviderConfig();
  if (provider) return fetchMyTabulonCodingPlanUsage(provider);
  return (await requestUsage<Utilization>("oauth/usage", 5_000)) ?? {};
}

export async function fetchDetailedUsage(): Promise<DetailedUsageResponse | null> {
  if (getMyTabulonProviderConfig()) return null;
  return requestUsage<DetailedUsageResponse>("usage/detailed-usage", 10_000);
}
