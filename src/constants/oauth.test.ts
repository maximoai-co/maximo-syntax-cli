import { expect, test } from "bun:test";
import { getOauthConfig, MCP_CLIENT_METADATA_URL } from "./oauth.js";

test("login and refresh use one trusted set of Syntax endpoints", () => {
  const saved = process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL;
  const origin = "https://api.maximoai.co";
  const root = origin + "/syntax/auth/oauth";
  try {
    for (const base of ["", origin, origin + "/"]) {
      process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL = base;
      expect(getOauthConfig()).toMatchObject({
        AUTHORIZE_URL: root + "/authorize",
        TOKEN_URL: root + "/token",
        PROFILE_URL: root + "/profile",
        API_KEY_URL: root + "/cli/create_api_key",
        ROLES_URL: root + "/cli/roles",
        OAUTH_FILE_SUFFIX: base ? "-custom-oauth" : "",
      });
    }
    expect(MCP_CLIENT_METADATA_URL).toBe(root + "/cli/metadata.json");
    process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL = origin + ".example.org";
    expect(getOauthConfig).toThrow("not an approved endpoint");
  } finally {
    if (saved === undefined) delete process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL;
    else process.env.MAXIMO_SYNTAX_CUSTOM_OAUTH_URL = saved;
  }
});
