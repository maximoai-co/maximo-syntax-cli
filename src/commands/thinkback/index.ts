import type { Command } from "../../commands.js";
import { checkStatsigFeatureGate_CACHED_MAY_BE_STALE } from "../../services/analytics/featureFlags.js";

const thinkback = {
  type: "local-jsx",
  name: "think-back",
  description: "Your 2025 Maximo Syntax Year in Review",
  isEnabled: () =>
    checkStatsigFeatureGate_CACHED_MAY_BE_STALE("maximo_thinkback"),
  load: () => import("./thinkback.js"),
} satisfies Command;

export default thinkback;
