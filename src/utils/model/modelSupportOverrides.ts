import memoize from 'lodash-es/memoize.js'
import { getEnv } from '../envAliases.js'
import { getAPIProvider } from './providers.js'

export type ModelCapabilityOverride =
  | 'effort'
  | 'max_effort'
  | 'thinking'
  | 'adaptive_thinking'
  | 'interleaved_thinking'

const TIERS = [
  {
    modelEnvVar: 'MAXIMO_SYNTAX_DEFAULT_OPUS_MODEL',
    capabilitiesEnvVar: 'MAXIMO_SYNTAX_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES',
  },
  {
    modelEnvVar: 'MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL',
    capabilitiesEnvVar: 'MAXIMO_SYNTAX_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES',
  },
  {
    modelEnvVar: 'MAXIMO_SYNTAX_DEFAULT_HAIKU_MODEL',
    capabilitiesEnvVar: 'MAXIMO_SYNTAX_DEFAULT_HAIKU_MODEL_SUPPORTED_CAPABILITIES',
  },
] as const

/**
 * Check whether a 3p model capability override is set for a model that matches one of
 * the pinned MAXIMO_SYNTAX_DEFAULT_*_MODEL env vars (older names ANTHROPIC_DEFAULT_*_MODEL).
 */
export const get3PModelCapabilityOverride = memoize(
  (model: string, capability: ModelCapabilityOverride): boolean | undefined => {
    if (getAPIProvider() === 'firstParty') {
      return undefined
    }
    const m = model.toLowerCase()
    for (const tier of TIERS) {
      const pinned = getEnv(tier.modelEnvVar)
      const capabilities = getEnv(tier.capabilitiesEnvVar)
      if (!pinned || capabilities === undefined) continue
      if (m !== pinned.toLowerCase()) continue
      return capabilities
        .toLowerCase()
        .split(',')
        .map(s => s.trim())
        .includes(capability)
    }
    return undefined
  },
  (model, capability) => `${model.toLowerCase()}:${capability}`,
)
