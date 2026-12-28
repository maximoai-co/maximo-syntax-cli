/**
 * Spin Guard — detects repetitive read/inspect tool loops within a single turn
 * and injects a concise steering reminder before the model burns dozens of
 * redundant steps re-reading the same files.
 *
 * Pure per-turn state: edits/writes reset counters for modified files so normal
 * edit-test-read cycles never trigger false positives.
 */

export type SpinToolCall = {
  name: string
  input?: Record<string, unknown> | null
}

export type SpinDecision = {
  level: 'soft' | 'firm'
  reminder: string
  repeatedTarget?: string
  repeatCount: number
  recentRepeats: number
}

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const BASH_WRITE_HINT = /(?:^|[;&|]\s*)(?:cat\s*>|tee\s+|sed\s+-i|mv\s+|cp\s+|rm\s+|touch\s+|mkdir\s+|git\s+(?:add|commit|checkout|reset|apply)|python3?\s+.*open\([^)]*['"][wa])|[^2]>>?\s*\S/i
const BASH_FILE_PATH_RE = /(?:\/[A-Za-z0-9._-]+){2,}(?:\.[A-Za-z0-9_-]+)?/g
const WRAP_UP_RE =
  /\b(?:i have (?:everything|all|most|the full|enough)|got the full picture|everything is verified|all evidence is in|wrapping up|one (?:last|final) (?:quick )?(?:check|probe|pass|read)|last pass|writing (?:up )?the (?:report|findings|final))\b/i

function cleanPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** Extract stable inspection target keys for a tool call, or [] if not an inspect call. */
export function extractInspectTargets(call: SpinToolCall): string[] {
  const input = (call.input && typeof call.input === 'object' ? call.input : {}) as Record<string, unknown>
  if (call.name === 'Read') {
    const p = cleanPath(input.file_path ?? input.path ?? input.notebook_path)
    return p ? [`file:${p}`] : []
  }
  if (call.name === 'Grep') {
    const p = cleanPath(input.path)
    const pat = typeof input.pattern === 'string' ? input.pattern.trim().slice(0, 80) : ''
    if (p) return [`grep:${p}:${pat}`]
    return pat ? [`grep:${pat}`] : []
  }
  if (call.name === 'Glob') {
    const pat = typeof input.pattern === 'string' ? input.pattern.trim() : ''
    const p = cleanPath(input.path) ?? ''
    return pat ? [`glob:${p}:${pat}`] : []
  }
  if (call.name === 'WebFetch') {
    const u = cleanPath(input.url)
    return u ? [`url:${u}`] : []
  }
  if (call.name === 'WebSearch') {
    const q = cleanPath(input.query)
    return q ? [`search:${q.toLowerCase()}`] : []
  }
  if (call.name === 'Bash' || call.name === 'PowerShell') {
    const cmd = typeof input.command === 'string' ? input.command.trim() : ''
    if (!cmd || BASH_WRITE_HINT.test(cmd)) return []
    const paths = Array.from(new Set(cmd.match(BASH_FILE_PATH_RE) ?? []))
      .filter(p => !p.startsWith('/dev/') && !p.startsWith('/bin/') && !p.startsWith('/usr/'))
      .slice(0, 4)
    if (paths.length > 0) {
      return paths.map(p => `file:${p}`)
    }
    const norm = cmd.replace(/\s+/g, ' ').slice(0, 120)
    return norm ? [`cmd:${norm}`] : []
  }
  return []
}

/** Extract paths modified by a write/edit tool call so subsequent reads start fresh. */
function extractModifiedPaths(call: SpinToolCall): string[] {
  const input = (call.input && typeof call.input === 'object' ? call.input : {}) as Record<string, unknown>
  if (WRITE_TOOLS.has(call.name)) {
    const p = cleanPath(input.file_path ?? input.path ?? input.notebook_path)
    return p ? [p] : []
  }
  if ((call.name === 'Bash' || call.name === 'PowerShell') && typeof input.command === 'string' && BASH_WRITE_HINT.test(input.command)) {
    return Array.from(new Set(input.command.match(BASH_FILE_PATH_RE) ?? []))
  }
  return []
}

function formatTarget(key: string): string {
  const colon = key.indexOf(':')
  const raw = colon >= 0 ? key.slice(colon + 1) : key
  return raw.length > 90 ? `${raw.slice(0, 87)}...` : raw
}

export class TurnSpinGuard {
  private readonly counts = new Map<string, number>()
  private readonly recentIsRepeat: boolean[] = []
  private wrapUpToolRounds = 0
  private rounds = 0
  private nudgesSent = 0
  private lastNudgeRound = -10

  /**
   * Observe one assistant tool round (its tool calls + optional assistant text).
   * Returns a steering reminder when the turn is visibly looping.
   */
  observeRound(calls: SpinToolCall[], assistantText = ''): SpinDecision | null {
    if (calls.length === 0) return null
    this.rounds += 1

    let topTarget: string | undefined
    let topCount = 0
    let anyWrite = false

    for (const call of calls) {
      const modified = extractModifiedPaths(call)
      if (modified.length > 0) {
        anyWrite = true
        for (const p of modified) {
          this.counts.delete(`file:${p}`)
          for (const key of Array.from(this.counts.keys())) {
            if (key.startsWith(`grep:${p}:`)) this.counts.delete(key)
          }
        }
        continue
      }

      if (!READ_TOOLS.has(call.name) && call.name !== 'Bash' && call.name !== 'PowerShell') {
        continue
      }

      const targets = extractInspectTargets(call)
      let callRepeated = false
      for (const target of targets) {
        const next = (this.counts.get(target) ?? 0) + 1
        this.counts.set(target, next)
        if (next >= 2) callRepeated = true
        if (next > topCount) {
          topCount = next
          topTarget = target
        }
      }
      if (targets.length > 0) {
        this.recentIsRepeat.push(callRepeated)
        if (this.recentIsRepeat.length > 16) this.recentIsRepeat.shift()
      }
    }

    if (!anyWrite && assistantText && WRAP_UP_RE.test(assistantText)) {
      this.wrapUpToolRounds += 1
    }

    if (this.nudgesSent >= 2) return null
    // Space nudges by at least 3 tool rounds so the model has room to wrap up.
    if (this.rounds - this.lastNudgeRound < 3) return null

    const recent12 = this.recentIsRepeat.slice(-12)
    const recentRepeats = recent12.filter(Boolean).length

    const triggerFirm =
      this.nudgesSent === 1 &&
      (topCount >= 5 || recentRepeats >= 7 || this.wrapUpToolRounds >= 4)

    const triggerSoft =
      this.nudgesSent === 0 &&
      (topCount >= 3 || recentRepeats >= 5 || this.wrapUpToolRounds >= 3)

    if (!triggerSoft && !triggerFirm) return null

    this.nudgesSent += 1
    this.lastNudgeRound = this.rounds
    const targetLabel = topTarget ? formatTarget(topTarget) : undefined

    if (triggerFirm) {
      return {
        level: 'firm',
        repeatedTarget: targetLabel,
        repeatCount: topCount,
        recentRepeats,
        reminder:
          `Stop re-reading and re-checking files (${targetLabel ? `${targetLabel} checked ${topCount} times` : `${recentRepeats} repeated inspections in recent steps`}). ` +
          `Do not run another exploratory read or verification command unless a required write/edit failed. ` +
          `Synthesize the evidence you already have and deliver your complete final answer now.`,
      }
    }

    return {
      level: 'soft',
      repeatedTarget: targetLabel,
      repeatCount: topCount,
      recentRepeats,
      reminder:
        targetLabel && topCount >= 3
          ? `Loop check: you have already inspected "${targetLabel}" ${topCount} times in this turn without it changing. ` +
            `Do not keep re-reading files you already saw — use what you have and move straight to writing the output or final answer.`
          : `Loop check: several recent steps repeated earlier inspections or "final check" passes. ` +
            `Stop gathering extra checks and finish writing the final answer from the evidence you already have.`,
    }
  }
}
