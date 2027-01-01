/**
 * A plan's limit, as the Maximo API tells it. Unlike a short rate limit this
 * lasts for hours, so the request is not tried again and the person reads the
 * server's own sentence: which limit it is, when it starts again and what they
 * can do until then.
 */
export type PlanLimit = { code: string; message: string; resetsAt?: string }

const PLAN_LIMIT_TYPE = 'plan_limit_reached'
/** The API says this before it looks at the plan: no plan and no credits. */
const NO_CREDITS_TYPE = 'insufficient_credits'

/** Reads the limit from a parsed error body (`{ error: {...} }` or the error itself). */
export function planLimitFromBody(body: unknown): PlanLimit | undefined {
  if (!body || typeof body !== 'object') return undefined
  const outer = body as Record<string, unknown>
  const error = (outer.error && typeof outer.error === 'object' ? outer.error : outer) as Record<string, unknown>
  const noCredits = error.type === NO_CREDITS_TYPE
  if (error.type !== PLAN_LIMIT_TYPE && !noCredits) return undefined
  const message = typeof error.detail === 'string' ? error.detail : error.message
  if (typeof message !== 'string' || !message.trim()) return undefined
  return {
    code: noCredits ? 'plan_required' : typeof error.code === 'string' ? error.code : 'limit',
    message: message.trim(),
    ...(typeof error.resets_at === 'string' ? { resetsAt: error.resets_at } : {}),
  }
}

/** Reads the limit from a thrown API error, whichever adapter threw it. */
export function planLimitFromError(error: unknown): PlanLimit | undefined {
  if (!error || typeof error !== 'object') return undefined
  return planLimitFromBody((error as { error?: unknown }).error)
}
