/**
 * A5: name a provider with the model, as `provider:model`.
 *
 * An agent (or a per-call model) can say `ollama:qwen2.5-coder` or
 * `maximo:maximo-atlas-1.2` to use a different OpenAI-compatible endpoint
 * than the main session. Built-in names: maximo, ollama, openrouter, gemini.
 * More can be added in settings:
 *
 *   "modelProviders": {
 *     "work": { "baseURL": "https://llm.example.com/v1", "apiKeyEnv": "WORK_LLM_KEY" }
 *   }
 *
 * The prefix only counts when it names a known provider, so model ids that
 * contain a colon themselves (`qwen2.5:7b`, Bedrock's `...-v1:0`) are left
 * alone. Keys are read from environment variables, never stored here.
 */
import { getGlobalConfig } from '../config.js'
import { getInitialSettings } from '../settings/settings.js'

export type ModelProviderConfig = {
  baseURL: string
  /** Name of the environment variable that holds the API key (optional). */
  apiKeyEnv?: string
}

export type ModelEndpoint = {
  name: string
  baseUrl: string
  apiKey?: string
}

const NAME_RE = /^[a-z][a-z0-9_-]*$/i

function env(name: string): string | undefined {
  const v = process.env[name]?.trim()
  return v ? v : undefined
}

function maximoKey(): string | undefined {
  const fromEnv = env('MAXIMO_API_KEY')
  if (fromEnv) return fromEnv
  try {
    const cfg = getGlobalConfig()
    // The saved key belongs to Maximo only when the saved endpoint is Maximo's.
    if (cfg.maximoApiKey && (!cfg.openAIBaseUrl || cfg.openAIBaseUrl.includes('maximoai.co'))) {
      return cfg.maximoApiKey
    }
  } catch {
    // Config unavailable (tests, early start).
  }
  return undefined
}

const BUILT_IN: Record<string, () => ModelEndpoint> = {
  maximo: () => ({
    name: 'maximo',
    baseUrl: env('MAXIMO_BASE_URL') ?? 'https://api.maximoai.co/v1',
    apiKey: maximoKey(),
  }),
  ollama: () => ({
    name: 'ollama',
    baseUrl: env('OLLAMA_BASE_URL') ?? 'http://localhost:11434/v1',
    apiKey: env('OLLAMA_API_KEY'),
  }),
  openrouter: () => ({
    name: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: env('OPENROUTER_API_KEY'),
  }),
  gemini: () => ({
    name: 'gemini',
    baseUrl: env('GEMINI_BASE_URL') ?? 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: env('GEMINI_API_KEY') ?? env('GOOGLE_API_KEY'),
  }),
}

function configuredProviders(): Record<string, ModelProviderConfig> {
  try {
    const raw = (getInitialSettings() as { modelProviders?: Record<string, ModelProviderConfig> }).modelProviders
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function findConfigured(name: string): ModelProviderConfig | undefined {
  const all = configuredProviders()
  const key = Object.keys(all).find(k => k.toLowerCase() === name.toLowerCase())
  const cfg = key ? all[key] : undefined
  return cfg && typeof cfg.baseURL === 'string' && cfg.baseURL.trim() ? cfg : undefined
}

/** The endpoint for a provider name, or undefined when the name is unknown. */
export function getModelEndpoint(name: string): ModelEndpoint | undefined {
  if (!NAME_RE.test(name)) return undefined
  const cfg = findConfigured(name)
  if (cfg) {
    return {
      name: name.toLowerCase(),
      baseUrl: cfg.baseURL.trim().replace(/\/+$/, ''),
      apiKey: cfg.apiKeyEnv ? env(cfg.apiKeyEnv) : undefined,
    }
  }
  const builtIn = BUILT_IN[name.toLowerCase()]
  return builtIn ? builtIn() : undefined
}

export function listModelProviderNames(): string[] {
  return [...new Set([...Object.keys(BUILT_IN), ...Object.keys(configuredProviders()).map(k => k.toLowerCase())])]
}

/** Splits `provider:model` when the prefix is a known provider. */
export function splitProviderModel(spec: string | undefined): { provider: string; model: string } | undefined {
  if (!spec) return undefined
  const trimmed = spec.trim()
  const i = trimmed.indexOf(':')
  if (i <= 0) return undefined
  const provider = trimmed.slice(0, i)
  const model = trimmed.slice(i + 1).trim()
  if (!model || !NAME_RE.test(provider)) return undefined
  if (!findConfigured(provider) && !BUILT_IN[provider.toLowerCase()]) return undefined
  return { provider: provider.toLowerCase(), model }
}

export function isProviderQualifiedModel(spec: string | undefined): boolean {
  return splitProviderModel(spec) !== undefined
}

/** Endpoint and bare model for a `provider:model` string. */
export function resolveProviderQualifiedModel(
  spec: string | undefined,
): { endpoint: ModelEndpoint; model: string } | undefined {
  const split = splitProviderModel(spec)
  if (!split) return undefined
  const endpoint = getModelEndpoint(split.provider)
  return endpoint ? { endpoint, model: split.model } : undefined
}
