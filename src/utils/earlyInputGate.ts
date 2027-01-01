/**
 * Decides whether to capture keystrokes typed while the CLI is still starting
 * (see earlyInput.ts). Kept free of imports so cli.tsx can call it before
 * anything heavy loads.
 *
 * Capture is on by default for a plain interactive start: `maximo`, or
 * `maximo` followed by flags such as `--model x` or `--continue`. It stays
 * off for print mode, help and version, and when the first argument is a
 * word (a subcommand like `maximo mcp list`, or a prompt), because a
 * subcommand that never reads stdin would otherwise leave it in raw mode.
 *
 * Windows keeps the old opt-in behaviour until it has been tried there.
 *
 *   MAXIMO_SYNTAX_EARLY_INPUT=0|1   force off / on
 *   OPENCLAUDE_ENABLE_EARLY_INPUT  older name, same meaning
 */
const NON_UI_FLAGS = new Set([
  "-p",
  "--print",
  "-h",
  "--help",
  "-v",
  "-V",
  "--version",
  "--init-only",
]);

function parseSwitch(value: string | undefined): boolean | undefined {
  if (value === undefined || value === "") return undefined;
  const v = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return undefined;
}

export function shouldCaptureEarlyInput(
  args: readonly string[],
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): boolean {
  const forced =
    parseSwitch(env.MAXIMO_SYNTAX_EARLY_INPUT) ??
    parseSwitch(env.OPENCLAUDE_ENABLE_EARLY_INPUT);
  if (forced === false) return false;
  // Even when forced on, never in print mode or for help/version:
  // raw mode would make Ctrl+C stop working there.
  if (args.some((a) => NON_UI_FLAGS.has(a) || a.startsWith("--print="))) {
    return false;
  }
  if (forced === true) return true;
  if (platform === "win32") return false;
  // A leading word is a subcommand or a prompt; subcommands don't consume
  // the captured input.
  return args.length === 0 || args[0]!.startsWith("-");
}
