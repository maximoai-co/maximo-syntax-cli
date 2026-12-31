/**
 * Where optional telemetry may go, and flag overrides for one run.
 *
 * Telemetry is off unless the user points it at a server of their choosing.
 * Nothing here ever falls back to an Anthropic address, and no request made
 * with these settings carries the user's sign-in token or API key.
 *
 *   MAXIMO_SYNTAX_TELEMETRY_ENDPOINT  full URL that receives usage event batches
 *   MAXIMO_SYNTAX_METRICS_ENDPOINT    full URL that receives usage metric batches
 *   MAXIMO_SYNTAX_FLAG_OVERRIDES      JSON object of flag values for this run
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
