/**
 * Where optional telemetry and remote flags may go.
 *
 * Both are off unless the user points them at a server of their choosing.
 * Nothing here ever falls back to an Anthropic address, and no request made
 * with these settings carries the user's sign-in token or API key.
 *
 *   MAXIMO_SYNTAX_TELEMETRY_ENDPOINT  full URL that receives usage event batches
 *   MAXIMO_SYNTAX_METRICS_ENDPOINT    full URL that receives usage metric batches
 *   MAXIMO_SYNTAX_FLAGS_URL           base URL of a GrowthBook-compatible flag server
 *   MAXIMO_SYNTAX_FLAGS_CLIENT_KEY    client key for that flag server
 *
 * These can be set in the shell or in the `env` block of settings.json.
 * DISABLE_TELEMETRY and MAXIMO_SYNTAX_DISABLE_NONESSENTIAL_TRAFFIC still win.
 */

import { isTelemetryDisabled } from '../../utils/privacyLevel.js'

function httpUrl(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

/** The URL usage events go to, or null when telemetry is off. */
export function getTelemetryEndpoint(): string | null {
  if (isTelemetryDisabled()) return null
  return httpUrl(process.env.MAXIMO_SYNTAX_TELEMETRY_ENDPOINT)
}

/** The URL usage metrics (tokens, cost, sessions) go to, or null when off. */
export function getMetricsEndpoint(): string | null {
  if (isTelemetryDisabled()) return null
  return httpUrl(process.env.MAXIMO_SYNTAX_METRICS_ENDPOINT)
}

/** The flag server to ask, or null when flags stay local. */
export function getRemoteFlagsConfig(): { baseUrl: string; clientKey: string } | null {
  if (isTelemetryDisabled()) return null
  const baseUrl = httpUrl(
    process.env.MAXIMO_SYNTAX_FLAGS_URL ?? process.env.MAXIMO_SYNTAX_GB_BASE_URL,
  )
  const clientKey = process.env.MAXIMO_SYNTAX_FLAGS_CLIENT_KEY?.trim()
  if (!baseUrl || !clientKey) return null
  return { baseUrl: baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`, clientKey }
}

/** Parsed MAXIMO_SYNTAX_FLAG_OVERRIDES, or null when unset or not a JSON object. */
export function getFlagOverridesFromEnv(): Record<string, unknown> | null {
  const raw = process.env.MAXIMO_SYNTAX_FLAG_OVERRIDES
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}
