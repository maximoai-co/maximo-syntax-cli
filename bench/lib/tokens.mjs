// Token accounting shared by the mock model and the reports.
//
// Counts use the o200k_base tokenizer (GPT-4o/5 family). Maximo models use
// their own tokenizers, so absolute numbers are approximate, but every version
// and every harness is measured with the same ruler, which is what a
// comparison needs.
import { encode } from "gpt-tokenizer/encoding/o200k_base";

export const countTokens = (text) => (text ? encode(String(text)).length : 0);

/** Flatten an OpenAI chat request into the text a model would actually see. */
export function serializeOpenAIRequest(body) {
  const parts = [];
  if (Array.isArray(body.tools) && body.tools.length) {
    parts.push(`<tools>${JSON.stringify(body.tools)}</tools>`);
  }
  for (const m of body.messages ?? []) {
    parts.push(`<|${m.role}|>`);
    if (typeof m.content === "string") parts.push(m.content);
    else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p.type === "text") parts.push(p.text);
        else if (p.type === "image_url") parts.push("<image>");
        else parts.push(JSON.stringify(p));
      }
    }
    if (m.tool_calls) parts.push(JSON.stringify(m.tool_calls));
    if (m.tool_call_id) parts.push(`(${m.tool_call_id})`);
  }
  return parts.join("\n");
}

/** Same for an Anthropic Messages request (used to measure Claude Code). */
export function serializeAnthropicRequest(body) {
  const parts = [];
  if (Array.isArray(body.tools) && body.tools.length) {
    parts.push(`<tools>${JSON.stringify(body.tools)}</tools>`);
  }
  const sys = Array.isArray(body.system)
    ? body.system.map((b) => b.text ?? "").join("\n")
    : body.system ?? "";
  parts.push(`<|system|>${sys}`);
  for (const m of body.messages ?? []) {
    parts.push(`<|${m.role}|>`);
    if (typeof m.content === "string") parts.push(m.content);
    else for (const b of m.content ?? []) parts.push(b.text ?? JSON.stringify(b));
  }
  return parts.join("\n");
}

/** Same for an OpenAI Responses request (used to measure Codex CLI). */
export function serializeResponsesRequest(body) {
  const parts = [];
  if (Array.isArray(body.tools) && body.tools.length) {
    parts.push(`<tools>${JSON.stringify(body.tools)}</tools>`);
  }
  if (body.instructions) parts.push(`<|system|>${body.instructions}`);
  const input = Array.isArray(body.input) ? body.input : [body.input];
  for (const item of input) {
    if (!item) continue;
    if (typeof item === "string") parts.push(item);
    else if (Array.isArray(item.content)) {
      parts.push(`<|${item.role ?? item.type}|>`);
      for (const c of item.content) parts.push(c.text ?? JSON.stringify(c));
    } else parts.push(JSON.stringify(item));
  }
  return parts.join("\n");
}

/**
 * Prefix-cache model, as automatic prompt caches work: a request reuses the
 * longest token prefix it shares with any earlier request, in 64-token units.
 */
export class PrefixCache {
  constructor(unit = 64) {
    this.unit = unit;
    this.seen = [];
  }
  /** Returns cached token count for this request and remembers it. */
  hit(text) {
    const tokens = encode(text);
    let best = 0;
    for (const prev of this.seen) {
      const n = Math.min(prev.length, tokens.length);
      let i = 0;
      while (i < n && prev[i] === tokens[i]) i++;
      if (i > best) best = i;
    }
    this.seen.push(tokens);
    if (this.seen.length > 8) this.seen.shift();
    return { total: tokens.length, cached: Math.floor(best / this.unit) * this.unit };
  }
}

/** Atlas 1.5 list price (USD per million tokens): input, cached input, output. */
export const ATLAS_15_PRICE = { input: 0.2, cached: 0.03, output: 1.0 };

export const costUSD = ({ input, cached, output }, price = ATLAS_15_PRICE) =>
  ((input - cached) * price.input + cached * price.cached + output * price.output) / 1e6;
