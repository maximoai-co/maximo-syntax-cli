import type { AnthropicUsage } from './codexShim.js'

/**
 * OpenAI-compatible usage, turned into Anthropic usage with each token
 * counted once.
 *
 * OpenAI's `prompt_tokens` (Chat Completions) and `input_tokens` (Responses)
 * already include the tokens served from the prompt cache. Some gateways
 * (OpenRouter with Anthropic models) also include the tokens written to it.
 * Anthropic's `input_tokens` is only the fresh part, with
 * `cache_read_input_tokens` and `cache_creation_input_tokens` beside it.
 *
 * The shims used to copy `prompt_tokens` into `input_tokens` and write 0 for
 * both cache fields. Every turn looked uncached, and the cached tokens were
 * counted as fresh input. So the cost shown, and the context the turn
 * reported, were off whenever the cache hit.
 */

type Count = number | null | undefined

export type OpenAICompatibleUsage = {
  prompt_tokens?: Count
  completion_tokens?: Count
  total_tokens?: Count
  /** Responses API spelling of prompt_tokens and completion_tokens. */
  input_tokens?: Count
  output_tokens?: Count
  prompt_tokens_details?: {
    cached_tokens?: Count
    /** OpenRouter: tokens written to the cache by this request. */
    cache_write_tokens?: Count
  } | null
  input_tokens_details?: {
    cached_tokens?: Count
    cache_write_tokens?: Count
  } | null
  /** DeepSeek's spelling of cached prompt tokens. */
  prompt_cache_hit_tokens?: Count
  /** Gateways that pass Anthropic's own fields through. */
  cache_read_input_tokens?: Count
  cache_creation_input_tokens?: Count
}

const count = (value: Count): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0

export function anthropicUsageFromOpenAI(
  usage: OpenAICompatibleUsage | null | undefined,
): AnthropicUsage {
  const prompt = count(usage?.prompt_tokens ?? usage?.input_tokens)
  const cached = Math.max(
    count(usage?.prompt_tokens_details?.cached_tokens),
    count(usage?.input_tokens_details?.cached_tokens),
    count(usage?.prompt_cache_hit_tokens),
    count(usage?.cache_read_input_tokens),
  )
  const written = Math.max(
    count(usage?.prompt_tokens_details?.cache_write_tokens),
    count(usage?.input_tokens_details?.cache_write_tokens),
    count(usage?.cache_creation_input_tokens),
  )
  // The prompt total holds the cache, so neither part can exceed what is left of it.
  const cacheRead = Math.min(cached, prompt)
  const cacheWrite = Math.min(written, prompt - cacheRead)
  return {
    input_tokens: prompt - cacheRead - cacheWrite,
    output_tokens: count(usage?.completion_tokens ?? usage?.output_tokens),
    cache_creation_input_tokens: cacheWrite,
    cache_read_input_tokens: cacheRead,
  }
}
