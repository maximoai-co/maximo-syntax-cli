/**
 * Compatibility boundary for the Messages protocol used by the query loop.
 * Runtime exports preserve SDK error identity across cloud adapters. Other
 * transports translate to the same block and stream types without loading a
 * separate SDK for each caller.
 */
export {
  default,
  Anthropic as MessagesClient,
  APIError,
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  AuthenticationError,
  NotFoundError,
  type ClientOptions,
} from "@anthropic-ai/sdk";
export type { Stream } from "@anthropic-ai/sdk/streaming.mjs";
export type {
  Base64ImageSource,
  ContentBlock,
  ContentBlockParam,
  ImageBlockParam,
  MessageParam,
  RedactedThinkingBlock,
  RedactedThinkingBlockParam,
  TextBlockParam,
  ThinkingBlock,
  ThinkingBlockParam,
  ToolResultBlockParam,
  ToolUseBlock,
  ToolUseBlockParam,
} from "@anthropic-ai/sdk/resources/index.mjs";
export type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaImageBlockParam,
  BetaJSONOutputFormat,
  BetaMessage,
  BetaMessageDeltaUsage,
  BetaMessageParam,
  BetaMessageStreamParams,
  BetaOutputConfig,
  BetaRawMessageStreamEvent,
  BetaRedactedThinkingBlock,
  BetaRequestDocumentBlock,
  BetaStopReason,
  BetaThinkingBlock,
  BetaTool,
  BetaToolChoiceAuto,
  BetaToolChoiceTool,
  BetaToolResultBlockParam,
  BetaToolUnion,
  BetaToolUseBlock,
  BetaUsage,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
