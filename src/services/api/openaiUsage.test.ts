import { expect, test } from 'bun:test'
import { anthropicUsageFromOpenAI } from './openaiUsage.js'

test('Chat Completions: the cached part of prompt_tokens becomes cache reads', () => {
  expect(
    anthropicUsageFromOpenAI({
      prompt_tokens: 1_000,
      completion_tokens: 45,
      prompt_tokens_details: { cached_tokens: 800 },
    }),
  ).toEqual({
    input_tokens: 200,
    output_tokens: 45,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 800,
  })
})

test('OpenRouter cache writes come out of prompt_tokens too', () => {
  expect(
    anthropicUsageFromOpenAI({
      prompt_tokens: 1_000,
      completion_tokens: 10,
      prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 300 },
    }),
  ).toEqual({
    input_tokens: 100,
    output_tokens: 10,
    cache_creation_input_tokens: 300,
    cache_read_input_tokens: 600,
  })
})

test('Responses API: input_tokens and input_tokens_details.cached_tokens', () => {
  expect(
    anthropicUsageFromOpenAI({
      input_tokens: 12,
      output_tokens: 4,
      input_tokens_details: { cached_tokens: 8 },
    }),
  ).toEqual({
    input_tokens: 4,
    output_tokens: 4,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 8,
  })
})

test("DeepSeek's prompt_cache_hit_tokens", () => {
  expect(
    anthropicUsageFromOpenAI({ prompt_tokens: 500, completion_tokens: 3, prompt_cache_hit_tokens: 384 }),
  ).toMatchObject({ input_tokens: 116, cache_read_input_tokens: 384 })
})

test('no cache reported: everything is fresh input, as before', () => {
  expect(anthropicUsageFromOpenAI({ prompt_tokens: 123, completion_tokens: 45 })).toEqual({
    input_tokens: 123,
    output_tokens: 45,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  })
  expect(anthropicUsageFromOpenAI(undefined)).toEqual({
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  })
})

test('a cache count larger than the prompt never makes input negative', () => {
  expect(
    anthropicUsageFromOpenAI({
      prompt_tokens: 100,
      completion_tokens: 1,
      prompt_tokens_details: { cached_tokens: 150, cache_write_tokens: 20 },
    }),
  ).toEqual({
    input_tokens: 0,
    output_tokens: 1,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 100,
  })
})
