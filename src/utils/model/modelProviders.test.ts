import { afterEach, describe, expect, test } from 'bun:test'
import {
  getModelEndpoint,
  isProviderQualifiedModel,
  resolveProviderQualifiedModel,
  splitProviderModel,
} from './modelProviders.js'

const saved = { ...process.env }
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
  Object.assign(process.env, saved)
})

describe('A5: provider:model', () => {
  test('a known provider prefix splits on the first colon only', () => {
    expect(splitProviderModel('ollama:qwen2.5:7b')).toEqual({ provider: 'ollama', model: 'qwen2.5:7b' })
    expect(splitProviderModel('Maximo:maximo-atlas')).toEqual({ provider: 'maximo', model: 'maximo-atlas' })
  })

  test('model ids with their own colon are left alone', () => {
    expect(splitProviderModel('qwen2.5:7b')).toBeUndefined()
    expect(splitProviderModel('us.anthropic.claude-sonnet-4-v1:0')).toBeUndefined()
    expect(splitProviderModel('sonnet')).toBeUndefined()
    expect(splitProviderModel('ollama:')).toBeUndefined()
    expect(splitProviderModel(':model')).toBeUndefined()
    expect(isProviderQualifiedModel(undefined)).toBe(false)
  })

  test('built-in endpoints read their base URL and key from the environment', () => {
    process.env.OLLAMA_BASE_URL = 'http://box:11434/v1'
    delete process.env.OLLAMA_API_KEY
    expect(getModelEndpoint('ollama')).toEqual({ name: 'ollama', baseUrl: 'http://box:11434/v1', apiKey: undefined })
    process.env.OPENROUTER_API_KEY = 'or-key'
    expect(resolveProviderQualifiedModel('openrouter:x/y')).toEqual({
      endpoint: { name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'or-key' },
      model: 'x/y',
    })
    delete process.env.GEMINI_API_KEY
    process.env.GOOGLE_API_KEY = 'g-key'
    expect(getModelEndpoint('gemini')?.apiKey).toBe('g-key')
  })

  test('the maximo endpoint uses MAXIMO_API_KEY, never the main OpenAI key', () => {
    process.env.OPENAI_API_KEY = 'main-key'
    process.env.MAXIMO_API_KEY = 'mx-key'
    expect(getModelEndpoint('maximo')?.apiKey).toBe('mx-key')
    expect(getModelEndpoint('maximo')?.baseUrl).toBe('https://api.maximoai.co/v1')
  })

  test('unknown names are not providers', () => {
    expect(getModelEndpoint('nope')).toBeUndefined()
    expect(getModelEndpoint('bad name')).toBeUndefined()
  })
})
