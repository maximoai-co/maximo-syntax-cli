import { warnLegacyEnvOnce } from "../utils/envAliases.js";
import {
  resolveCodexApiCredentials,
  resolveProviderRequest,
} from "../services/api/providerConfig.js";

// Bugfix for corepack auto-pinning, which adds yarnpkg to peoples' package.jsons
// eslint-disable-next-line custom-rules/no-top-level-side-effects
process.env.COREPACK_ENABLE_AUTO_PIN = "0";

// Set max heap size for child processes in CCR environments (containers have 16GB)
// eslint-disable-next-line custom-rules/no-top-level-side-effects, custom-rules/no-process-env-top-level, custom-rules/safe-env-boolean-check
if (process.env.MAXIMO_SYNTAX_REMOTE === "true") {
  // eslint-disable-next-line custom-rules/no-top-level-side-effects, custom-rules/no-process-env-top-level
  const existing = process.env.NODE_OPTIONS || "";
  // eslint-disable-next-line custom-rules/no-top-level-side-effects, custom-rules/no-process-env-top-level
  process.env.NODE_OPTIONS = existing
    ? `${existing} --max-old-space-size=8192`
    : "--max-old-space-size=8192";
}

// Harness-science L0 ablation baseline. Inlined here (not init.ts) because
// BashTool/AgentTool/PowerShellTool capture DISABLE_BACKGROUND_TASKS into
// module-level consts at import time — init() runs too late. feature() gate
// DCEs this entire block from external builds.
// eslint-disable-next-line custom-rules/no-top-level-side-effects, custom-rules/no-process-env-top-level

function isEnvTruthy(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return (
    normalized !== "" &&
    normalized !== "0" &&
    normalized !== "false" &&
    normalized !== "no"
  );
}

function isLocalProviderUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const parsed = new URL(baseUrl);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function validateProviderEnvOrExit(): void {
  if (!isEnvTruthy(process.env.MAXIMO_SYNTAX_USE_OPENAI)) {
    return;
  }

  const request = resolveProviderRequest({
    model: process.env.OPENAI_MODEL,
    baseUrl: process.env.OPENAI_BASE_URL,
  });

  if (process.env.OPENAI_API_KEY === "SUA_CHAVE") {
    console.error(
      "Invalid OPENAI_API_KEY: placeholder value SUA_CHAVE detected. Set a real key or unset for local providers."
    );
    process.exit(1);
  }

  if (request.transport === "codex_responses") {
    const credentials = resolveCodexApiCredentials();
    if (!credentials.apiKey) {
      const authHint = credentials.authPath
        ? ` or put auth.json at ${credentials.authPath}`
        : "";
      console.error(
        `Codex auth is required for ${request.requestedModel}. Set CODEX_API_KEY${authHint}.`
      );
      process.exit(1);
    }
    if (!credentials.accountId) {
      console.error(
        "Codex auth is missing chatgpt_account_id. Re-login with Codex or set CHATGPT_ACCOUNT_ID/CODEX_ACCOUNT_ID."
      );
      process.exit(1);
    }
    return;
  }

  if (!process.env.OPENAI_API_KEY && !isLocalProviderUrl(request.baseUrl)) {
    console.error(
      "OPENAI_API_KEY is required when MAXIMO_SYNTAX_USE_OPENAI=1 and OPENAI_BASE_URL is not local."
    );
    process.exit(1);
  }
}

/**
 * Bootstrap entrypoint - checks for special flags before loading the full CLI.
 * All imports are dynamic to minimize module evaluation for fast paths.
 * Fast-path for --version has zero imports beyond this file.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  // Fast-path for --version/-v: zero module loading needed
  if (
    args.length === 1 &&
    (args[0] === "--version" || args[0] === "-v" || args[0] === "-V")
  ) {
    // MACRO.VERSION is inlined at build time
    // biome-ignore lint/suspicious/noConsole:: intentional console output
    console.log(`${MACRO.DISPLAY_VERSION ?? MACRO.VERSION} (Maximo Syntax)`);
    return;
  }

  // X6: one stderr line when older variable names (CLAUDE_*, OPENCLAUDE_*,
  // ANTHROPIC_MODEL...) are set. They keep working.
  warnLegacyEnvOnce();

  validateProviderEnvOrExit();

  // For all other paths, load the startup profiler
  const { profileCheckpoint } = await import("../utils/startupProfiler.js");
  profileCheckpoint("cli_entry");

  // Fast-path for --dump-system-prompt: output the rendered system prompt and exit.
  // Used by prompt sensitivity evals to extract the system prompt at a specific commit.
  // Ant-only: eliminated from external builds via feature flag.
  if (process.argv[2] === "--maximo-in-chrome-mcp" || process.argv[2] === "--claude-in-chrome-mcp") {
    profileCheckpoint("cli_claude_in_chrome_mcp_path");
    const { runMaximoInChromeMcpServer } = await import(
      "../utils/browserBridge/mcpServer.js"
    );
    await runMaximoInChromeMcpServer();
    return;
  } else if (process.argv[2] === "--chrome-native-host") {
    profileCheckpoint("cli_chrome_native_host_path");
    const { runChromeNativeHost } = await import(
      "../utils/browserBridge/chromeNativeHost.js"
    );
    await runChromeNativeHost();
    return;
  }

  // Fast-path for `--daemon-worker=<kind>` (internal — supervisor spawns this).
  // Must come before the daemon subcommand check: spawned per-worker, so
  // perf-sensitive. No enableConfigs(), no analytics sinks at this layer —
  // workers are lean. If a worker kind needs configs/auth (assistant will),
  // it calls them inside its run() fn.

  // Fast-path for `maximo remote-control` (also accepts legacy `maximo remote` / `maximo sync` / `maximo bridge`):
  // serve local machine as bridge environment.
  // feature() must stay inline for build-time dead code elimination;
  // isBridgeEnabled() checks the runtime GrowthBook gate.

  // Fast-path for `maximo daemon [subcommand]`: long-running supervisor.

  // Fast-path for `maximo ps|logs|attach|kill` and `--bg`/`--background`.
  // Session management against the ~/.maximo/sessions/ registry. Flag
  // literals are inlined so bg.js only loads when actually dispatching.

  // Fast-path for template job commands.

  // Fast-path for `maximo environment-runner`: headless BYOC runner.
  // feature() must stay inline for build-time dead code elimination.

  // Fast-path for `maximo self-hosted-runner`: headless self-hosted-runner
  // targeting the SelfHostedRunnerWorkerService API (register + poll; poll IS
  // heartbeat). feature() must stay inline for build-time dead code elimination.

  // Fast-path for --worktree --tmux: exec into tmux before loading full CLI
  const hasTmuxFlag =
    args.includes("--tmux") || args.includes("--tmux=classic");
  if (
    hasTmuxFlag &&
    (args.includes("-w") ||
      args.includes("--worktree") ||
      args.some((a) => a.startsWith("--worktree=")))
  ) {
    profileCheckpoint("cli_tmux_worktree_fast_path");
    const { enableConfigs } = await import("../utils/config.js");
    enableConfigs();
    const { isWorktreeModeEnabled } = await import(
      "../utils/worktreeModeEnabled.js"
    );
    if (isWorktreeModeEnabled()) {
      const { execIntoTmuxWorktree } = await import("../utils/worktree.js");
      const result = await execIntoTmuxWorktree(args);
      if (result.handled) {
        return;
      }
      // If not handled (e.g., error), fall through to normal CLI
      if (result.error) {
        const { exitWithError } = await import("../utils/process.js");
        exitWithError(result.error);
      }
    }
  }

  // Redirect common update flag mistakes to the update subcommand
  if (
    args.length === 1 &&
    (args[0] === "--update" || args[0] === "--upgrade")
  ) {
    process.argv = [process.argv[0]!, process.argv[1]!, "update"];
  }

  // --bare: set SIMPLE early so gates fire during module eval / commander
  // option building (not just inside the action handler).
  if (args.includes("--bare")) {
    process.env.MAXIMO_SYNTAX_SIMPLE = "1";
  }

  // Fast-path for `--auto-update`: headless background updater entrypoint
  // invoked by the OS scheduler (launchd / cron / Task Scheduler). Checks for
  // an update, installs it if available, sends an OS notification, and exits.
  // Deliberately lightweight: enables configs (for the disable gate + install
  // method) but does NOT boot the full CLI.
  if (args[0] === "--auto-update") {
    profileCheckpoint("cli_auto_update_path");
    const { enableConfigs } = await import("../utils/config.js");
    enableConfigs();
    const { runAutoUpdateCheck } = await import("../cli/autoUpdate.js");
    await runAutoUpdateCheck();
    // process.exit (not return) so lingering handles (sinks, keychain
    // prefetches) don't keep the scheduler-spawned process alive.
    // eslint-disable-next-line custom-rules/no-process-exit
    process.exit(0);
  }

  // No special flags detected, load and run the full CLI
  const { shouldCaptureEarlyInput } = await import("../utils/earlyInputGate.js");
  if (shouldCaptureEarlyInput(args)) {
    const { startCapturingEarlyInput } = await import("../utils/earlyInput.js");
    startCapturingEarlyInput();
  }
  profileCheckpoint("cli_before_main_import");
  const { main: cliMain } = await import("../main.js");
  profileCheckpoint("cli_after_main_import");
  await cliMain();
  profileCheckpoint("cli_after_main_complete");
}

// eslint-disable-next-line custom-rules/no-top-level-side-effects
void main();
