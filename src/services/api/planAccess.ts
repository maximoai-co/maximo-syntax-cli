import { getGlobalConfig, saveGlobalConfig } from '../../utils/config.js'
import { planLimitFromError } from './planLimit.js'

/**
 * A Maximo account on the Free plan with no API credits can use the Atlas
 * models only. `maximoFreeModel` in the config holds the Atlas model such an
 * account starts with, and is absent for everyone else, so nobody's first
 * message is refused because of a model they never chose.
 */
export const MAXIMO_STARTER_MODEL = 'maximo-pandora-3.9-nano'
const NEWEST_ATLAS = 'maximo-atlas-1.6'

const ATLAS = /^maximo-atlas-(\d+)\.(\d+)$/

/** The newest Atlas among these model ids. */
export function newestAtlas(ids: readonly string[]): string {
  const found = ids
    .map(id => ({ id, version: ATLAS.exec(id) }))
    .filter(item => item.version)
    .map(item => ({ id: item.id, rank: Number(item.version![1]) * 1000 + Number(item.version![2]) }))
    .sort((a, b) => b.rank - a.rank)
  return found[0]?.id ?? NEWEST_ATLAS
}

/** The model a Maximo account starts with when the person has not chosen one. */
export function maximoDefaultModel(): string {
  return getGlobalConfig().maximoFreeModel || MAXIMO_STARTER_MODEL
}

/** What a usage answer says about the account. Undefined when it says nothing. */
export function isAtlasOnly(usage: unknown): boolean | undefined {
  const data = (usage as { data?: { plan?: unknown; credits?: { payAsYouGo?: unknown } } } | null)?.data
  if (typeof data?.plan !== 'string' || typeof data.credits?.payAsYouGo !== 'boolean') return undefined
  return data.plan === 'free' && !data.credits.payAsYouGo
}

/** Keeps the answer for the next start, and for the rest of this session. */
export function rememberAtlasOnly(atlasOnly: boolean, models: readonly string[] = []): void {
  const before = getGlobalConfig().maximoFreeModel
  const next = atlasOnly ? newestAtlas(models.length || !before ? models : [before]) : undefined
  if (before !== next) saveGlobalConfig(current => ({ ...current, maximoFreeModel: next }))
  // Sign-in puts the starter model here itself. A model the person set stays.
  const current = process.env.OPENAI_MODEL
  if (current && (current === MAXIMO_STARTER_MODEL || current === before)) {
    process.env.OPENAI_MODEL = next ?? MAXIMO_STARTER_MODEL
  }
}

/** True when the API refused a model because the account covers Atlas only. */
export function needsPlanForModel(error: unknown): boolean {
  const limit = planLimitFromError(error)
  return limit?.code === 'plan_required'
}
