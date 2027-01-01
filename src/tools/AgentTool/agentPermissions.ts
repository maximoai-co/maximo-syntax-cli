/**
 * A3: a sub-agent never gets more power than the agent that started it.
 *
 * An agent file may ask for a permissionMode. It can narrow the parent's
 * mode (for example a read-only `plan` agent under `default`) but never
 * widen it: an agent asking for `bypassPermissions` while the parent is in
 * `default` runs in `default`. When the parent is already in acceptEdits,
 * auto or bypassPermissions, the parent's mode applies, as before.
 */
import type { PermissionMode } from '../../types/permissions.js'

/** How much a mode lets run without the user saying yes (higher = more). */
const MODE_POWER: Record<string, number> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  bubble: 2,
  acceptEdits: 3,
  auto: 4,
  bypassPermissions: 5,
}

const PARENT_WINS = new Set<string>(['bypassPermissions', 'acceptEdits', 'auto'])

export function effectiveAgentPermissionMode(
  parentMode: PermissionMode,
  requested: PermissionMode | undefined,
): PermissionMode {
  if (!requested) return parentMode
  if (PARENT_WINS.has(parentMode)) return parentMode
  const want = MODE_POWER[requested]
  const have = MODE_POWER[parentMode]
  if (want === undefined || have === undefined) return parentMode
  return want <= have ? requested : parentMode
}

/** True when the agent asked for more than its parent allows. */
export function isPermissionModeCapped(
  parentMode: PermissionMode,
  requested: PermissionMode | undefined,
): boolean {
  return (
    requested !== undefined &&
    !PARENT_WINS.has(parentMode) &&
    effectiveAgentPermissionMode(parentMode, requested) !== requested
  )
}

/**
 * The rule before A3, kept for in-process teammates (the user picks their
 * mode): the agent's mode applies unless the parent is in acceptEdits, auto
 * or bypassPermissions.
 */
export function uncappedAgentPermissionMode(
  parentMode: PermissionMode,
  requested: PermissionMode | undefined,
): PermissionMode {
  if (!requested || PARENT_WINS.has(parentMode)) return parentMode
  return requested
}
