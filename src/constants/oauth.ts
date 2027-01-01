
// X6: Claude Code's staging and local-dev OAuth settings (Anthropic's own
// servers and dev ports) are gone; Maximo Syntax signs in against
// api.maximoai.co, or an approved MAXIMO_SYNTAX_CUSTOM_OAUTH_URL.
export function fileSuffixForOauthConfig(): string {
  if (process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL) {
    return "-custom-oauth";
  }
  // No suffix for production config
  return "";
}

export const CLAUDE_AI_INFERENCE_SCOPE = "user:inference" as const;
export const CLAUDE_AI_PROFILE_SCOPE = "user:profile" as const;
const CONSOLE_SCOPE = "org:create_api_key" as const;
export const OAUTH_BETA_HEADER = "oauth-2025-04-20" as const;

// Console OAuth scopes - for API key creation via Console
export const CONSOLE_OAUTH_SCOPES = [
  CONSOLE_SCOPE,
  CLAUDE_AI_PROFILE_SCOPE,
] as const;

// Maximo.ai OAuth scopes - for Maximo.ai subscribers (Pro/Max/Team/Enterprise)
export const CLAUDE_AI_OAUTH_SCOPES = [
  CLAUDE_AI_PROFILE_SCOPE,
  CLAUDE_AI_INFERENCE_SCOPE,
  "user:sessions:maximo_syntax",
  "user:mcp_servers",
  "user:file_upload",
] as const;

// All OAuth scopes - union of all scopes used in Maximo CLI
// When logging in, request all scopes in order to handle both Console -> Maximo.ai redirect
// Ensure that `OAuthConsentPage` in apps repo is kept in sync with this list.
export const ALL_OAUTH_SCOPES = Array.from(
  new Set([...CONSOLE_OAUTH_SCOPES, ...CLAUDE_AI_OAUTH_SCOPES])
);

type OauthConfig = {
  BASE_API_URL: string;
  CONSOLE_AUTHORIZE_URL: string;
  CLAUDE_AI_AUTHORIZE_URL: string;
  /**
   * The maximo.ai web origin. Separate from CLAUDE_AI_AUTHORIZE_URL because
   * that now routes through maximo.com/cai/* for attribution — deriving
   * .origin from it would give maximo.com, breaking links to /code,
   * /settings/connectors, and other maximo.ai web pages.
   */
  CLAUDE_AI_ORIGIN: string;
  TOKEN_URL: string;
  API_KEY_URL: string;
  ROLES_URL: string;
  CONSOLE_SUCCESS_URL: string;
  CLAUDEAI_SUCCESS_URL: string;
  MANUAL_REDIRECT_URL: string;
  CLIENT_ID: string;
  OAUTH_FILE_SUFFIX: string;
  MCP_PROXY_URL: string;
  MCP_PROXY_PATH: string;
};

// Production OAuth configuration - Used in normal operation.
// Maximo Syntax is a fork of Claude Code and authenticates against the
// Maximo backend (api.maximoai.co) rather than Anthropic's services.
const PROD_OAUTH_CONFIG = {
  BASE_API_URL: "https://api.maximoai.co",
  CONSOLE_AUTHORIZE_URL: "https://api.maximoai.co/syntax/auth/oauth/authorize",
  // Maximo OAuth authorize endpoint (no maximo.com/cai/* attribution bounce).
  CLAUDE_AI_AUTHORIZE_URL: "https://api.maximoai.co/syntax/auth/oauth/authorize",
  CLAUDE_AI_ORIGIN: "https://maximoai.co",
  TOKEN_URL: "https://api.maximoai.co/syntax/auth/oauth/token",
  API_KEY_URL: "https://api.maximoai.co/syntax/auth/oauth/claude_cli/create_api_key",
  ROLES_URL: "https://api.maximoai.co/syntax/auth/oauth/claude_cli/roles",
  CONSOLE_SUCCESS_URL:
    "https://maximoai.co/syntax/oauth/success",
  CLAUDEAI_SUCCESS_URL:
    "https://maximoai.co/syntax/oauth/success",
  MANUAL_REDIRECT_URL: "https://api.maximoai.co/syntax/auth/oauth/code/callback",
  CLIENT_ID: "maximo-cli-client",
  // No suffix for production config
  OAUTH_FILE_SUFFIX: "",
  MCP_PROXY_URL: "https://mcp-proxy.maximoai.co",
  MCP_PROXY_PATH: "/v1/mcp/{server_id}",
} as const;

/**
 * Client ID Metadata Document URL for MCP OAuth (CIMD / SEP-991).
 * When an MCP auth server advertises client_id_metadata_document_supported: true,
 * Maximo Syntax uses this URL as its client_id instead of Dynamic Client Registration.
 * The URL must point to a JSON document that Maximo AI hosts. This address
 * came over from the fork and may not be served yet (see the X1 notes).
 * See: https://datatracker.ietf.org/doc/html/draft-ietf-oauth-client-id-metadata-document-00
 */
export const MCP_CLIENT_METADATA_URL =
  "https://maximo.ai/oauth/claude-code-client-metadata";

// Allowed base URLs for MAXIMO_SYNTAX_CUSTOM_OAUTH_URL override.
// Only Maximo's own API host is permitted, so OAuth tokens are never sent
// to arbitrary endpoints.
const ALLOWED_OAUTH_BASE_URLS = [
  "https://api.maximoai.co",
];

export function getOauthConfig(): OauthConfig {
  let config: OauthConfig = PROD_OAUTH_CONFIG;

  // Allow overriding all OAuth URLs to point to an approved FedStart deployment.
  // Only allowlisted base URLs are accepted to prevent credential leakage.
  const oauthBaseUrl = process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL;
  if (oauthBaseUrl) {
    const base = oauthBaseUrl.replace(/\/$/, "");
    if (!ALLOWED_OAUTH_BASE_URLS.includes(base)) {
      throw new Error(
        "MAXIMO_SYNTAX_CUSTOM_OAUTH_URL is not an approved endpoint."
      );
    }
    config = {
      ...config,
      BASE_API_URL: base,
      CONSOLE_AUTHORIZE_URL: `${base}/oauth/authorize`,
      CLAUDE_AI_AUTHORIZE_URL: `${base}/oauth/authorize`,
      CLAUDE_AI_ORIGIN: base,
      TOKEN_URL: `${base}/v1/oauth/token`,
      API_KEY_URL: `${base}/api/oauth/claude_cli/create_api_key`,
      ROLES_URL: `${base}/api/oauth/claude_cli/roles`,
      CONSOLE_SUCCESS_URL: `${base}/oauth/code/success?app=claude-code`,
      CLAUDEAI_SUCCESS_URL: `${base}/oauth/code/success?app=claude-code`,
      MANUAL_REDIRECT_URL: `${base}/oauth/code/callback`,
      OAUTH_FILE_SUFFIX: "-custom-oauth",
    };
  }

  // Allow CLIENT_ID override via environment variable (e.g., for Xcode integration)
  const clientIdOverride = process.env.MAXIMO_SYNTAX_OAUTH_CLIENT_ID;
  if (clientIdOverride) {
    config = {
      ...config,
      CLIENT_ID: clientIdOverride,
    };
  }

  return config;
}
