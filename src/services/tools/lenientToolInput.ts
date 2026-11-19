/**
 * Maximo Syntax 0.2.0: tolerate placeholder values for parameters the model
 * left unset.
 *
 * Some OpenAI-compatible models fill parameters they don't use with `null`,
 * the string "null", or "" (`Read({pages: null})`, Browser's
 * `direction: "null"`), even more so when a schema lists every parameter as
 * required (see normalizeSchemaForOpenAI). Zod rejects those for an optional
 * field, and each rejection cost a full round trip: in the live benchmark
 * 0.1.52 lost requests this way on most tasks, and one 0.2.0 run gave up on
 * Browser after two rejected calls.
 *
 * If the input fails validation, parse it again with top-level nulls dropped,
 * "", "null" and "undefined" dropped from the fields the schema rejected, and a
 * missing dash restored on flag names ("i" → "-i"); repeat once for issues the
 * first clean-up uncovers. The cleaned input is used only if it passes. Inputs
 * that were valid, or that are wrong for another reason, are untouched.
 */
type SafeParser = { safeParse(input: unknown): { success: boolean } }

const PLACEHOLDERS = new Set(['', 'null', 'undefined'])

function rejectedKeys(result: unknown): Set<string> {
  const issues = (result as { error?: { issues?: Array<{ path?: unknown[] }> } }).error?.issues ?? []
  return new Set(
    issues.map((issue) => issue.path?.[0]).filter((k): k is string => typeof k === 'string'),
  )
}

export function safeParseToolInput<S extends SafeParser>(
  schema: S,
  input: unknown,
): ReturnType<S['safeParse']> {
  const first = schema.safeParse(input) as ReturnType<S['safeParse']>
  if (first.success || !input || typeof input !== 'object' || Array.isArray(input)) {
    return first
  }
  // Flag-style names (Grep's "-i", "-n", "-A"): models sometimes drop the dash.
  const shape = (schema as { shape?: Record<string, unknown> }).shape
  let current = input as Record<string, unknown>
  let result: unknown = first
  for (let pass = 0; pass < 2; pass++) {
    const rejected = rejectedKeys(result)
    let changed = false
    const cleaned: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(current)) {
      // A placeholder string only counts as "unset" for a field the schema
      // rejected (an enum like Browser's direction). Elsewhere it is kept.
      if (value === null || (typeof value === 'string' && PLACEHOLDERS.has(value.trim().toLowerCase()) && rejected.has(key))) {
        changed = true
        continue
      }
      if (shape && !(key in shape) && `-${key}` in shape && !(`-${key}` in cleaned)) {
        cleaned[`-${key}`] = value
        changed = true
        continue
      }
      cleaned[key] = value
    }
    if (!changed) break
    const next = schema.safeParse(cleaned) as ReturnType<S['safeParse']>
    if (next.success) return next
    current = cleaned
    result = next
  }
  return first
}
