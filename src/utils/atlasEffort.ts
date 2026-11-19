/**
 * Maximo Syntax 0.2.0: the reasoning effort Maximo Atlas models use when the
 * user has not picked one (/effort, --effort or settings always win).
 *
 * Atlas takes low, medium, high, xhigh and max. It reasons at "high" when
 * none is sent, and Maximo serves "medium" as "high" too, so only "low" thinks
 * less; xhigh and max think more. In the live suite "low" wrote 53%
 * fewer output tokens (most output is hidden reasoning), cost 29% less and
 * passed every task, so it is the default, ahead of the catalog's own default.
 *
 * MAXIMO_SYNTAX_ATLAS_EFFORT=low|medium|high|xhigh|max changes it; any other value
 * leaves the choice to the model catalog.
 */
export type AtlasEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

const LEVELS: readonly AtlasEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export function atlasDefaultEffort(model: string): AtlasEffort | undefined {
  if (!/^maximo-atlas/i.test(model)) return undefined
  const v = (process.env.MAXIMO_SYNTAX_ATLAS_EFFORT ?? 'low').trim().toLowerCase()
  return (LEVELS as readonly string[]).includes(v) ? (v as AtlasEffort) : undefined
}
