import { feature } from "bun:bundle";
import { prependBullets } from "../../constants/prompts.js";
import { getAttributionTexts } from "../../utils/attribution.js";
import { hasEmbeddedSearchTools } from "../../utils/embeddedTools.js";
import { isEnvTruthy } from "../../utils/envUtils.js";
import { isLeanPromptEnabled } from "../../utils/leanPrompt.js";
import { shouldIncludeGitInstructions } from "../../utils/gitSettings.js";
import { getMaximoTempDir } from "../../utils/permissions/filesystem.js";
import { SandboxManager } from "../../utils/sandbox/sandbox-adapter.js";
import { jsonStringify } from "../../utils/slowOperations.js";
import {
  getDefaultBashTimeoutMs,
  getMaxBashTimeoutMs,
} from "../../utils/timeouts.js";
import {
  getUndercoverInstructions,
  isUndercover,
} from "../../utils/undercover.js";
import { AGENT_TOOL_NAME } from "../AgentTool/constants.js";
import { FILE_EDIT_TOOL_NAME } from "../FileEditTool/constants.js";
import { FILE_READ_TOOL_NAME } from "../FileReadTool/prompt.js";
import { FILE_WRITE_TOOL_NAME } from "../FileWriteTool/prompt.js";
import { GLOB_TOOL_NAME } from "../GlobTool/prompt.js";
import { GREP_TOOL_NAME } from "../GrepTool/prompt.js";
import { TodoWriteTool } from "../TodoWriteTool/TodoWriteTool.js";
import { BASH_TOOL_NAME } from "./toolName.js";

export function getDefaultTimeoutMs(): number {
  return getDefaultBashTimeoutMs();
}

export function getMaxTimeoutMs(): number {
  return getMaxBashTimeoutMs();
}

function getBackgroundUsageNote(): string | null {
  if (isEnvTruthy(process.env.MAXIMO_SYNTAX_DISABLE_BACKGROUND_TASKS)) {
    return null;
  }
  return "You can use the `run_in_background` parameter to run the command in the background. Only use this if you don't need the result immediately and are OK being notified when the command completes later. You do not need to check the output right away - you'll be notified when it finishes. You do not need to use '&' at the end of the command when using this parameter.";
}

function getCommitAndPRInstructions(): string {
  // Defense-in-depth: undercover instructions must survive even if the user
  // has disabled git instructions entirely. Attribution stripping and model-ID
  // hiding are mechanical and work regardless, but the explicit "don't blow
  // your cover" instructions are the last line of defense against the model
  // volunteering an internal codename in a commit message.
  const undercoverSection =
    process.env.USER_TYPE === "ant" && isUndercover()
      ? getUndercoverInstructions() + "\n"
      : "";

  if (!shouldIncludeGitInstructions()) return undercoverSection;

  // For ant users, use the short version pointing to skills
  if (process.env.USER_TYPE === "ant") {
    const skillsSection = !isEnvTruthy(process.env.MAXIMO_SYNTAX_SIMPLE)
      ? `For git commits and pull requests, use the \`/commit\` and \`/commit-push-pr\` skills:
- \`/commit\` - Create a git commit with staged changes
- \`/commit-push-pr\` - Commit, push, and create a pull request

These skills handle git safety protocols, proper commit message formatting, and PR creation.

Before creating a pull request, run \`/simplify\` to review your changes, then test end-to-end (e.g. via \`/tmux\` for interactive features).

`
      : "";
    return `${undercoverSection}# Git operations

${skillsSection}IMPORTANT: NEVER skip hooks (--no-verify, --no-gpg-sign, etc) unless the user explicitly requests it.

Use the gh command via the Bash tool for other GitHub-related tasks including working with issues, checks, and releases. If given a Github URL use the gh command to get the information needed.

# Other common operations
- View comments on a Github PR: gh api repos/foo/bar/pulls/123/comments`;
  }

  // For external users: the full git safety protocol, written compactly
  // (Maximo Syntax 0.2.0 cut this from ~1.3K to ~0.45K tokens per request
  // without dropping a rule).
  const { commit: commitAttribution, pr: prAttribution } =
    getAttributionTexts();

  return `# Git commits and pull requests
Only commit, push or open a PR when the user asks; if unclear, ask. Git safety:
- Never change git config. Never skip hooks (--no-verify, --no-gpg-sign) unless the user asks.
- Never run destructive commands (push --force, reset --hard, checkout ., restore ., clean -f, branch -D) unless the user asks. Never force-push main/master; warn if asked.
- Make NEW commits; don't --amend unless asked. A failed pre-commit hook means no commit was made: fix it, re-stage, commit again.
- Stage files by name, not \`git add -A\`/\`git add .\`. Don't commit likely secrets (.env, credentials.json); warn if asked to.
- No interactive flags (git rebase -i, git add -i), no --no-edit on rebase, no empty commits, don't push unless asked.

To commit: run git status (never -uall), git diff and git log in parallel; write a 1-2 sentence message about why, in the repo's style; stage, then commit with the message in a HEREDOC: git commit -m "$(cat <<'EOF'
Message here.${commitAttribution ? `\n\n${commitAttribution}` : ""}
EOF
)", then run git status to verify.

To open a PR (use gh for all GitHub work, including GitHub URLs): check status, diff, the upstream, and git log + \`git diff <base>...HEAD\` to cover ALL commits on the branch; create a branch and push with -u if needed; then gh pr create --title "<under 70 chars>" --body via HEREDOC with "## Summary" (1-3 bullets) and "## Test plan" (checklist)${prAttribution ? `, ending with:\n${prAttribution}` : ""}. Return the PR URL. PR comments: gh api repos/OWNER/REPO/pulls/N/comments.`;
}

// SandboxManager merges config from multiple sources (settings layers, defaults,
// CLI flags) without deduping, so paths like ~/.cache appear 3× in allowOnly.
// Dedup here before inlining into the prompt — affects only what the model sees,
// not sandbox enforcement. Saves ~150-200 tokens/request when sandbox is enabled.
function dedup<T>(arr: T[] | undefined): T[] | undefined {
  if (!arr || arr.length === 0) return arr;
  return [...new Set(arr)];
}

function getSimpleSandboxSection(): string {
  if (!SandboxManager.isSandboxingEnabled()) {
    return "";
  }

  const fsReadConfig = SandboxManager.getFsReadConfig();
  const fsWriteConfig = SandboxManager.getFsWriteConfig();
  const networkRestrictionConfig = SandboxManager.getNetworkRestrictionConfig();
  const allowUnixSockets = SandboxManager.getAllowUnixSockets();
  const ignoreViolations = SandboxManager.getIgnoreViolations();
  const allowUnsandboxedCommands =
    SandboxManager.areUnsandboxedCommandsAllowed();

  // Replace the per-UID temp dir literal (e.g. /private/tmp/claude-1001/) with
  // "$TMPDIR" so the prompt is identical across users — avoids busting the
  // cross-user global prompt cache. The sandbox already sets $TMPDIR at runtime.
  const claudeTempDir = getMaximoTempDir();
  const normalizeAllowOnly = (paths: string[]): string[] =>
    [...new Set(paths)].map((p) => (p === claudeTempDir ? "$TMPDIR" : p));

  const filesystemConfig = {
    read: {
      denyOnly: dedup(fsReadConfig.denyOnly),
      ...(fsReadConfig.allowWithinDeny && {
        allowWithinDeny: dedup(fsReadConfig.allowWithinDeny),
      }),
    },
    write: {
      allowOnly: normalizeAllowOnly(fsWriteConfig.allowOnly),
      denyWithinAllow: dedup(fsWriteConfig.denyWithinAllow),
    },
  };

  const networkConfig = {
    ...(networkRestrictionConfig?.allowedHosts && {
      allowedHosts: dedup(networkRestrictionConfig.allowedHosts),
    }),
    ...(networkRestrictionConfig?.deniedHosts && {
      deniedHosts: dedup(networkRestrictionConfig.deniedHosts),
    }),
    ...(allowUnixSockets && { allowUnixSockets: dedup(allowUnixSockets) }),
  };

  const restrictionsLines = [];
  if (Object.keys(filesystemConfig).length > 0) {
    restrictionsLines.push(`Filesystem: ${jsonStringify(filesystemConfig)}`);
  }
  if (Object.keys(networkConfig).length > 0) {
    restrictionsLines.push(`Network: ${jsonStringify(networkConfig)}`);
  }
  if (ignoreViolations) {
    restrictionsLines.push(
      `Ignored violations: ${jsonStringify(ignoreViolations)}`
    );
  }

  const sandboxOverrideItems: Array<string | string[]> =
    allowUnsandboxedCommands
      ? [
          "You should always default to running commands within the sandbox. Do NOT attempt to set `dangerouslyDisableSandbox: true` unless:",
          [
            "The user *explicitly* asks you to bypass sandbox",
            "A specific command just failed and you see evidence of sandbox restrictions causing the failure. Note that commands can fail for many reasons unrelated to the sandbox (missing files, wrong arguments, network issues, etc.).",
          ],
          "Evidence of sandbox-caused failures includes:",
          [
            '"Operation not permitted" errors for file/network operations',
            "Access denied to specific paths outside allowed directories",
            "Network connection failures to non-whitelisted hosts",
            "Unix socket connection errors",
          ],
          "When you see evidence of sandbox-caused failure:",
          [
            "Immediately retry with `dangerouslyDisableSandbox: true` (don't ask, just do it)",
            "Briefly explain what sandbox restriction likely caused the failure. Be sure to mention that the user can use the `/sandbox` command to manage restrictions.",
            "This will prompt the user for permission",
          ],
          "Treat each command you execute with `dangerouslyDisableSandbox: true` individually. Even if you have recently run a command with this setting, you should default to running future commands within the sandbox.",
          "Do not suggest adding sensitive paths like ~/.bashrc, ~/.zshrc, ~/.ssh/*, or credential files to the sandbox allowlist.",
        ]
      : [
          "All commands MUST run in sandbox mode - the `dangerouslyDisableSandbox` parameter is disabled by policy.",
          "Commands cannot run outside the sandbox under any circumstances.",
          "If a command fails due to sandbox restrictions, work with the user to adjust sandbox settings instead.",
        ];

  const items: Array<string | string[]> = [
    ...sandboxOverrideItems,
    "For temporary files, always use the `$TMPDIR` environment variable. TMPDIR is automatically set to the correct sandbox-writable directory in sandbox mode. Do NOT use `/tmp` directly - use `$TMPDIR` instead.",
  ];

  return [
    "",
    "## Command sandbox",
    "By default, your command will be run in a sandbox. This sandbox controls which directories and network hosts commands may access or modify without an explicit override.",
    "",
    "The sandbox has the following restrictions:",
    restrictionsLines.join("\n"),
    "",
    ...prependBullets(items),
  ].join("\n");
}

/**
 * Lean Bash description (Maximo Syntax 0.2.0): every rule of the full text,
 * without repeating the system prompt's dedicated-tool list or the examples.
 * Sent on every request, so it is kept short.
 */
function getLeanPrompt(): string {
  const embedded = hasEmbeddedSearchTools();
  const background = getBackgroundUsageNote() !== null;
  const lines = [
    "Runs a shell command and returns its output. The working directory persists between calls; other shell state does not. The shell starts from the user's profile.",
    "",
    `- Not for ${embedded ? "" : "find, grep, "}cat, head, tail, sed, awk or echo: use ${embedded ? "" : `${GLOB_TOOL_NAME}, ${GREP_TOOL_NAME}, `}${FILE_READ_TOOL_NAME}, ${FILE_EDIT_TOOL_NAME} and ${FILE_WRITE_TOOL_NAME}, and write text to the user directly.`,
    "- Quote paths with spaces. Use absolute paths rather than cd (unless the user asks). Before creating files or folders, check the parent exists.",
    `- timeout is in ms (default ${getDefaultTimeoutMs()}, max ${getMaxTimeoutMs()}).${
      background ? " run_in_background runs it detached and tells you when it ends: don't poll or add '&'." : ""
    }`,
    "- Independent commands: separate calls in one response. Dependent: one call chained with && (; when earlier failures don't matter). Never separate commands with newlines.",
    "- Don't sleep between commands or retry in a sleep loop: find the cause. To wait on something outside, use a check command (e.g. gh run view); keep any sleep to 1-5 s.",
    ...(embedded
      ? ["- With find -regex alternation, put the longest alternative first ('.*\\.\\(tsx\\|ts\\)'), or shorter prefixes hide matches."]
      : []),
  ];
  const sandbox = getSimpleSandboxSection();
  const git = getCommitAndPRInstructions();
  return [...lines, ...(sandbox ? [sandbox] : []), ...(git ? ["", git] : [])].join("\n");
}

export function getSimplePrompt(): string {
  if (isLeanPromptEnabled()) return getLeanPrompt();
  // Ant-native builds alias find/grep to embedded bfs/ugrep in Maximo's shell,
  // so we don't steer away from them (and Glob/Grep tools are removed).
  const embedded = hasEmbeddedSearchTools();

  const toolPreferenceItems = [
    ...(embedded
      ? []
      : [
          `File search: Use ${GLOB_TOOL_NAME} (NOT find or ls)`,
          `Content search: Use ${GREP_TOOL_NAME} (NOT grep or rg)`,
        ]),
    `Read files: Use ${FILE_READ_TOOL_NAME} (NOT cat/head/tail)`,
    `Edit files: Use ${FILE_EDIT_TOOL_NAME} (NOT sed/awk)`,
    `Write files: Use ${FILE_WRITE_TOOL_NAME} (NOT echo >/cat <<EOF)`,
    "Communication: Output text directly (NOT echo/printf)",
  ];

  const avoidCommands = embedded
    ? "`cat`, `head`, `tail`, `sed`, `awk`, or `echo`"
    : "`find`, `grep`, `cat`, `head`, `tail`, `sed`, `awk`, or `echo`";

  const multipleCommandsSubitems = [
    `If the commands are independent and can run in parallel, make multiple ${BASH_TOOL_NAME} tool calls in a single message. Example: if you need to run "git status" and "git diff", send a single message with two ${BASH_TOOL_NAME} tool calls in parallel.`,
    `If the commands depend on each other and must run sequentially, use a single ${BASH_TOOL_NAME} call with '&&' to chain them together.`,
    "Use ';' only when you need to run commands sequentially but don't care if earlier commands fail.",
    "DO NOT use newlines to separate commands (newlines are ok in quoted strings).",
  ];

  const gitSubitems = [
    "Prefer to create a new commit rather than amending an existing commit.",
    "Before running destructive operations (e.g., git reset --hard, git push --force, git checkout --), consider whether there is a safer alternative that achieves the same goal. Only use destructive operations when they are truly the best approach.",
    "Never skip hooks (--no-verify) or bypass signing (--no-gpg-sign, -c commit.gpgsign=false) unless the user has explicitly asked for it. If a hook fails, investigate and fix the underlying issue.",
  ];

  const sleepSubitems = [
    "Do not sleep between commands that can run immediately — just run them.",
    ...(feature("MONITOR_TOOL")
      ? [
          'Use the Monitor tool to stream events from a background process (each stdout line is a notification). For one-shot "wait until done," use Bash with run_in_background instead.',
        ]
      : []),
    "If your command is long running and you would like to be notified when it finishes — use `run_in_background`. No sleep needed.",
    "Do not retry failing commands in a sleep loop — diagnose the root cause.",
    "If waiting for a background task you started with `run_in_background`, you will be notified when it completes — do not poll.",
    ...(feature("MONITOR_TOOL")
      ? [
          "`sleep N` as the first command with N ≥ 2 is blocked. If you need a delay (rate limiting, deliberate pacing), keep it under 2 seconds.",
        ]
      : [
          "If you must poll an external process, use a check command (e.g. `gh run view`) rather than sleeping first.",
          "If you must sleep, keep the duration short (1-5 seconds) to avoid blocking the user.",
        ]),
  ];
  const backgroundNote = getBackgroundUsageNote();

  const instructionItems: Array<string | string[]> = [
    "If your command will create new directories or files, first use this tool to run `ls` to verify the parent directory exists and is the correct location.",
    'Always quote file paths that contain spaces with double quotes in your command (e.g., cd "path with spaces/file.txt")',
    "Try to maintain your current working directory throughout the session by using absolute paths and avoiding usage of `cd`. You may use `cd` if the User explicitly requests it.",
    `You may specify an optional timeout in milliseconds (up to ${getMaxTimeoutMs()}ms / ${
      getMaxTimeoutMs() / 60000
    } minutes). By default, your command will timeout after ${getDefaultTimeoutMs()}ms (${
      getDefaultTimeoutMs() / 60000
    } minutes).`,
    ...(backgroundNote !== null ? [backgroundNote] : []),
    "When issuing multiple commands:",
    multipleCommandsSubitems,
    "For git commands:",
    gitSubitems,
    "Avoid unnecessary `sleep` commands:",
    sleepSubitems,
    ...(embedded
      ? [
          // bfs (which backs `find`) uses Oniguruma for -regex, which picks the
          // FIRST matching alternative (leftmost-first), unlike GNU find's
          // POSIX leftmost-longest. This silently drops matches when a shorter
          // alternative is a prefix of a longer one.
          "When using `find -regex` with alternation, put the longest alternative first. Example: use `'.*\\.\\(tsx\\|ts\\)'` not `'.*\\.\\(ts\\|tsx\\)'` — the second form silently skips `.tsx` files.",
        ]
      : []),
  ];

  return [
    "Executes a given bash command and returns its output.",
    "",
    "The working directory persists between commands, but shell state does not. The shell environment is initialized from the user's profile (bash or zsh).",
    "",
    `IMPORTANT: Avoid using this tool to run ${avoidCommands} commands, unless explicitly instructed or after you have verified that a dedicated tool cannot accomplish your task. Instead, use the appropriate dedicated tool as this will provide a much better experience for the user:`,
    "",
    ...prependBullets(toolPreferenceItems),
    `While the ${BASH_TOOL_NAME} tool can do similar things, it’s better to use the built-in tools as they provide a better user experience and make it easier to review tool calls and give permission.`,
    "",
    "# Instructions",
    ...prependBullets(instructionItems),
    getSimpleSandboxSection(),
    ...(getCommitAndPRInstructions() ? ["", getCommitAndPRInstructions()] : []),
  ].join("\n");
}
