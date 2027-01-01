import type { Command } from "../../commands.js";

const installSlackApp = {
  type: "local",
  name: "install-slack-app",
  description: "Check Slack integration options",
  isHidden: true,
  availability: ["maximo-ai"],
  supportsNonInteractive: false,
  load: () => import("./install-slack-app.js"),
} satisfies Command;

export default installSlackApp;
