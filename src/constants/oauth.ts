// Shared by sign-in, token refresh, account lookups and MCP registration.
const API_ORIGIN = "https://api.maximoai.co";
const WEB_ORIGIN = "https://maximoai.co";
const OAUTH_ROOT = `${API_ORIGIN}/syntax/auth/oauth`;

export const MAXIMO_AI_INFERENCE_SCOPE = "user:inference";
export const MAXIMO_AI_PROFILE_SCOPE = "user:profile";
export const OAUTH_BETA_HEADER = "oauth-2025-04-20";

export const CONSOLE_OAUTH_SCOPES = [
  "org:create_api_key",
  MAXIMO_AI_PROFILE_SCOPE,
] as const;

export const MAXIMO_AI_OAUTH_SCOPES = [
  MAXIMO_AI_PROFILE_SCOPE,
  MAXIMO_AI_INFERENCE_SCOPE,
  "user:sessions:maximo_syntax",
  "user:mcp_servers",
  "user:file_upload",
] as const;

export const ALL_OAUTH_SCOPES = Array.from(
  new Set([...CONSOLE_OAUTH_SCOPES, ...MAXIMO_AI_OAUTH_SCOPES])
);

export const MCP_CLIENT_METADATA_URL = `${OAUTH_ROOT}/cli/metadata.json`;

export function fileSuffixForOauthConfig(): string {
  return process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL ? "-custom-oauth" : "";
}

export function getOauthConfig() {
  const custom = process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL;
  // Never send credentials to an arbitrary host. A trailing slash is harmless.
  if (custom && custom.replace(/\/$/, "") !== API_ORIGIN) {
    throw new Error("MAXIMO_SYNTAX_CUSTOM_OAUTH_URL is not an approved endpoint.");
  }
  return {
    BASE_API_URL: API_ORIGIN,
    MAXIMO_AI_ORIGIN: WEB_ORIGIN,
    AUTHORIZE_URL: `${OAUTH_ROOT}/authorize`,
    TOKEN_URL: `${OAUTH_ROOT}/token`,
    API_KEY_URL: `${OAUTH_ROOT}/cli/create_api_key`,
    ROLES_URL: `${OAUTH_ROOT}/cli/roles`,
    PROFILE_URL: `${OAUTH_ROOT}/profile`,
    SUCCESS_URL: `${WEB_ORIGIN}/syntax/oauth/success`,
    MANUAL_REDIRECT_URL: `${OAUTH_ROOT}/code/callback`,
    CLIENT_ID: process.env.MAXIMO_SYNTAX_OAUTH_CLIENT_ID || "maximo-cli-client",
    OAUTH_FILE_SUFFIX: fileSuffixForOauthConfig(),
    MCP_PROXY_URL: "https://mcp-proxy.maximoai.co",
    MCP_PROXY_PATH: "/v1/mcp/{server_id}",
  };
}
