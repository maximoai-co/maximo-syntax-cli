// Critical system constants extracted to break circular dependencies

import { getFeatureValue_CACHED_MAY_BE_STALE } from "../services/analytics/featureFlags.js";
import { isEnvDefinedFalsy } from "../utils/envUtils.js";
import { getAPIProvider } from "../utils/model/providers.js";
import { getWorkload } from "../utils/workloadContext.js";

const DEFAULT_PREFIX = "You are Maximo Syntax, the coding assistant from Maximo AI Ltd.";
const AGENT_SDK_MAXIMO_SYNTAX_PRESET_PREFIX = "You are Maximo Syntax, running in the Maximo Agent SDK.";
const AGENT_SDK_PREFIX = "You are a Maximo Syntax agent built with the Maximo Agent SDK.";

const CLI_SYSPROMPT_PREFIX_VALUES = [
  DEFAULT_PREFIX,
  AGENT_SDK_MAXIMO_SYNTAX_PRESET_PREFIX,
  AGENT_SDK_PREFIX,
] as const;

export type CLISyspromptPrefix = (typeof CLI_SYSPROMPT_PREFIX_VALUES)[number];

/**
 * All possible CLI sysprompt prefix values, used by splitSysPromptPrefix
 * to identify prefix blocks by content rather than position.
 */
export const CLI_SYSPROMPT_PREFIXES: ReadonlySet<string> = new Set(
  CLI_SYSPROMPT_PREFIX_VALUES
);

export function getCLISyspromptPrefix(options?: {
  isNonInteractive: boolean;
  hasAppendSystemPrompt: boolean;
}): CLISyspromptPrefix {
  const apiProvider = getAPIProvider();
  if (apiProvider === "vertex") {
    return DEFAULT_PREFIX;
  }

  if (options?.isNonInteractive) {
    if (options.hasAppendSystemPrompt) {
      return AGENT_SDK_MAXIMO_SYNTAX_PRESET_PREFIX;
    }
    return AGENT_SDK_PREFIX;
  }
  return DEFAULT_PREFIX;
}

function isAttributionHeaderEnabled(): boolean {
  return !isEnvDefinedFalsy(process.env.MAXIMO_SYNTAX_ATTRIBUTION_HEADER) &&
    getFeatureValue_CACHED_MAY_BE_STALE("maximo_attribution_header", true);
}

/** Preserve the wire fields used for request accounting and workload routing. */
export function getAttributionHeader(fingerprint: string): string {
  if (!isAttributionHeaderEnabled()) return "";

  // Keep the prompt prefix stable for providers that cache across sessions.
  const version = getAPIProvider() === "firstParty"
    ? `${MACRO.DISPLAY_VERSION}.${fingerprint}`
    : MACRO.DISPLAY_VERSION;
  const entrypoint = process.env.MAXIMO_SYNTAX_ENTRYPOINT ?? "unknown";
  const workload = getWorkload();
  const workloadPair = workload ? ` cc_workload=${workload};` : "";
  return `x-maximo-ai-billing-header: cc_version=${version}; cc_entrypoint=${entrypoint};${workloadPair}`;
}
