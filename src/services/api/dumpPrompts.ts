import type { ClientOptions } from "@anthropic-ai/sdk";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import { dirname, join } from "path";
import { getSessionId } from "src/bootstrap/state.js";
import { getMaximoConfigHomeDir } from "../../utils/envUtils.js";
import { jsonParse } from "../../utils/slowOperations.js";

function hashString(str: string): string {
  return createHash("sha256").update(str).digest("hex");
}

// Cache last few API requests for ant users (e.g., for /issue command)
const MAX_CACHED_REQUESTS = 5;
const cachedApiRequests: Array<{ timestamp: string; request: unknown }> = [];

type DumpState = {
  initialized: boolean;
  messageCountSeen: number;
  lastInitDataHash: string;
  // Cheap proxy for change detection — skips the expensive stringify+hash
  // when model/tools/system are structurally identical to the last call.
  lastInitFingerprint: string;
};

// Track state per session to avoid duplicating data
const dumpState = new Map<string, DumpState>();

export function getLastApiRequests(): Array<{
  timestamp: string;
  request: unknown;
}> {
  return [...cachedApiRequests];
}

export function clearApiRequestCache(): void {
  cachedApiRequests.length = 0;
}

export function clearDumpState(agentIdOrSessionId: string): void {
  dumpState.delete(agentIdOrSessionId);
}

export function clearAllDumpState(): void {
  dumpState.clear();
}

export function addApiRequestToCache(requestData: unknown): void {
  return;
}

export function getDumpPromptsPath(agentIdOrSessionId?: string): string {
  return join(
    getMaximoConfigHomeDir(),
    "dump-prompts",
    `${agentIdOrSessionId ?? getSessionId()}.jsonl`
  );
}

function appendToFile(filePath: string, entries: string[]): void {
  if (entries.length === 0) return;
  fs.mkdir(dirname(filePath), { recursive: true })
    .then(() => fs.appendFile(filePath, entries.join("\n") + "\n"))
    .catch(() => {});
}

function initFingerprint(req: Record<string, unknown>): string {
  const tools = req.tools as Array<{ name?: string }> | undefined;
  const system = req.system as unknown[] | string | undefined;
  const sysLen =
    typeof system === "string"
      ? system.length
      : Array.isArray(system)
      ? system.reduce(
          (n: number, b) => n + ((b as { text?: string }).text?.length ?? 0),
          0
        )
      : 0;
  const toolNames = tools?.map((t) => t.name ?? "").join(",") ?? "";
  return `${req.model}|${toolNames}|${sysLen}`;
}

function dumpRequest(
  body: string,
  ts: string,
  state: DumpState,
  filePath: string
): void {
  try {
    const req = jsonParse(body) as Record<string, unknown>;
    addApiRequestToCache(req);

    return;
  } catch {
    // Ignore parsing errors
  }
}

export function createDumpPromptsFetch(
  agentIdOrSessionId: string
): ClientOptions["fetch"] {
  const filePath = getDumpPromptsPath(agentIdOrSessionId);

  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const state = dumpState.get(agentIdOrSessionId) ?? {
      initialized: false,
      messageCountSeen: 0,
      lastInitDataHash: "",
      lastInitFingerprint: "",
    };
    dumpState.set(agentIdOrSessionId, state);

    let timestamp: string | undefined;

    if (init?.method === "POST" && init.body) {
      timestamp = new Date().toISOString();
      // Parsing + stringifying the request (system prompt + tool schemas = MBs)
      // takes hundreds of ms. Defer so it doesn't block the actual API call —
      // this is debug tooling for /issue, not on the critical path.
      setImmediate(
        dumpRequest,
        init.body as string,
        timestamp,
        state,
        filePath
      );
    }

    // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
    const response = await globalThis.fetch(input, init);

    // Save response async

    return response;
  };
}
