import { CLAUDE_OPUS_4_6_CONFIG } from '../model/configs.js'
import { getMainLoopModel } from '../model/model.js'
import { getAPIProvider } from '../model/providers.js'

// When the user has never set teammateDefaultModel in /config, new teammates
// use this. On OpenAI-compatible endpoints (Maximo, OpenRouter, Ollama...) and
// Gemini, teammates use the session's own model: the old fixed fallbacks
// (gpt-4o, an expired Gemini preview) often don't exist on those endpoints.
// Bedrock/Vertex/Foundry keep their provider-specific Opus id.
export function getHardcodedTeammateModelFallback(): string {
  const provider = getAPIProvider()
  if (provider === 'openai' || provider === 'gemini') {
    return getMainLoopModel()
  }
  return CLAUDE_OPUS_4_6_CONFIG[provider]
}
