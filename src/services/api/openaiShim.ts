/**
 * OpenAI-compatible API shim for Maximo Syntax.
 *
 * Translates Anthropic SDK calls (anthropic.beta.messages.create) into
 * OpenAI-compatible chat completion requests and streams back events
 * in the Anthropic streaming format so the rest of the codebase is unaware.
 *
 * Supports: OpenAI, Azure OpenAI, Ollama, LM Studio, OpenRouter,
 * Together, Groq, Fireworks, DeepSeek, Mistral, and any OpenAI-compatible API.
 *
 * Environment variables:
 *   MAXIMO_SYNTAX_USE_OPENAI=1          — enable this provider
 *   OPENAI_API_KEY=sk-...             — API key (optional for local models)
 *   OPENAI_BASE_URL=http://...        — base URL (default: https://api.openai.com/v1)
 *   OPENAI_MODEL=gpt-4o              — default model override
 *   CODEX_API_KEY / ~/.codex/auth.json — Codex auth for codexplan/codexspark
 */

import {
  APIConnectionError,
  APIError,
} from "@anthropic-ai/sdk";
import { atlasDefaultEffort } from "../../utils/atlasEffort.js";
import { resolveProviderQualifiedModel } from "../../utils/model/modelProviders.js";
import {
  codexStreamToAnthropic,
  collectCodexCompletedResponse,
  convertCodexResponseToAnthropicMessage,
  performCodexRequest,
  type AnthropicUsage,
  type AnthropicStreamEvent,
  type ShimCreateParams,
} from "./codexShim.js";
import {
  resolveCodexApiCredentials,
  resolveProviderRequest,
} from "./providerConfig.js";
import {
  anthropicUsageFromOpenAI,
  type OpenAICompatibleUsage,
} from "./openaiUsage.js";
import { createHash } from "crypto";
import { getSessionId } from "../../bootstrap/state.js";
import { readWithTimeouts } from "./streamTimeouts.js";

/**
 * Maximo Syntax 0.2.0: request settings that cut cost and time on Maximo and
 * OpenAI models, which both accept them.
 *
 * - prompt_cache_key: one key per session (sub-agents in the process share
 *   it), as Codex CLI and Grok Build send, so the provider can keep a
 *   session's requests on the replica that already holds its prefix.
 *   MAXIMO_SYNTAX_PROMPT_CACHE_KEY=0 turns it off.
 * - reasoning_effort: Maximo Atlas defaults to "low" (utils/atlasEffort.ts);
 *   an explicit effort (/effort, --effort, agent settings) always wins.
 */
// Only models known to accept the field: Maximo Atlas (tested live) and
// OpenAI's own. Other Maximo models may sit on upstreams that reject unknown
// fields, and the key showed no measurable gain to risk that on.
function acceptsOpenAIExtras(model: string): boolean {
  return /^(maximo-atlas|gpt-|o\d|codex)/i.test(model);
}

/**
 * Interleaved-thinking models (e.g. Atlas 1.7 / DeepSeek / Kimi / Qwen / GLM)
 * rely on echoing `reasoning_content` back on assistant tool-call messages
 * within the active user turn so the model does not lose its chain of thought
 * between steps and loop. Strict OpenAI models reject unknown fields, so only
 * attach it for models known to support it (or when explicitly opted in).
 */
export function supportsReasoningContentEcho(model: string): boolean {
  const override = process.env.MAXIMO_SYNTAX_ECHO_REASONING?.trim().toLowerCase();
  if (override === "0" || override === "false" || override === "no") return false;
  if (override === "1" || override === "true" || override === "yes") return true;
  return /^(?:maximo-atlas|.*(?:deepseek|kimi|qwen|glm|minimax))/i.test(model);
}

/**
 * Gateways known to close vision SSE streams cleanly. Keeping them streaming
 * avoids stalling the whole rest of a chat once any image enters history.
 */
function supportsStreamingVision(baseUrl: string): boolean {
  const override = process.env.MAXIMO_SYNTAX_STREAM_VISION?.trim().toLowerCase();
  if (override === "0" || override === "false") return false;
  if (override === "1" || override === "true") return true;
  return /(?:^https?:\/\/)?(?:[^/]*\.)?(?:maximoai\.co|mytabulon\.com|openrouter\.ai|api\.openai\.com)(?:\/|:|$)/i.test(
    baseUrl
  );
}

export function promptCacheKeyFor(model: string): string | undefined {
  if (process.env.MAXIMO_SYNTAX_PROMPT_CACHE_KEY === "0" || !acceptsOpenAIExtras(model)) return undefined;
  return `msc-${createHash("sha256").update(String(getSessionId())).digest("hex").slice(0, 24)}`;
}

// Used when no effort came through outputConfig (for example before the model
// catalog is cached); see utils/atlasEffort.ts.
export function defaultReasoningEffortFor(model: string): string | undefined {
  return atlasDefaultEffort(model);
}

// ---------------------------------------------------------------------------
// Types — minimal subset of Anthropic SDK types we need to produce
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Message format conversion: Anthropic → OpenAI
// ---------------------------------------------------------------------------

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?:
    | string
    | OpenAIContentPart[];
  reasoning_content?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

type OpenAIContentPart = {
  type: string;
  text?: string;
  image_url?: { url: string };
  file?: { filename: string; file_data: string };
};

const TOOL_RESULT_IMAGE_PLACEHOLDER = "[Tool returned an image.]";

type ConvertedToolResult = {
  text: string;
  images: OpenAIContentPart[];
};

interface OpenAITool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    strict?: boolean;
  };
}

function convertSystemPrompt(system: unknown): string {
  if (!system) return "";
  if (typeof system === "string") return system;
  if (Array.isArray(system)) {
    return system
      .map((block: { type?: string; text?: string }) =>
        block.type === "text" ? block.text ?? "" : ""
      )
      .join("\n\n");
  }
  return String(system);
}

function convertContentBlocks(
  content: unknown,
): string | OpenAIContentPart[] {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");

  const parts: OpenAIContentPart[] = [];
  for (const block of content) {
    switch (block.type) {
      case "text":
        parts.push({ type: "text", text: block.text ?? "" });
        break;
      case "image": {
        const src = block.source;
        if (src?.type === "base64") {
          parts.push({
            type: "image_url",
            image_url: {
              url: `data:${src.media_type};base64,${src.data}`,
            },
          });
        } else if (src?.type === "url") {
          parts.push({ type: "image_url", image_url: { url: src.url } });
        }
        break;
      }
      case "document": {
        // Chat Completions carries uploaded documents as standard file parts;
        // dropping this block would make Read-produced PDFs invisible.
        const src = block.source;
        const filename =
          typeof block.title === "string" && block.title
            ? block.title
            : src?.media_type === "application/pdf"
              ? "attachment.pdf"
              : "attachment";
        if (src?.type === "base64" && src.media_type && src.data) {
          parts.push({
            type: "file",
            file: {
              filename,
              file_data: `data:${src.media_type};base64,${src.data}`,
            },
          });
        } else if (src?.type === "url" && src.url) {
          parts.push({
            type: "file",
            file: { filename, file_data: src.url },
          });
        }
        break;
      }
      case "tool_use":
        // handled separately
        break;
      case "tool_result":
        // handled separately
        break;
      case "thinking":
        // Append thinking as text with a marker for models that support reasoning
        if (block.thinking) {
          parts.push({
            type: "text",
            text: `<thinking>${block.thinking}</thinking>`,
          });
        }
        break;
      default:
        if (block.text) {
          parts.push({ type: "text", text: block.text });
        }
    }
  }

  if (parts.length === 0) return "";
  if (parts.length === 1 && parts[0].type === "text")
    return parts[0].text ?? "";
  return parts;
}

/**
 * Tool results are represented as `tool` messages by the Chat Completions
 * API. Most OpenAI-compatible APIs only accept text in that message, while
 * Anthropic allows an image to be nested inside the tool_result content.
 * Preserve the textual part in the tool message and return images separately
 * so the caller can send them in a normal user message immediately afterward.
 */
function convertToolResultContent(content: unknown): ConvertedToolResult {
  if (typeof content === "string") {
    return { text: content, images: [] };
  }

  if (!Array.isArray(content)) {
    return { text: JSON.stringify(content ?? ""), images: [] };
  }

  const textParts: string[] = [];
  const images: OpenAIContentPart[] = [];
  const loadedTools: string[] = [];

  for (const block of content) {
    if (!block || typeof block !== "object") continue;

    // ToolSearch answers with tool_reference blocks. Chat Completions has no
    // such block, and dropping it left the model an empty tool message, so it
    // never learned the tool was loaded. Say so in text; the full schema is
    // added to `tools` on the next request.
    const ref = block as { type?: string; tool_name?: unknown };
    if (ref.type === "tool_reference" && typeof ref.tool_name === "string") {
      loadedTools.push(ref.tool_name);
      continue;
    }

    const typedBlock = block as {
      type?: string;
      text?: unknown;
      source?: {
        type?: string;
        media_type?: string;
        data?: string;
        url?: string;
      };
    };

    if (typedBlock.type === "text" && typeof typedBlock.text === "string") {
      textParts.push(typedBlock.text);
      continue;
    }

    if (typedBlock.type !== "image") continue;

    const source = typedBlock.source;
    if (source?.type === "base64" && source.media_type && source.data) {
      images.push({
        type: "image_url",
        image_url: {
          url: `data:${source.media_type};base64,${source.data}`,
        },
      });
    } else if (source?.type === "url" && source.url) {
      images.push({
        type: "image_url",
        image_url: { url: source.url },
      });
    }
  }

  if (loadedTools.length > 0) {
    textParts.push(
      `Loaded ${loadedTools.length === 1 ? "tool" : "tools"}: ${loadedTools.join(", ")}. ${
        loadedTools.length === 1 ? "It is" : "They are"
      } now callable with the full schema.`
    );
  }

  if (images.length > 0 && textParts.length === 0) {
    textParts.push(TOOL_RESULT_IMAGE_PLACEHOLDER);
  }

  return { text: textParts.join("\n"), images };
}

function convertMessages(
  messages: Array<{
    role: string;
    message?: { role?: string; content?: unknown };
    content?: unknown;
  }>,
  system: unknown,
  options?: { echoReasoning?: boolean }
): OpenAIMessage[] {
  const result: OpenAIMessage[] = [];
  const echoReasoning = options?.echoReasoning === true;

  // System message first
  const sysText = convertSystemPrompt(system);
  if (sysText) {
    result.push({ role: "system", content: sysText });
  }

  // Interleaved-thinking models expect reasoning_content on assistant turns
  // inside the active user turn (after the last real user message), and
  // omitted on earlier user turns so history stays lean and cache-stable.
  let lastRealUserIdx = -1;
  if (echoReasoning) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const inner = m?.message ?? m;
      const role = (inner as { role?: string })?.role ?? m?.role;
      if (role !== "user") continue;
      const content = (inner as { content?: unknown })?.content;
      const isOnlyToolResults =
        Array.isArray(content) &&
        content.length > 0 &&
        content.every((b: { type?: string }) => b?.type === "tool_result");
      if (!isOnlyToolResults) {
        lastRealUserIdx = i;
        break;
      }
    }
  }

  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx]!;
    // Maximo Syntax wraps messages in { role, message: { role, content } }
    const inner = msg.message ?? msg;
    const role = (inner as { role?: string }).role ?? msg.role;
    const content = (inner as { content?: unknown }).content;

    if (role === "user") {
      // Check for tool_result blocks in user messages
      if (Array.isArray(content)) {
        const toolResults = content.filter(
          (b: { type?: string }) => b.type === "tool_result"
        );
        const otherContent = content.filter(
          (b: { type?: string }) => b.type !== "tool_result"
        );
        const toolResultImages: OpenAIContentPart[] = [];

        // Emit tool results as tool messages
        for (const tr of toolResults) {
          const converted = convertToolResultContent(tr.content);
          const trContent = converted.text;
          toolResultImages.push(...converted.images);
          result.push({
            role: "tool",
            tool_call_id: tr.tool_use_id ?? "unknown",
            content: tr.is_error ? `Error: ${trContent}` : trContent,
          });
        }

        // Images nested in Anthropic tool_result blocks cannot be represented
        // by an OpenAI `tool` message. Send them as a regular user message
        // after all tool messages so parallel tool-call pairing remains valid.
        if (toolResultImages.length > 0) {
          result.push({
            role: "user",
            content: [
              {
                type: "text",
                text: "The previous tool returned the following image(s):",
              },
              ...toolResultImages,
            ],
          });
        }

        // Emit remaining user content
        if (otherContent.length > 0) {
          result.push({
            role: "user",
            content: convertContentBlocks(otherContent),
          });
        }
      } else {
        result.push({
          role: "user",
          content: convertContentBlocks(content),
        });
      }
    } else if (role === "assistant") {
      // Check for tool_use blocks
      if (Array.isArray(content)) {
        const toolUses = content.filter(
          (b: { type?: string }) => b.type === "tool_use"
        );
        const thinkingBlocks = content.filter(
          (b: { type?: string; thinking?: unknown }) =>
            b.type === "thinking" && typeof b.thinking === "string" && b.thinking.length > 0
        );
        const textContent = content.filter(
          (b: { type?: string }) =>
            b.type !== "tool_use" && b.type !== "thinking"
        );

        const assistantMsg: OpenAIMessage = {
          role: "assistant",
          content: convertContentBlocks(textContent) as string,
        };

        if (echoReasoning && msgIdx > lastRealUserIdx && thinkingBlocks.length > 0) {
          const combinedThinking = thinkingBlocks
            .map((b: { thinking?: string }) => b.thinking ?? "")
            .join("\n");
          if (combinedThinking) {
            assistantMsg.reasoning_content = combinedThinking;
          }
        }

        if (toolUses.length > 0) {
          assistantMsg.tool_calls = toolUses.map(
            (tu: { id?: string; name?: string; input?: unknown }) => ({
              id: tu.id ?? `call_${Math.random().toString(36).slice(2)}`,
              type: "function" as const,
              function: {
                name: tu.name ?? "unknown",
                arguments:
                  typeof tu.input === "string"
                    ? tu.input
                    : JSON.stringify(tu.input ?? {}),
              },
            })
          );
        }

        result.push(assistantMsg);
      } else {
        result.push({
          role: "assistant",
          content: convertContentBlocks(content) as string,
        });
      }
    }
  }

  return result;
}

/**
 * OpenAI requires every key in `properties` to also appear in `required`.
 * Anthropic schemas often mark fields as optional (omitted from `required`),
 * which causes 400 errors on OpenAI/Codex endpoints. This normalizes the
 * schema by ensuring `required` is a superset of `properties` keys.
 */
// Listing every parameter as required makes a model fill the ones it does not
// need: Atlas sent "null", "" or made-up enum values for a dozen unused Browser
// options, the call failed validation and the turn was lost. Maximo models get
// the real required list; MAXIMO_SYNTAX_ALL_REQUIRED=1 restores the old way.
export function keepsOptionalParams(model: string): boolean {
  return process.env.MAXIMO_SYNTAX_ALL_REQUIRED !== "1" && /^maximo-/i.test(model);
}

function normalizeSchemaForOpenAI(
  schema: Record<string, unknown>,
  keepOptional = false
): Record<string, unknown> {
  if (keepOptional) return schema;
  if (schema.type !== "object" || !schema.properties) return schema;
  const properties = schema.properties as Record<string, unknown>;
  const existingRequired = Array.isArray(schema.required)
    ? (schema.required as string[])
    : [];
  const allKeys = Object.keys(properties);
  const required = Array.from(new Set([...existingRequired, ...allKeys]));
  return { ...schema, required };
}

function convertTools(
  tools: Array<{
    name: string;
    description?: string;
    input_schema?: Record<string, unknown>;
  }>,
  keepOptional = false
): OpenAITool[] {
  return tools
    .filter((t) => t.name !== "ToolSearchTool") // Not relevant for OpenAI
    .map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description ?? "",
        parameters: normalizeSchemaForOpenAI(
          t.input_schema ?? { type: "object", properties: {} },
          keepOptional
        ),
      },
    }));
}

// ---------------------------------------------------------------------------
// Streaming: OpenAI SSE → Anthropic stream events
// ---------------------------------------------------------------------------

interface OpenAIStreamChunk {
  id: string;
  object: string;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      thought?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason: string | null;
  }>;
  usage?: OpenAICompatibleUsage;
}

function makeMessageId(): string {
  return `msg_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function convertChunkUsage(
  usage: OpenAIStreamChunk["usage"] | undefined
): Partial<AnthropicUsage> | undefined {
  if (!usage) return undefined;
  return anthropicUsageFromOpenAI(usage);
}

/**
 * Async generator that transforms an OpenAI SSE stream into
 * Anthropic-format BetaRawMessageStreamEvent objects.
 */
async function* openaiStreamToAnthropic(
  response: Response,
  model: string
): AsyncGenerator<AnthropicStreamEvent> {
  const messageId = makeMessageId();
  let contentBlockIndex = 0;
  const activeToolCalls = new Map<
    number,
    { id: string; name: string; index: number }
  >();
  const pendingToolIds = new Map<number, string>();
  let hasEmittedThinkingStart = false;
  let hasEmittedContentStart = false;
  let lastStopReason: "tool_use" | "max_tokens" | "end_turn" | null = null;
  let latestUsage: Partial<AnthropicUsage> | undefined;
  let hasEmittedFinalUsage = false;
  let hasProcessedFinishReason = false;

  // Emit message_start
  yield {
    type: "message_start",
    message: {
      id: messageId,
      type: "message",
      role: "assistant",
      content: [],
      model,
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    },
  };

  const reader = response.body?.getReader();
  if (!reader) return;
  // Fails instead of hanging when the server stops sending (streamTimeouts.ts).
  const read = readWithTimeouts(reader);

  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === "data: [DONE]") continue;
      if (!trimmed.startsWith("data: ")) continue;

      let chunk: OpenAIStreamChunk;
      try {
        chunk = JSON.parse(trimmed.slice(6));
      } catch {
        continue;
      }

      const chunkUsage = convertChunkUsage(chunk.usage);
      if (chunkUsage) latestUsage = chunkUsage;

      for (const choice of chunk.choices ?? []) {
        const delta = choice.delta;

        // Reasoning / thinking deltas (use nullish coalescing so gateways that
        // mirror both reasoning and reasoning_content never duplicate text).
        const reasoningDelta =
          (typeof delta.reasoning === "string" && delta.reasoning) ||
          (typeof delta.reasoning_content === "string" && delta.reasoning_content) ||
          (typeof delta.thought === "string" && delta.thought) ||
          "";
        if (reasoningDelta) {
          if (hasEmittedContentStart) {
            yield {
              type: "content_block_stop",
              index: contentBlockIndex,
            };
            contentBlockIndex++;
            hasEmittedContentStart = false;
          }
          if (!hasEmittedThinkingStart) {
            yield {
              type: "content_block_start",
              index: contentBlockIndex,
              content_block: { type: "thinking", thinking: "", signature: "" },
            };
            hasEmittedThinkingStart = true;
          }
          yield {
            type: "content_block_delta",
            index: contentBlockIndex,
            delta: { type: "thinking_delta", thinking: reasoningDelta },
          };
        }

        // Text content
        if (delta.content) {
          if (hasEmittedThinkingStart) {
            yield {
              type: "content_block_stop",
              index: contentBlockIndex,
            };
            contentBlockIndex++;
            hasEmittedThinkingStart = false;
          }
          if (!hasEmittedContentStart) {
            yield {
              type: "content_block_start",
              index: contentBlockIndex,
              content_block: { type: "text", text: "" },
            };
            hasEmittedContentStart = true;
          }
          yield {
            type: "content_block_delta",
            index: contentBlockIndex,
            delta: { type: "text_delta", text: delta.content },
          };
        }

        // Tool calls
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            if (tc.id && !activeToolCalls.has(tc.index)) {
              pendingToolIds.set(tc.index, tc.id);
            }
            const resolvedId = tc.id || pendingToolIds.get(tc.index);
            if (!activeToolCalls.has(tc.index) && resolvedId && tc.function?.name) {
              // New tool call starting
              if (hasEmittedThinkingStart) {
                yield {
                  type: "content_block_stop",
                  index: contentBlockIndex,
                };
                contentBlockIndex++;
                hasEmittedThinkingStart = false;
              }
              if (hasEmittedContentStart) {
                yield {
                  type: "content_block_stop",
                  index: contentBlockIndex,
                };
                contentBlockIndex++;
                hasEmittedContentStart = false;
              }

              const toolBlockIndex = contentBlockIndex;
              pendingToolIds.delete(tc.index);
              activeToolCalls.set(tc.index, {
                id: resolvedId,
                name: tc.function.name,
                index: toolBlockIndex,
              });

              yield {
                type: "content_block_start",
                index: toolBlockIndex,
                content_block: {
                  type: "tool_use",
                  id: resolvedId,
                  name: tc.function.name,
                  input: {},
                },
              };
              contentBlockIndex++;

              // Emit any initial arguments
              if (tc.function.arguments) {
                yield {
                  type: "content_block_delta",
                  index: toolBlockIndex,
                  delta: {
                    type: "input_json_delta",
                    partial_json: tc.function.arguments,
                  },
                };
              }
            } else if (tc.function?.arguments) {
              // Continuation of existing tool call
              const active = activeToolCalls.get(tc.index);
              if (active) {
                yield {
                  type: "content_block_delta",
                  index: active.index,
                  delta: {
                    type: "input_json_delta",
                    partial_json: tc.function.arguments,
                  },
                };
              }
            }
          }
        }

        // Finish — guard ensures we only process finish_reason once even if
        // multiple chunks arrive with finish_reason set (some providers do this)
        if (choice.finish_reason && !hasProcessedFinishReason) {
          hasProcessedFinishReason = true;

          // Close any open content blocks
          if (hasEmittedThinkingStart) {
            yield {
              type: "content_block_stop",
              index: contentBlockIndex,
            };
            hasEmittedThinkingStart = false;
          }
          if (hasEmittedContentStart) {
            yield {
              type: "content_block_stop",
              index: contentBlockIndex,
            };
            hasEmittedContentStart = false;
          }
          // Close active tool calls
          for (const [, tc] of activeToolCalls) {
            yield { type: "content_block_stop", index: tc.index };
          }

          const stopReason =
            choice.finish_reason === "tool_calls"
              ? "tool_use"
              : choice.finish_reason === "length"
              ? "max_tokens"
              : "end_turn";
          lastStopReason = stopReason;

          yield {
            type: "message_delta",
            delta: { stop_reason: stopReason, stop_sequence: null },
            ...(chunkUsage ? { usage: chunkUsage } : {}),
          };
          if (chunkUsage) {
            hasEmittedFinalUsage = true;
          }
        }
      }

      if (
        !hasEmittedFinalUsage &&
        chunkUsage &&
        (chunk.choices?.length ?? 0) === 0
      ) {
        yield {
          type: "message_delta",
          delta: { stop_reason: lastStopReason, stop_sequence: null },
          usage: chunkUsage,
        };
        hasEmittedFinalUsage = true;
      }
    }
  }

  // Close any dangling blocks if the upstream closed the stream cleanly
  // without sending an explicit finish_reason chunk.
  if (!hasProcessedFinishReason) {
    if (hasEmittedThinkingStart) {
      yield { type: "content_block_stop", index: contentBlockIndex };
      contentBlockIndex++;
    }
    if (hasEmittedContentStart) {
      yield { type: "content_block_stop", index: contentBlockIndex };
      contentBlockIndex++;
    }
    for (const [, tc] of activeToolCalls) {
      yield { type: "content_block_stop", index: tc.index };
    }
    yield {
      type: "message_delta",
      delta: {
        stop_reason: activeToolCalls.size > 0 ? "tool_use" : "end_turn",
        stop_sequence: null,
      },
      ...(latestUsage ? { usage: latestUsage } : {}),
    };
  }

  yield { type: "message_stop" };
}

type BufferedAssistantMessage = {
  id: string;
  model: string;
  content: Array<Record<string, unknown>>;
  stop_reason: string;
  usage: AnthropicUsage;
};

/**
 * Some OpenAI-compatible vision gateways start an image stream but never
 * close it. Keep text-only turns streaming, but translate buffered vision
 * responses back into the event shape the agent loop already consumes.
 */
async function* bufferedMessageToAnthropic(
  message: BufferedAssistantMessage,
): AsyncGenerator<AnthropicStreamEvent> {
  let contentBlockIndex = 0;
  const hasToolUse = message.content.some((block) => block.type === "tool_use");

  yield {
    type: "message_start",
    message: {
      id: message.id,
      type: "message",
      role: "assistant",
      content: [],
      model: message.model,
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    },
  };

  for (const block of message.content) {
    if (block.type === "thinking" && typeof block.thinking === "string") {
      const index = contentBlockIndex++;
      yield {
        type: "content_block_start",
        index,
        content_block: { type: "thinking", thinking: "", signature: "" },
      };
      if (block.thinking) {
        yield {
          type: "content_block_delta",
          index,
          delta: { type: "thinking_delta", thinking: block.thinking },
        };
      }
      yield { type: "content_block_stop", index };
      continue;
    }

    if (block.type === "text" && typeof block.text === "string") {
      const index = contentBlockIndex++;
      yield {
        type: "content_block_start",
        index,
        content_block: { type: "text", text: "" },
      };
      if (block.text) {
        yield {
          type: "content_block_delta",
          index,
          delta: { type: "text_delta", text: block.text },
        };
      }
      yield { type: "content_block_stop", index };
      continue;
    }

    if (block.type === "tool_use") {
      const index = contentBlockIndex++;
      const id = typeof block.id === "string" ? block.id : `call_${makeMessageId()}`;
      const name = typeof block.name === "string" ? block.name : "unknown";
      const input = JSON.stringify(block.input ?? {});
      yield {
        type: "content_block_start",
        index,
        content_block: {
          type: "tool_use",
          id,
          name,
          input: {},
        },
      };
      yield {
        type: "content_block_delta",
        index,
        delta: { type: "input_json_delta", partial_json: input },
      };
      yield { type: "content_block_stop", index };
    }
  }

  yield {
    type: "message_delta",
    delta: {
      stop_reason: hasToolUse ? "tool_use" : message.stop_reason,
      stop_sequence: null,
    },
    usage: message.usage,
  };
  yield { type: "message_stop" };
}

function containsImageContent(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsImageContent);
  if (!value || typeof value !== "object") return false;

  const record = value as Record<string, unknown>;
  if (record.type === "image") return true;
  return containsImageContent(record.content) || containsImageContent(record.message);
}

function errorText(value: unknown): string {
  if (value instanceof Error) return value.message;
  return typeof value === "string" ? value : "";
}

/** User-cancelled aborts must not be retried. Timeouts and network drops should. */
function isOpenAIUserAbort(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted && /timed out/i.test(errorText(signal.reason))) return false;
  if (signal?.aborted) return true;
  if (/timed out/i.test(errorText(error))) return false;
  return error instanceof Error && error.name === "AbortError";
}

function throwOpenAICompatibleHttpError(response: Response, errorBody: string): never {
  let parsed: unknown;
  try {
    parsed = JSON.parse(errorBody);
  } catch {
    parsed = undefined;
  }
  const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  const nested =
    record?.error && typeof record.error === "object"
      ? (record.error as Record<string, unknown>)
      : record;
  const display = `OpenAI-compatible API error ${response.status}: ${errorBody}`;
  throw new APIError(
    response.status,
    { ...(nested ?? {}), message: display } as object,
    display,
    response.headers,
  );
}

// ---------------------------------------------------------------------------
// The shim client — duck-types as Anthropic SDK
// ---------------------------------------------------------------------------

class OpenAIShimStream {
  private generator: AsyncGenerator<AnthropicStreamEvent>;
  private cleanup: () => void;
  // The controller property is checked by maximo.ts to distinguish streams from error messages
  controller: AbortController;

  constructor(
    generator: AsyncGenerator<AnthropicStreamEvent>,
    requestController: AbortController,
    cleanup: () => void,
  ) {
    this.generator = generator;
    this.controller = requestController;
    this.cleanup = cleanup;
  }

  async *[Symbol.asyncIterator]() {
    try {
      yield* this.generator;
    } finally {
      this.cleanup();
    }
  }
}

class OpenAIShimMessages {
  private defaultHeaders: Record<string, string>;
  private timeout?: number;

  constructor(defaultHeaders: Record<string, string>, timeout?: number) {
    this.defaultHeaders = defaultHeaders;
    this.timeout = timeout;
  }

  create(
    params: ShimCreateParams,
    options?: { signal?: AbortSignal; headers?: Record<string, string> }
  ) {
    const self = this;

    const promise = (async () => {
      // A5: `provider:model` goes to that provider's endpoint, with its key.
      const qualified = resolveProviderQualifiedModel(params.model);
      const request: ShimRequest = qualified
        ? {
            ...resolveProviderRequest({
              model: qualified.model,
              baseUrl: qualified.endpoint.baseUrl,
            }),
            transport: "chat_completions",
            apiKey: qualified.endpoint.apiKey ?? "",
          }
        : resolveProviderRequest({ model: params.model });
      const requestControl = createRequestControl(options?.signal, self.timeout);
      const bufferVisionResponse =
        params.stream === true &&
        request.transport === "chat_completions" &&
        !supportsStreamingVision(request.baseUrl) &&
        containsImageContent(params.messages);
      const requestParams = bufferVisionResponse
        ? { ...params, stream: false }
        : params;

      try {
        const response = await self._doRequest(request, requestParams, {
          ...options,
          signal: requestControl.signal,
        });

        if (params.stream) {
          if (bufferVisionResponse) {
            const data = await response.json();
            const message = self._convertNonStreamingResponse(
              data,
              request.resolvedModel,
            ) as BufferedAssistantMessage;
            return new OpenAIShimStream(
              bufferedMessageToAnthropic(message),
              requestControl.controller,
              requestControl.dispose,
            );
          }
          return new OpenAIShimStream(
            request.transport === "codex_responses"
              ? codexStreamToAnthropic(response, request.resolvedModel)
              : openaiStreamToAnthropic(response, request.resolvedModel),
            requestControl.controller,
            requestControl.dispose,
          );
        }

        let data;
        if (request.transport === "codex_responses") {
          data = await collectCodexCompletedResponse(response);
          return convertCodexResponseToAnthropicMessage(
            data,
            request.resolvedModel,
          );
        }

        data = await response.json();
        return self._convertNonStreamingResponse(data, request.resolvedModel);
      } catch (error) {
        requestControl.dispose();
        throw error;
      } finally {
        // Streaming requests transfer ownership of cleanup to OpenAIShimStream.
        // Calling dispose here is harmless and ensures non-streaming requests
        // never retain their timeout/listener resources.
        if (!params.stream) requestControl.dispose();
      }
    })();

    (promise as unknown as Record<string, unknown>).withResponse = async () => {
      const data = await promise;
      return {
        data,
        response: new Response(),
        request_id: makeMessageId(),
      };
    };

    return promise;
  }

  private async _doRequest(
    request: ShimRequest,
    params: ShimCreateParams,
    options?: { signal?: AbortSignal; headers?: Record<string, string> }
  ): Promise<Response> {
    if (request.transport === "codex_responses") {
      const credentials = resolveCodexApiCredentials();
      if (!credentials.apiKey) {
        const authHint = credentials.authPath
          ? ` or place a Codex auth.json at ${credentials.authPath}`
          : "";
        throw new Error(
          `Codex auth is required for ${request.requestedModel}. Set CODEX_API_KEY${authHint}.`
        );
      }
      if (!credentials.accountId) {
        throw new Error(
          "Codex auth is missing chatgpt_account_id. Re-login with the Codex CLI or set CHATGPT_ACCOUNT_ID/CODEX_ACCOUNT_ID."
        );
      }

      return performCodexRequest({
        request,
        credentials,
        params,
        defaultHeaders: {
          ...this.defaultHeaders,
          ...(options?.headers ?? {}),
        },
        signal: options?.signal,
      });
    }

    return this._doOpenAIRequest(request, params, options);
  }

  private async _doOpenAIRequest(
    request: ShimRequest,
    params: ShimCreateParams,
    options?: { signal?: AbortSignal; headers?: Record<string, string> }
  ): Promise<Response> {
    const openaiMessages = convertMessages(
      params.messages as Array<{
        role: string;
        message?: { role?: string; content?: unknown };
        content?: unknown;
      }>,
      params.system,
      { echoReasoning: supportsReasoningContentEcho(request.resolvedModel) }
    );

    const body: Record<string, unknown> = {
      model: request.resolvedModel,
      messages: openaiMessages,
      max_tokens: params.max_tokens,
      stream: params.stream ?? false,
    };

    if (params.stream) {
      body.stream_options = { include_usage: true };
    }

    if (params.temperature !== undefined) body.temperature = params.temperature;
    if (params.top_p !== undefined) body.top_p = params.top_p;
    const outputConfig =
      params.output_config &&
      typeof params.output_config === "object" &&
      !Array.isArray(params.output_config)
        ? (params.output_config as Record<string, unknown>)
        : undefined;
    if (typeof outputConfig?.effort === "string" && outputConfig.effort) {
      body.reasoning_effort = outputConfig.effort;
    } else {
      const effort = defaultReasoningEffortFor(request.resolvedModel);
      if (effort) body.reasoning_effort = effort;
    }
    const cacheKey = promptCacheKeyFor(request.resolvedModel);
    if (cacheKey) body.prompt_cache_key = cacheKey;

    if (params.tools && params.tools.length > 0) {
      const converted = convertTools(
        params.tools as Array<{
          name: string;
          description?: string;
          input_schema?: Record<string, unknown>;
        }>,
        keepsOptionalParams(request.resolvedModel)
      );
      if (converted.length > 0) {
        body.tools = converted;
        if (params.tool_choice) {
          const tc = params.tool_choice as { type?: string; name?: string };
          if (tc.type === "auto") {
            body.tool_choice = "auto";
          } else if (tc.type === "tool" && tc.name) {
            body.tool_choice = {
              type: "function",
              function: { name: tc.name },
            };
          } else if (tc.type === "any") {
            body.tool_choice = "required";
          } else if (tc.type === "none") {
            body.tool_choice = "none";
          }
        }
      }
    }

    // A5: a named provider gets no headers meant for the main endpoint
    // (its sign-in, custom headers or session id), only its own key below.
    const headers: Record<string, string> =
      request.apiKey !== undefined
        ? {
            "Content-Type": "application/json",
            ...(this.defaultHeaders["User-Agent"]
              ? { "User-Agent": this.defaultHeaders["User-Agent"] }
              : {}),
          }
        : {
            "Content-Type": "application/json",
            ...this.defaultHeaders,
            ...(options?.headers ?? {}),
          };

    // A named provider uses its own key (possibly none), never the main one.
    const apiKey =
      request.apiKey !== undefined
        ? request.apiKey
        : process.env.OPENAI_API_KEY ?? "";
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    if (/openrouter\.ai\/api\/v1/i.test(request.baseUrl)) {
      headers["HTTP-Referer"] = "https://maximoai.co";
      headers["X-OpenRouter-Title"] = "Maximo Syntax";
    }

    let response: Response;
    try {
      response = await fetch(`${request.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: options?.signal,
      });
    } catch (error) {
      if (isOpenAIUserAbort(error, options?.signal)) throw error;
      if (error instanceof APIError) throw error;
      throw new APIConnectionError({
        message: error instanceof Error ? error.message : "fetch failed",
        cause: error instanceof Error ? error : undefined,
      });
    }

    if (!response.ok) {
      const errorBody = await response.text().catch(() => "unknown error");
      throwOpenAICompatibleHttpError(response, errorBody);
    }

    return response;
  }

  private _convertNonStreamingResponse(
    data: {
      id?: string;
      model?: string;
      choices?: Array<{
        message?: {
          role?: string;
          content?: string | null;
          reasoning?: string | null;
          reasoning_content?: string | null;
          thought?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
        finish_reason?: string;
      }>;
      usage?: OpenAICompatibleUsage;
    },
    model: string
  ) {
    const choice = data.choices?.[0];
    const content: Array<Record<string, unknown>> = [];

    const reasoningText =
      (typeof choice?.message?.reasoning === "string" && choice.message.reasoning) ||
      (typeof choice?.message?.reasoning_content === "string" && choice.message.reasoning_content) ||
      (typeof choice?.message?.thought === "string" && choice.message.thought) ||
      "";
    if (reasoningText) {
      content.push({ type: "thinking", thinking: reasoningText, signature: "" });
    }

    if (choice?.message?.content) {
      content.push({ type: "text", text: choice.message.content });
    }

    if (choice?.message?.tool_calls) {
      for (const tc of choice.message.tool_calls) {
        let input: unknown;
        try {
          input = JSON.parse(tc.function.arguments);
        } catch {
          input = { raw: tc.function.arguments };
        }
        content.push({
          type: "tool_use",
          id: tc.id,
          name: tc.function.name,
          input,
        });
      }
    }

    const stopReason =
      choice?.finish_reason === "tool_calls"
        ? "tool_use"
        : choice?.finish_reason === "length"
        ? "max_tokens"
        : "end_turn";

    return {
      id: data.id ?? makeMessageId(),
      type: "message",
      role: "assistant",
      content,
      model: data.model ?? model,
      stop_reason: stopReason,
      stop_sequence: null,
      usage: anthropicUsageFromOpenAI(data.usage),
    };
  }
}

class OpenAIShimBeta {
  messages: OpenAIShimMessages;

  constructor(defaultHeaders: Record<string, string>, timeout?: number) {
    this.messages = new OpenAIShimMessages(defaultHeaders, timeout);
  }
}

type RequestControl = {
  signal: AbortSignal;
  controller: AbortController;
  dispose: () => void;
};

/**
 * Gives OpenAI-compatible requests the same bounded lifetime as the native
 * Anthropic client. The signal remains active while an SSE body is being read,
 * not just while response headers are being fetched.
 */
function createRequestControl(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): RequestControl {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  let onParentAbort: (() => void) | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    if (parentSignal && onParentAbort) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  };

  const abort = (reason?: unknown) => {
    if (!controller.signal.aborted) controller.abort(reason);
    dispose();
  };

  controller.signal.addEventListener("abort", dispose, { once: true });

  if (parentSignal) {
    onParentAbort = () => abort(parentSignal.reason);
    if (parentSignal.aborted) {
      abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  if (
    !controller.signal.aborted &&
    timeoutMs !== undefined &&
    Number.isFinite(timeoutMs) &&
    timeoutMs > 0
  ) {
    timer = setTimeout(() => {
      abort(new Error(`OpenAI-compatible request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  }

  return { signal: controller.signal, controller, dispose };
}

/** A resolved request, with the key of a named provider (A5) when there is one. */
type ShimRequest = ReturnType<typeof resolveProviderRequest> & {
  apiKey?: string;
};

export function createOpenAIShimClient(options: {
  defaultHeaders?: Record<string, string>;
  maxRetries?: number;
  timeout?: number;
}): unknown {
  // When Gemini provider is active, map Gemini env vars to OpenAI-compatible ones
  // so the existing providerConfig.ts infrastructure picks them up correctly.
  if (
    process.env.MAXIMO_SYNTAX_USE_GEMINI === "1" ||
    process.env.MAXIMO_SYNTAX_USE_GEMINI === "true"
  ) {
    process.env.OPENAI_BASE_URL ??=
      process.env.GEMINI_BASE_URL ??
      "https://generativelanguage.googleapis.com/v1beta/openai";
    process.env.OPENAI_API_KEY ??=
      process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? "";
    if (process.env.GEMINI_MODEL && !process.env.OPENAI_MODEL) {
      process.env.OPENAI_MODEL = process.env.GEMINI_MODEL;
    }
  }

  const beta = new OpenAIShimBeta(
    {
      ...(options.defaultHeaders ?? {}),
    },
    options.timeout,
  );

  return {
    beta,
    messages: beta.messages,
  };
}
