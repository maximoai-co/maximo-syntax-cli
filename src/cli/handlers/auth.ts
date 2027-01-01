/* eslint-disable custom-rules/no-process-exit -- CLI subcommand handler intentionally exits */

import {
  clearAuthRelatedCaches,
  performLogout,
} from "../../commands/logout/logout.js";
import {
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
  logEvent,
} from "../../services/analytics/index.js";
import { getSSLErrorHint } from "../../services/api/errorUtils.js";
import { fetchAndStoreMaximoCodeFirstTokenDate } from "../../services/api/firstTokenDate.js";
import {
  configureOpenCodeProvider,
  configureOpenRouterProvider,
} from "../../services/api/maximoModels.js";
import {
  createAndStoreApiKey,
  fetchAndStoreUserRoles,
  refreshOAuthToken,
  shouldUseMaximoAIAuth,
  storeOAuthAccountInfo,
} from "../../services/oauth/client.js";
import { getOauthProfileFromOauthToken } from "../../services/oauth/getOauthProfile.js";
import { OAuthService } from "../../services/oauth/index.js";
import type { OAuthTokens } from "../../services/oauth/types.js";
import {
  clearOAuthTokenCache,
  getApiKeyWithSource,
  getAuthTokenSource,
  getOauthAccountInfo,
  getSubscriptionType,
  isUsing3PServices,
  saveOAuthTokensIfNeeded,
  validateForceLoginOrg,
} from "../../utils/auth.js";
import { saveGlobalConfig } from "../../utils/config.js";
import type { OpenCodePlan } from "../../utils/config.js";
import { logForDebugging } from "../../utils/debug.js";
import { isRunningOnHomespace } from "../../utils/envUtils.js";
import { errorMessage } from "../../utils/errors.js";
import { logError } from "../../utils/log.js";
import { getAPIProvider } from "../../utils/model/providers.js";
import { getInitialSettings } from "../../utils/settings/settings.js";
import { jsonStringify } from "../../utils/slowOperations.js";
import { refreshPlanAccess } from "../../services/api/usage.js";
import {
  buildAccountProperties,
  buildAPIProviderProperties,
} from "../../utils/status.js";

/**
 * Shared post-token-acquisition logic. Saves tokens, fetches profile/roles,
 * and sets up the local auth state.
 */
export async function installOAuthTokens(tokens: OAuthTokens): Promise<void> {
  // Clear old state before saving new credentials
  await performLogout({ clearOnboarding: false });

  // Reuse pre-fetched profile if available, otherwise fetch fresh
  const profile =
    tokens.profile ?? (await getOauthProfileFromOauthToken(tokens.accessToken));
  if (profile) {
    storeOAuthAccountInfo({
      accountUuid: profile.account.uuid,
      emailAddress: profile.account.email,
      organizationUuid: profile.organization.uuid,
      displayName: profile.account.display_name || undefined,
      username:
        (profile.account as { username?: string }).username || undefined,
      profilePhotoUrl:
        (profile.account as { profile_photo_url?: string }).profile_photo_url ||
        undefined,
      hasExtraUsageEnabled:
        profile.organization.has_extra_usage_enabled ?? undefined,
      billingType: profile.organization.billing_type ?? undefined,
      subscriptionCreatedAt:
        profile.organization.subscription_created_at ?? undefined,
      accountCreatedAt: profile.account.created_at,
    });
  } else if (tokens.tokenAccount) {
    // Fallback to token exchange account data when profile endpoint fails
    storeOAuthAccountInfo({
      accountUuid: tokens.tokenAccount.uuid,
      emailAddress: tokens.tokenAccount.emailAddress,
      organizationUuid: tokens.tokenAccount.organizationUuid,
    });
  }

  const storageResult = saveOAuthTokensIfNeeded(tokens);
  clearOAuthTokenCache();

  if (storageResult.warning) {
    logEvent("maximo_oauth_storage_warning", {
      warning:
        storageResult.warning as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
    });
  }

  // Roles and first-token-date may fail for limited-scope tokens (e.g.
  // inference-only from setup-token). They're not required for core auth.
  await fetchAndStoreUserRoles(tokens.accessToken).catch((err) =>
    logForDebugging(String(err), { level: "error" })
  );

  if (shouldUseMaximoAIAuth(tokens.scopes)) {
    await fetchAndStoreMaximoCodeFirstTokenDate().catch((err) =>
      logForDebugging(String(err), { level: "error" })
    );

    // For Maximo AI OAuth (Option 2), set up OpenAI-compatible configuration
    // The OAuth access token serves as the API key for OpenAI-compatible endpoints
    saveGlobalConfig((current) => ({
      ...current,
      maximoApiKey: tokens.accessToken,
      openAIBaseUrl: "https://api.maximoai.co/v1",
      openAIProvider: "maximoai",
      mytabulonDefaultModel: undefined,
      mytabulonAccount: undefined,
      openCodePlan: undefined,
      maximoFreeModel: undefined,
    }));

    // Set environment variables for immediate use in this session
    process.env.MAXIMO_SYNTAX_USE_OPENAI = "true";
    process.env.OPENAI_BASE_URL = "https://api.maximoai.co/v1";
    process.env.OPENAI_API_KEY = tokens.accessToken;
    process.env.OPENAI_MODEL = "maximo-pandora-3.9-nano";
    await refreshPlanAccess();
  } else {
    // API key creation is critical for Console users — let it throw.
    const apiKey = await createAndStoreApiKey(tokens.accessToken);
    if (!apiKey) {
      throw new Error(
        "Unable to create API key. The server accepted the request but did not return a key."
      );
    }
  }

  await clearAuthRelatedCaches();
}

export async function authLogin({
  email,
  sso,
  console: useConsole,
  maximoai,
  openrouter,
  opencode,
  opencodePlan,
  apiKey,
}: {
  email?: string;
  sso?: boolean;
  console?: boolean;
  maximoai?: boolean;
  openrouter?: boolean;
  opencode?: boolean;
  opencodePlan?: string;
  apiKey?: string;
}): Promise<void> {
  if (openrouter || opencode) {
    if (useConsole || maximoai || sso || (openrouter && opencode)) {
      process.stderr.write(
        "Error: choose exactly one OpenAI-compatible provider for this login.\n",
      );
      process.exit(1);
    }
    if (!apiKey?.trim()) {
      process.stderr.write(
        "Error: an API key is required. Use --api-key or the interactive /login flow.\n",
      );
      process.exit(1);
    }
    if (opencodePlan && opencodePlan !== "zen" && opencodePlan !== "go") {
      process.stderr.write("Error: --opencode-plan must be zen or go.\n");
      process.exit(1);
    }

    try {
      const result = openrouter
        ? await configureOpenRouterProvider(apiKey)
        : await configureOpenCodeProvider(
            apiKey,
            (opencodePlan ?? "zen") as OpenCodePlan,
          );
      if (result.warning) process.stderr.write(`${result.warning}\n`);
      saveGlobalConfig((current) => ({
        ...current,
        hasCompletedOnboarding: true,
      }));
      process.stdout.write("Login successful.\n");
      process.exit(0);
    } catch (err) {
      process.stderr.write(`Login failed: ${errorMessage(err)}\n`);
      process.exit(1);
    }
  }

  if (useConsole && maximoai) {
    process.stderr.write(
      "Error: --console and --maximoai cannot be used together.\n"
    );
    process.exit(1);
  }

  const settings = getInitialSettings();
  // forceLoginMethod is a hard constraint (enterprise setting) — matches ConsoleOAuthFlow behavior.
  // Without it, --console selects Console; --maximoai (or no flag) selects maximo.ai.
  const loginWithMaximoAi = settings.forceLoginMethod
    ? settings.forceLoginMethod === "maximoai"
    : !useConsole;
  const orgUUID = settings.forceLoginOrgUUID;

  // Fast path: if a refresh token is provided via env var, skip the browser
  // OAuth flow and exchange it directly for tokens.
  const envRefreshToken = process.env.MAXIMO_SYNTAX_OAUTH_REFRESH_TOKEN;
  if (envRefreshToken) {
    const envScopes = process.env.MAXIMO_SYNTAX_OAUTH_SCOPES;
    if (!envScopes) {
      process.stderr.write(
        "MAXIMO_SYNTAX_OAUTH_SCOPES is required when using MAXIMO_SYNTAX_OAUTH_REFRESH_TOKEN.\n" +
          "Set it to the space-separated scopes the refresh token was issued with\n" +
          '(e.g. "user:inference" or "user:profile user:inference user:sessions:maximo_syntax user:mcp_servers").\n'
      );
      process.exit(1);
    }

    const scopes = envScopes.split(/\s+/).filter(Boolean);

    try {
      logEvent("maximo_login_from_refresh_token", {});

      const tokens = await refreshOAuthToken(envRefreshToken, { scopes });
      await installOAuthTokens(tokens);

      const orgResult = await validateForceLoginOrg();
      if (!orgResult.valid) {
        process.stderr.write(orgResult.message + "\n");
        process.exit(1);
      }

      // Mark onboarding complete — interactive paths handle this via
      // the Onboarding component, but the env var path skips it.
      saveGlobalConfig((current) => {
        if (current.hasCompletedOnboarding) return current;
        return { ...current, hasCompletedOnboarding: true };
      });

      logEvent("maximo_oauth_success", {
        loginWithMaximoAi: shouldUseMaximoAIAuth(tokens.scopes),
      });
      process.stdout.write("Login successful.\n");
      process.exit(0);
    } catch (err) {
      logError(err);
      const sslHint = getSSLErrorHint(err);
      process.stderr.write(
        `Login failed: ${errorMessage(err)}\n${sslHint ? sslHint + "\n" : ""}`
      );
      process.exit(1);
    }
  }

  const resolvedLoginMethod = sso ? "sso" : undefined;

  const oauthService = new OAuthService();

  try {
    logEvent("maximo_oauth_flow_start", { loginWithMaximoAi });

    const result = await oauthService.startOAuthFlow(
      async (url) => {
        process.stdout.write("Opening browser to sign in…\n");
        process.stdout.write(`If the browser didn't open, visit: ${url}\n`);
      },
      {
        loginWithMaximoAi,
        loginHint: email,
        loginMethod: resolvedLoginMethod,
        orgUUID,
      }
    );

    await installOAuthTokens(result);

    const orgResult = await validateForceLoginOrg();
    if (!orgResult.valid) {
      process.stderr.write(orgResult.message + "\n");
      process.exit(1);
    }

    logEvent("maximo_oauth_success", { loginWithMaximoAi });

    process.stdout.write("Login successful.\n");
    process.exit(0);
  } catch (err) {
    logError(err);
    const sslHint = getSSLErrorHint(err);
    process.stderr.write(
      `Login failed: ${errorMessage(err)}\n${sslHint ? sslHint + "\n" : ""}`
    );
    process.exit(1);
  } finally {
    oauthService.cleanup();
  }
}

export async function authStatus(opts: {
  json?: boolean;
  text?: boolean;
}): Promise<void> {
  const { source: authTokenSource, hasToken } = getAuthTokenSource();
  const { source: apiKeySource } = getApiKeyWithSource();
  const hasApiKeyEnvVar =
    !!process.env.ANTHROPIC_API_KEY && !isRunningOnHomespace();
  const oauthAccount = getOauthAccountInfo();
  const subscriptionType = getSubscriptionType();
  const using3P = isUsing3PServices();
  const loggedIn =
    hasToken || apiKeySource !== "none" || hasApiKeyEnvVar || using3P;

  // Determine auth method
  let authMethod: string = "none";
  if (using3P) {
    authMethod = "third_party";
  } else if (authTokenSource === "maximo.ai") {
    authMethod = "maximo.ai";
  } else if (authTokenSource === "apiKeyHelper") {
    authMethod = "api_key_helper";
  } else if (authTokenSource !== "none") {
    authMethod = "oauth_token";
  } else if (apiKeySource === "ANTHROPIC_API_KEY" || hasApiKeyEnvVar) {
    authMethod = "api_key";
  } else if (apiKeySource === "/login managed key") {
    authMethod = "maximo.ai";
  }

  if (opts.text) {
    const properties = [
      ...buildAccountProperties(),
      ...buildAPIProviderProperties(),
    ];
    let hasAuthProperty = false;
    for (const prop of properties) {
      const value =
        typeof prop.value === "string"
          ? prop.value
          : Array.isArray(prop.value)
          ? prop.value.join(", ")
          : null;
      if (value === null || value === "none") {
        continue;
      }
      hasAuthProperty = true;
      if (prop.label) {
        process.stdout.write(`${prop.label}: ${value}\n`);
      } else {
        process.stdout.write(`${value}\n`);
      }
    }
    if (!hasAuthProperty && hasApiKeyEnvVar) {
      process.stdout.write("API key: ANTHROPIC_API_KEY\n");
    }
    if (!loggedIn) {
      process.stdout.write(
        "Not logged in. Run maximo auth login to authenticate.\n"
      );
    }
  } else {
    const apiProvider = getAPIProvider();
    const resolvedApiKeySource =
      apiKeySource !== "none"
        ? apiKeySource
        : hasApiKeyEnvVar
        ? "ANTHROPIC_API_KEY"
        : null;
    const output: Record<string, string | boolean | null> = {
      loggedIn,
      authMethod,
      apiProvider,
    };
    if (resolvedApiKeySource) {
      output.apiKeySource = resolvedApiKeySource;
    }
    if (authMethod === "maximo.ai") {
      output.email = oauthAccount?.emailAddress ?? null;
      output.orgId = oauthAccount?.organizationUuid ?? null;
      output.orgName = oauthAccount?.organizationName ?? null;
      output.subscriptionType = subscriptionType ?? null;
    }

    process.stdout.write(jsonStringify(output, null, 2) + "\n");
  }
  process.exit(loggedIn ? 0 : 1);
}

export async function authLogout(): Promise<void> {
  try {
    await performLogout({ clearOnboarding: false });
  } catch {
    process.stderr.write("Failed to log out.\n");
    process.exit(1);
  }
  process.stdout.write(
    "Successfully logged out from your Maximo AI account.\n"
  );
  process.exit(0);
}
