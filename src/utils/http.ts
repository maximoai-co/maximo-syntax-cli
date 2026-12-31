/**
 * HTTP utility constants and helpers
 */

import { getEnv } from "./envAliases.js";
import axios from "axios";
import { OAUTH_BETA_HEADER } from "../constants/oauth.js";
import {
  getApiKey,
  getMaximoAIOAuthTokens,
  handleOAuth401Error,
  isMaximoAISubscriber,
} from "./auth.js";
import { getMaximoCodeUserAgent } from "./userAgent.js";
import { getWorkload } from "./workloadContext.js";

// WARNING: We rely on `maximo-syntax` in the user agent for log filtering.
// Please do NOT change this without making sure that logging also gets updated!
export function getUserAgent(): string {
  const agentSdkVersion = getEnv("MAXIMO_SYNTAX_AGENT_SDK_VERSION")
    ? `, agent-sdk/${getEnv("MAXIMO_SYNTAX_AGENT_SDK_VERSION")}`
    : "";
  // SDK consumers can identify their app/library via CLAUDE_AGENT_SDK_CLIENT_APP
  // e.g., "my-app/1.0.0" or "my-library/2.1"
  const clientApp = getEnv("MAXIMO_SYNTAX_AGENT_SDK_CLIENT_APP")
    ? `, client-app/${getEnv("MAXIMO_SYNTAX_AGENT_SDK_CLIENT_APP")}`
    : "";
  // Turn-/process-scoped workload tag for cron-initiated requests. 1P-only
  // observability — proxies strip HTTP headers; QoS routing uses cc_workload
  // in the billing-header attribution block instead (see constants/system.ts).
  // getAnthropicClient (client.ts:98) calls this per-request inside withRetry,
  // so the read picks up the same setWorkload() value as getAttributionHeader.
  const workload = getWorkload();
  const workloadSuffix = workload ? `, workload/${workload}` : "";
  return `maximo-syntax/${MACRO.VERSION} (${process.env.USER_TYPE}, ${
    process.env.MAXIMO_SYNTAX_ENTRYPOINT ?? "cli"
  }${agentSdkVersion}${clientApp}${workloadSuffix})`;
}

export function getMCPUserAgent(): string {
  const parts: string[] = [];
  if (process.env.MAXIMO_SYNTAX_ENTRYPOINT) {
    parts.push(process.env.MAXIMO_SYNTAX_ENTRYPOINT);
  }
  if (getEnv("MAXIMO_SYNTAX_AGENT_SDK_VERSION")) {
    parts.push(`agent-sdk/${getEnv("MAXIMO_SYNTAX_AGENT_SDK_VERSION")}`);
  }
  if (getEnv("MAXIMO_SYNTAX_AGENT_SDK_CLIENT_APP")) {
    parts.push(`client-app/${getEnv("MAXIMO_SYNTAX_AGENT_SDK_CLIENT_APP")}`);
  }
  const suffix = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  return `maximo-syntax/${MACRO.VERSION}${suffix}`;
}

// User-Agent for WebFetch requests to arbitrary sites. `Maximo-User` is
// Anthropic's publicly documented agent for user-initiated fetches (what site
// operators match in robots.txt); the maximo-syntax suffix lets them distinguish
// local CLI traffic from maximo.ai server-side fetches.
export function getWebFetchUserAgent(): string {
  return `Maximo-User (${getMaximoCodeUserAgent()}; +https://support.maximo.ai/)`;
}

export type AuthHeaders = {
  headers: Record<string, string>;
  error?: string;
};

/**
 * Get authentication headers for API requests
 * Returns either OAuth headers for Max/Pro users or API key headers for regular users
 */
export function getAuthHeaders(): AuthHeaders {
  if (isMaximoAISubscriber()) {
    const oauthTokens = getMaximoAIOAuthTokens();
    if (!oauthTokens?.accessToken) {
      return {
        headers: {},
        error: "No OAuth token available",
      };
    }
    return {
      headers: {
        Authorization: `Bearer ${oauthTokens.accessToken}`,
        "anthropic-beta": OAUTH_BETA_HEADER,
      },
    };
  }
  // TODO: this will fail if the API key is being set to an LLM Gateway key
  // should we try to query keychain / credentials for a valid Anthropic key?
  const apiKey = getApiKey();
  if (!apiKey) {
    return {
      headers: {},
      error: "No API key available",
    };
  }
  return {
    headers: {
      "x-api-key": apiKey,
    },
  };
}

/**
 * Wrapper that handles OAuth 401 errors by force-refreshing the token and
 * retrying once. Addresses clock drift scenarios where the local expiration
 * check disagrees with the server.
 *
 * The request closure is called again on retry, so it should re-read auth
 * (e.g., via getAuthHeaders()) to pick up the refreshed token.
 *
 * Note: bridgeApi.ts has its own DI-injected version — handleOAuth401Error
 * transitively pulls in config.ts (~1300 modules), which breaks the SDK bundle.
 *
 * @param opts.also403Revoked - Also retry on 403 with "OAuth token has been
 *   revoked" body (some endpoints signal revocation this way instead of 401).
 */
export async function withOAuth401Retry<T>(
  request: () => Promise<T>,
  opts?: { also403Revoked?: boolean }
): Promise<T> {
  try {
    return await request();
  } catch (err) {
    if (!axios.isAxiosError(err)) throw err;
    const status = err.response?.status;
    const isAuthError =
      status === 401 ||
      (opts?.also403Revoked &&
        status === 403 &&
        typeof err.response?.data === "string" &&
        err.response.data.includes("OAuth token has been revoked"));
    if (!isAuthError) throw err;
    const failedAccessToken = getMaximoAIOAuthTokens()?.accessToken;
    if (!failedAccessToken) throw err;
    await handleOAuth401Error(failedAccessToken);
    return await request();
  }
}
