/**
 * Runtime feature flags, answered locally.
 *
 * X5: these used to come from Anthropic's GrowthBook server, then from an
 * optional GrowthBook-compatible server. Every flag now reads its recorded
 * value in localFlagDefaults.ts, or the default its caller passes when the
 * flag isn't recorded. MAXIMO_SYNTAX_FLAG_OVERRIDES (a JSON object) changes
 * a value for one run; old tengu_* keys are accepted as maximo_* names.
 *
 * The function names are kept from the GrowthBook client so the ~130 call
 * sites read the same; none of them makes a network request.
 */
import { logForDebugging } from '../../utils/debug.js'
import { LOCAL_FLAG_DEFAULTS } from './localFlagDefaults.js'
import { getFlagOverridesFromEnv } from './telemetrySettings.js'

/** Attributes describing the user, kept for the optional event logger. */
export type FlagUserAttributes = Record<string, unknown>

function localFlagValue<T>(feature: string, defaultValue: T): T {
  return Object.prototype.hasOwnProperty.call(LOCAL_FLAG_DEFAULTS, feature)
    ? (LOCAL_FLAG_DEFAULTS[feature] as T)
    : defaultValue
}

let envOverrides: Record<string, unknown> | null = null
let envOverridesParsed = false

function getEnvOverrides(): Record<string, unknown> | null {
  if (!envOverridesParsed) {
    envOverridesParsed = true
    const raw = getFlagOverridesFromEnv()
    if (raw) {
      envOverrides = {}
      for (const [key, value] of Object.entries(raw)) {
        envOverrides[key.replace(/^tengu_/, 'maximo_')] = value
      }
      logForDebugging(
        `Flags: overrides for ${Object.keys(envOverrides).join(', ')}`,
      )
    }
  }
  return envOverrides
}

function resolve<T>(feature: string, defaultValue: T): T {
  const overrides = getEnvOverrides()
  if (overrides && feature in overrides) {
    return overrides[feature] as T
  }
  return localFlagValue(feature, defaultValue)
}

/** True when MAXIMO_SYNTAX_FLAG_OVERRIDES sets this flag. */
export function hasGrowthBookEnvOverride(feature: string): boolean {
  const overrides = getEnvOverrides()
  return overrides !== null && feature in overrides
}

/**
 * Flags never change during a run, so a listener is never called. Kept so
 * code that rebuilds on a flag change still compiles and unsubscribes.
 */
export function onGrowthBookRefresh(_listener: () => void): () => void {
  return () => {}
}

/** Nothing to start: flags are local. */
export async function initializeGrowthBook(): Promise<null> {
  return null
}

/** Nothing to refresh after sign-in or sign-out. */
export function refreshGrowthBookAfterAuthChange(): void {}

/** Re-reads the override variable (used by tests). */
export function resetGrowthBook(): void {
  envOverrides = null
  envOverridesParsed = false
}

export function getFeatureValue_CACHED_MAY_BE_STALE<T>(
  feature: string,
  defaultValue: T,
): T {
  return resolve(feature, defaultValue)
}

export async function getFeatureValue_DEPRECATED<T>(
  feature: string,
  defaultValue: T,
): Promise<T> {
  return resolve(feature, defaultValue)
}

export function getFeatureValue_CACHED_WITH_REFRESH<T>(
  feature: string,
  defaultValue: T,
  _refreshIntervalMs: number,
): T {
  return resolve(feature, defaultValue)
}

export function checkStatsigFeatureGate_CACHED_MAY_BE_STALE(
  gate: string,
): boolean {
  return Boolean(resolve(gate, false))
}

export async function checkSecurityRestrictionGate(
  gate: string,
): Promise<boolean> {
  return Boolean(resolve(gate, false))
}

export async function checkGate_CACHED_OR_BLOCKING(
  gate: string,
): Promise<boolean> {
  return Boolean(resolve(gate, false))
}

export async function getDynamicConfig_BLOCKS_ON_INIT<T>(
  configName: string,
  defaultValue: T,
): Promise<T> {
  return resolve(configName, defaultValue)
}

export function getDynamicConfig_CACHED_MAY_BE_STALE<T>(
  configName: string,
  defaultValue: T,
): T {
  return resolve(configName, defaultValue)
}
