/**
 * Prefer Syntax settings without changing the environment inherited by SDKs
 * or other processes. Existing provider variables remain valid inputs.
 */
export function cloudSettings(env: NodeJS.ProcessEnv = process.env) {
  // Foundry accepts either a URL or a resource. Passing undefined causes its
  // SDK to re-read that setting from the environment, so explicitly clear the
  // opposite legacy option when a Syntax endpoint was selected.
  const url = env.MAXIMO_SYNTAX_FOUNDRY_BASE_URL;
  const resource = env.MAXIMO_SYNTAX_FOUNDRY_RESOURCE;
  return {
    bedrockUrl: env.MAXIMO_SYNTAX_BEDROCK_BASE_URL ?? env.ANTHROPIC_BEDROCK_BASE_URL,
    foundryUrl: url ?? (resource ? "" : env.ANTHROPIC_FOUNDRY_BASE_URL),
    foundryResource: resource ?? (url ? "" : env.ANTHROPIC_FOUNDRY_RESOURCE),
    foundryKey: env.MAXIMO_SYNTAX_FOUNDRY_API_KEY ?? env.ANTHROPIC_FOUNDRY_API_KEY,
    vertexProject: env.MAXIMO_SYNTAX_VERTEX_PROJECT_ID ?? env.ANTHROPIC_VERTEX_PROJECT_ID,
  };
}
