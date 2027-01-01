/**
 * Maximo Syntax hints protocol.
 *
 * CLIs and SDKs can emit a self-closing `<claude-code-hint />` tag to stderr
 * (merged into stdout by the shell tools). The harness strips these tags
 * before the output reaches the model, so the tag never costs tokens.
 *
 * X2: the tags used to recommend plugins from Anthropic's marketplace in an
 * install prompt. That prompt is gone; the parser stays so the tags are
 * still removed from tool output.
 */

import { logForDebugging } from "./debug.js";

export type MaximoCodeHintType = "plugin";

export type MaximoCodeHint = {
  /** Spec version declared by the emitter. Unknown versions are dropped. */
  v: number;
  /** Hint discriminator. v1 defines only `plugin`. */
  type: MaximoCodeHintType;
  /**
   * Hint payload. For `type: 'plugin'`: a `name@marketplace` slug
   * matching the form accepted by `parsePluginIdentifier`.
   */
  value: string;
  /**
   * First token of the shell command that produced this hint. Shown in the
   * install prompt so the user can spot a mismatch between the tool that
   * emitted the hint and the plugin it recommends.
   */
  sourceCommand: string;
};

/** Spec versions this harness understands. */
const SUPPORTED_VERSIONS = new Set([1]);

/** Hint types this harness understands at the supported versions. */
const SUPPORTED_TYPES = new Set<string>(["plugin"]);

/**
 * Outer tag match. Anchored to whole lines (multiline mode) so that a
 * hint marker buried in a larger line — e.g. a log statement quoting the
 * tag — is ignored. Leading and trailing whitespace on the line is
 * tolerated since some SDKs pad stderr.
 */
const HINT_TAG_RE = /^[ \t]*<claude-code-hint\s+([^>]*?)\s*\/>[ \t]*$/gm;

/**
 * Attribute matcher. Accepts `key="value"` and `key=value` (terminated by
 * whitespace or `/>` closing sequence). Values containing whitespace or `"` must use the quoted
 * form. The quoted form does not support escape sequences; raise the spec
 * version if that becomes necessary.
 */
const ATTR_RE = /(\w+)=(?:"([^"]*)"|([^\s/>]+))/g;

/**
 * Scan shell tool output for hint tags, returning the parsed hints and
 * the output with hint lines removed. The stripped output is what the
 * model sees — hints are a harness-only side channel.
 *
 * @param output - Raw command output (stdout with stderr interleaved).
 * @param command - The command that produced the output; its first
 *   whitespace-separated token is recorded as `sourceCommand`.
 */
export function extractMaximoCodeHints(
  output: string,
  command: string
): { hints: MaximoCodeHint[]; stripped: string } {
  // Fast path: no tag open sequence → no work, no allocation.
  if (!output.includes("<claude-code-hint")) {
    return { hints: [], stripped: output };
  }

  const sourceCommand = firstCommandToken(command);
  const hints: MaximoCodeHint[] = [];

  const stripped = output.replace(HINT_TAG_RE, (rawLine) => {
    const attrs = parseAttrs(rawLine);
    const v = Number(attrs.v);
    const type = attrs.type;
    const value = attrs.value;

    if (!SUPPORTED_VERSIONS.has(v)) {
      logForDebugging(
        `[claudeCodeHints] dropped hint with unsupported v=${attrs.v}`
      );
      return "";
    }
    if (!type || !SUPPORTED_TYPES.has(type)) {
      logForDebugging(
        `[claudeCodeHints] dropped hint with unsupported type=${type}`
      );
      return "";
    }
    if (!value) {
      logForDebugging("[claudeCodeHints] dropped hint with empty value");
      return "";
    }

    hints.push({ v, type: type as MaximoCodeHintType, value, sourceCommand });
    return "";
  });

  // Dropping a matched line leaves a blank line (the surrounding newlines
  // remain). Collapse runs of blank lines introduced by the replace so the
  // model-visible output doesn't grow vertical whitespace.
  const collapsed =
    hints.length > 0 || stripped !== output
      ? stripped.replace(/\n{3,}/g, "\n\n")
      : stripped;

  return { hints, stripped: collapsed };
}

function parseAttrs(tagBody: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of tagBody.matchAll(ATTR_RE)) {
    attrs[m[1]!] = m[2] ?? m[3] ?? "";
  }
  return attrs;
}

function firstCommandToken(command: string): string {
  const trimmed = command.trim();
  const spaceIdx = trimmed.search(/\s/);
  return spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
}

export const _test = {
  parseAttrs,
  firstCommandToken,
};
