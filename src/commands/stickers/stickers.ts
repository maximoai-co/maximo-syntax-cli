import type { LocalCommandResult } from "../../types/command.js";

export async function call(): Promise<LocalCommandResult> {
  return { type: "text", value: "Maximo Syntax stickers are currently unavailable." };
}
