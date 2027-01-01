import type { Command } from "../../commands.js";

const mobile = {
  type: "local-jsx",
  name: "mobile",
  aliases: ["ios", "android"],
  description: "Open Maximo AI on your phone with a QR code",
  load: () => import("./mobile.js"),
} satisfies Command;

export default mobile;
