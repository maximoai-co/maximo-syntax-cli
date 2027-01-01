import type { LocalCommandResult } from "../../types/command.js";

export async function call(): Promise<LocalCommandResult> {
  return { type: "text", value: "Maximo Syntax has no dedicated Slack installer. Use /mcp to manage your connected services." };
}
