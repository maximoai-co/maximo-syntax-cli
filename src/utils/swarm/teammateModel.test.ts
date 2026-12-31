import { afterEach, describe, expect, test } from 'bun:test'
import { getHardcodedTeammateModelFallback } from './teammateModel.js'

const saved = { ...process.env }
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
  Object.assign(process.env, saved)
})

describe('A5: teammate fallback model', () => {
  test('on an OpenAI-compatible endpoint, teammates use the session model, not gpt-4o', () => {
    process.env.MAXIMO_SYNTAX_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'maximo-atlas-test'
    expect(getHardcodedTeammateModelFallback()).toBe('maximo-atlas-test')
  })

  test('on Gemini, teammates use the configured Gemini model, not an old preview', () => {
    delete process.env.MAXIMO_SYNTAX_USE_OPENAI
    process.env.MAXIMO_SYNTAX_USE_GEMINI = '1'
    process.env.GEMINI_MODEL = 'gemini-test-model'
    expect(getHardcodedTeammateModelFallback()).toBe('gemini-test-model')
  })
})
