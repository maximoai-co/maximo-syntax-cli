import { cloudSettings } from "../../utils/cloudSettings.js";
import { getEnv } from "../../utils/envAliases.js";
import { isProviderQualifiedModel } from "../../utils/model/modelProviders.js";
import MessagesClient, { type ClientOptions } from "./messagesSdk.js";
import { randomUUID } from "crypto";
import {
  checkAndRefreshOAuthTokenIfNeeded,
  getApiKey,
  getApiKeyFromApiKeyHelper,
  getMaximoAIOAuthTokens,
  isMaximoAISubscriber,
  refreshAndGetAwsCredentials,
  refreshGcpCredentialsIfNeeded,
} from "src/utils/auth.js";
import { getUserAgent } from "src/utils/http.js";
import { getSmallFastModel } from "src/utils/model/model.js";
import {
  getAPIProvider,
  isDefaultMessagesEndpoint,
} from "src/utils/model/providers.js";
import { getProxyFetchOptions } from "src/utils/proxy.js";
import {
  getIsNonInteractiveSession,
  getSessionId,
} from "../../bootstrap/state.js";
import { isDebugToStdErr, logForDebugging } from "../../utils/debug.js";
import {
  getAWSRegion,
  getVertexRegionForModel,
  isEnvTruthy,
} from "../../utils/envUtils.js";

const importRuntimeModule = new Function(
  "specifier",
  "return import(specifier)"
) as (specifier: string) => Promise<any>;

function createStderrLogger(): ClientOptions["logger"] {
  return {
    error: (msg, ...args) =>
      // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
      console.error("[Messages API ERROR]", msg, ...args),
    // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
    warn: (msg, ...args) => console.error("[Messages API WARN]", msg, ...args),
    // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
    info: (msg, ...args) => console.error("[Messages API INFO]", msg, ...args),
    debug: (msg, ...args) =>
      // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
      console.error("[Messages API DEBUG]", msg, ...args),
  };
}

export async function getMessagesClient({
  apiKey,
  maxRetries,
  model,
  fetchOverride,
  source,
}: {
  apiKey?: string;
  maxRetries: number;
  model?: string;
  fetchOverride?: ClientOptions["fetch"];
  source?: string;
}): Promise<MessagesClient> {
  const containerId = process.env.MAXIMO_SYNTAX_CONTAINER_ID;
  const remoteSessionId = process.env.MAXIMO_SYNTAX_REMOTE_SESSION_ID;
  const clientApp = getEnv("MAXIMO_SYNTAX_AGENT_SDK_CLIENT_APP");
  const customHeaders = getCustomHeaders();
  const defaultHeaders: { [key: string]: string } = {
    "x-app": "cli",
    "User-Agent": getUserAgent(),
    "X-Maximo-Code-Session-Id": getSessionId(),
    ...customHeaders,
    ...(containerId ? { "x-claude-remote-container-id": containerId } : {}),
    ...(remoteSessionId
      ? { "x-claude-remote-session-id": remoteSessionId }
      : {}),
    // SDK consumers can identify their app/library for backend analytics
    ...(clientApp ? { "x-client-app": clientApp } : {}),
  };

  // Log API client configuration for HFI debugging
  logForDebugging(
    `[API:request] Creating client, custom headers present: ${!!getEnv(
      "MAXIMO_SYNTAX_CUSTOM_HEADERS"
    )}, has Authorization header: ${!!customHeaders[
      "Authorization"
    ]}`
  );

  // Add additional protection header if enabled via env var
  const additionalProtectionEnabled = isEnvTruthy(
    process.env.MAXIMO_SYNTAX_ADDITIONAL_PROTECTION
  );
  if (additionalProtectionEnabled) {
    defaultHeaders["x-anthropic-additional-protection"] = "true";
  }

  logForDebugging("[API:auth] OAuth token check starting");
  await checkAndRefreshOAuthTokenIfNeeded();
  logForDebugging("[API:auth] OAuth token check complete");

  if (!isMaximoAISubscriber()) {
    await configureApiKeyHeaders(defaultHeaders, getIsNonInteractiveSession());
  }

  const resolvedFetch = buildFetch(fetchOverride, source);

  const ARGS = {
    defaultHeaders,
    maxRetries,
    timeout: parseInt(process.env.API_TIMEOUT_MS || String(600 * 1000), 10),
    dangerouslyAllowBrowser: true,
    fetchOptions: getProxyFetchOptions({
      forMessagesAPI: true,
    }) as ClientOptions["fetchOptions"],
    ...(resolvedFetch && {
      fetch: resolvedFetch,
    }),
  };
  // A5: a `provider:model` always goes through the OpenAI-compatible client,
  // whatever the main provider is.
  if (
    isEnvTruthy(process.env.MAXIMO_SYNTAX_USE_OPENAI) ||
    isProviderQualifiedModel(model)
  ) {
    const { createOpenAIShimClient } = await import("./openaiShim.js");
    return createOpenAIShimClient({
      defaultHeaders,
      maxRetries,
      timeout: parseInt(process.env.API_TIMEOUT_MS || String(600 * 1000), 10),
    }) as unknown as MessagesClient;
  }
  if (isEnvTruthy(process.env.MAXIMO_SYNTAX_USE_BEDROCK)) {
    const { AnthropicBedrock } = await import("@anthropic-ai/bedrock-sdk");
    // Use region override for small fast model if specified
    const smallFastRegion = getEnv("MAXIMO_SYNTAX_SMALL_FAST_MODEL_AWS_REGION");
    const awsRegion =
      model === getSmallFastModel() && smallFastRegion
        ? smallFastRegion
        : getAWSRegion();

    const bedrockArgs = {
      baseURL: cloudSettings().bedrockUrl,
      ...ARGS,
      awsRegion,
      ...(isEnvTruthy(process.env.MAXIMO_SYNTAX_SKIP_BEDROCK_AUTH) && {
        skipAuth: true,
      }),
      ...(isDebugToStdErr() && { logger: createStderrLogger() }),
    };

    // Add API key authentication if available
    if (process.env.AWS_BEARER_TOKEN_BEDROCK) {
      bedrockArgs.skipAuth = true;
      // Add the Bearer token for Bedrock API key authentication
      bedrockArgs.defaultHeaders = {
        ...bedrockArgs.defaultHeaders,
        Authorization: `Bearer ${process.env.AWS_BEARER_TOKEN_BEDROCK}`,
      };
    } else if (!isEnvTruthy(process.env.MAXIMO_SYNTAX_SKIP_BEDROCK_AUTH)) {
      // Refresh auth and get credentials with cache clearing
      const cachedCredentials = await refreshAndGetAwsCredentials();
      if (cachedCredentials) {
        return new AnthropicBedrock({
          ...bedrockArgs,
          awsAccessKey: cachedCredentials.accessKeyId,
          awsSecretKey: cachedCredentials.secretAccessKey,
          awsSessionToken: cachedCredentials.sessionToken,
        }) as unknown as MessagesClient;
      }
    }
    return new AnthropicBedrock(bedrockArgs) as unknown as MessagesClient;
  }
  if (isEnvTruthy(process.env.MAXIMO_SYNTAX_USE_FOUNDRY)) {
    const { AnthropicFoundry } = await importRuntimeModule(
      "@anthropic-ai/foundry-sdk"
    );
    // Determine Azure AD token provider based on configuration
    const { foundryUrl, foundryResource, foundryKey } = cloudSettings();
    let azureADTokenProvider: (() => Promise<string>) | undefined;
    if (!foundryKey) {
      if (isEnvTruthy(process.env.MAXIMO_SYNTAX_SKIP_FOUNDRY_AUTH)) {
        // Mock token provider for testing/proxy scenarios (similar to Vertex mock GoogleAuth)
        azureADTokenProvider = () => Promise.resolve("");
      } else {
        // Use real Azure AD authentication with DefaultAzureCredential
        const {
          DefaultAzureCredential: AzureCredential,
          getBearerTokenProvider,
        } = await importRuntimeModule("@azure/identity");
        azureADTokenProvider = getBearerTokenProvider(
          new AzureCredential(),
          "https://cognitiveservices.azure.com/.default"
        );
      }
    }

    const foundryArgs = {
      apiKey: foundryKey,
      baseURL: foundryUrl,
      resource: foundryResource,
      ...ARGS,
      ...(azureADTokenProvider && { azureADTokenProvider }),
      ...(isDebugToStdErr() && { logger: createStderrLogger() }),
    };
    return new AnthropicFoundry(foundryArgs) as unknown as MessagesClient;
  }
  if (isEnvTruthy(process.env.MAXIMO_SYNTAX_USE_VERTEX)) {
    // Refresh GCP credentials if gcpAuthRefresh is configured and credentials are expired
    // This is similar to how we handle AWS credential refresh for Bedrock
    if (!isEnvTruthy(process.env.MAXIMO_SYNTAX_SKIP_VERTEX_AUTH)) {
      await refreshGcpCredentialsIfNeeded();
    }

    const [{ AnthropicVertex }, { GoogleAuth }] = await Promise.all([
      importRuntimeModule("@anthropic-ai/vertex-sdk"),
      importRuntimeModule("google-auth-library"),
    ]);
    // TODO: Cache either GoogleAuth instance or AuthClient to improve performance
    // Currently we create a new GoogleAuth instance for every getMessages() call
    // This could cause repeated authentication flows and metadata server checks
    // However, caching needs careful handling of:
    // - Credential refresh/expiration
    // - Environment variable changes (GOOGLE_APPLICATION_CREDENTIALS, project vars)
    // - Cross-request auth state management
    // See: https://github.com/googleapis/google-auth-library-nodejs/issues/390 for caching challenges

    // Prevent metadata server timeout by providing projectId as fallback
    // google-auth-library checks project ID in this order:
    // 1. Environment variables (GCLOUD_PROJECT, GOOGLE_CLOUD_PROJECT, etc.)
    // 2. Credential files (service account JSON, ADC file)
    // 3. gcloud config
    // 4. GCE metadata server (causes 12s timeout outside GCP)
    //
    // We only set projectId if user hasn't configured other discovery methods
    // to avoid interfering with their existing auth setup

    // Check project environment variables in same order as google-auth-library
    // See: https://github.com/googleapis/google-auth-library-nodejs/blob/main/src/auth/googleauth.ts
    const hasProjectEnvVar =
      process.env["GCLOUD_PROJECT"] ||
      process.env["GOOGLE_CLOUD_PROJECT"] ||
      process.env["gcloud_project"] ||
      process.env["google_cloud_project"];

    // Check for credential file paths (service account or ADC)
    // Note: We're checking both standard and lowercase variants to be safe,
    // though we should verify what google-auth-library actually checks
    const hasKeyFile =
      process.env["GOOGLE_APPLICATION_CREDENTIALS"] ||
      process.env["google_application_credentials"];

    const { vertexProject } = cloudSettings();
    const googleAuth = isEnvTruthy(process.env.MAXIMO_SYNTAX_SKIP_VERTEX_AUTH)
      ? ({
          // Mock GoogleAuth for testing/proxy scenarios
          getClient: () => ({
            getRequestHeaders: () => ({}),
          }),
        } as {
          getClient: () => {
            getRequestHeaders: () => Record<string, string>;
          };
        })
      : new GoogleAuth({
          scopes: ["https://www.googleapis.com/auth/cloud-platform"],
          // Only use the configured Vertex project as last resort fallback
          // This prevents the 12-second metadata server timeout when:
          // - No project env vars are set AND
          // - No credential keyfile is specified AND
          // - ADC file exists but lacks project_id field
          //
          // Risk: If auth project != API target project, this could cause billing/audit issues
          // Mitigation: Users can set GOOGLE_CLOUD_PROJECT to override
          ...(hasProjectEnvVar || hasKeyFile
            ? {}
            : {
                projectId: vertexProject,
              }),
        });

    const vertexArgs = {
      projectId: vertexProject,
      ...ARGS,
      region: getVertexRegionForModel(model),
      googleAuth,
      ...(isDebugToStdErr() && { logger: createStderrLogger() }),
    };
    return new AnthropicVertex(vertexArgs) as unknown as MessagesClient;
  }

  // Determine authentication method based on available tokens
  const clientConfig: ConstructorParameters<typeof MessagesClient>[0] = {
    apiKey: isMaximoAISubscriber() ? null : apiKey || getApiKey(),
    authToken: isMaximoAISubscriber()
      ? getMaximoAIOAuthTokens()?.accessToken
      : undefined,
    ...ARGS,
    ...(isDebugToStdErr() && { logger: createStderrLogger() }),
  };

  return new MessagesClient(clientConfig);
}

async function configureApiKeyHeaders(
  headers: Record<string, string>,
  isNonInteractiveSession: boolean
): Promise<void> {
  const token =
    process.env.ANTHROPIC_AUTH_TOKEN ||
    (await getApiKeyFromApiKeyHelper(isNonInteractiveSession));
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
}

function getCustomHeaders(): Record<string, string> {
  const customHeaders: Record<string, string> = {};
  const customHeadersEnv = getEnv("MAXIMO_SYNTAX_CUSTOM_HEADERS");

  if (!customHeadersEnv) return customHeaders;

  // Split by newlines to support multiple headers
  const headerStrings = customHeadersEnv.split(/\n|\r\n/);

  for (const headerString of headerStrings) {
    if (!headerString.trim()) continue;

    // Parse header in format "Name: Value" (curl style). Split on first `:`
    // then trim — avoids regex backtracking on malformed long header lines.
    const colonIdx = headerString.indexOf(":");
    if (colonIdx === -1) continue;
    const name = headerString.slice(0, colonIdx).trim();
    const value = headerString.slice(colonIdx + 1).trim();
    if (name) {
      customHeaders[name] = value;
    }
  }

  return customHeaders;
}

export const CLIENT_REQUEST_ID_HEADER = "x-client-request-id";

function buildFetch(
  fetchOverride: ClientOptions["fetch"],
  source: string | undefined
): ClientOptions["fetch"] {
  // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
  const inner = fetchOverride ?? globalThis.fetch;
  // Only send to the first-party API — Bedrock/Vertex/Foundry don't log it
  // and unknown headers risk rejection by strict proxies (inc-4029 class).
  const injectClientRequestId =
    getAPIProvider() === "firstParty" && isDefaultMessagesEndpoint();
  return (input, init) => {
    // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
    const headers = new Headers(init?.headers);
    // Generate a client-side request ID so timeouts (which return no server
    // request ID) can still be correlated with server logs by the API team.
    // Callers that want to track the ID themselves can pre-set the header.
    if (injectClientRequestId && !headers.has(CLIENT_REQUEST_ID_HEADER)) {
      headers.set(CLIENT_REQUEST_ID_HEADER, randomUUID());
    }
    try {
      // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
      const url = input instanceof Request ? input.url : String(input);
      const id = headers.get(CLIENT_REQUEST_ID_HEADER);
      logForDebugging(
        `[API REQUEST] ${new URL(url).pathname}${
          id ? ` ${CLIENT_REQUEST_ID_HEADER}=${id}` : ""
        } source=${source ?? "unknown"}`
      );
    } catch {
      // never let logging crash the fetch
    }
    return inner(input, { ...init, headers });
  };
}
