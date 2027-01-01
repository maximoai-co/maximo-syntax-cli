/**
 * X1: this list came from Anthropic's MCP registry and was only used to decide
 * whether an MCP server's URL could go into analytics. Maximo Syntax doesn't
 * fetch it, so no URL counts as official and none is logged.
 */
export function isOfficialMcpUrl(_normalizedUrl: string): boolean {
  return false
}
