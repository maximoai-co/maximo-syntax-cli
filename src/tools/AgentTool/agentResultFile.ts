/**
 * A6: hand long sub-agent results back as a file.
 *
 * A report longer than the threshold (default 20,000 characters) is saved in
 * the session's temp folder, and the parent gets its start, its end and the
 * file's path instead of the whole text. That keeps the parent's context small
 * and nothing is cut off; the parent reads the file when it needs the rest.
 * The folder is one the Read tool may always open.
 *
 * Setting: `agentResultFileThreshold` (characters, 0 turns this off).
 * Environment: MAXIMO_SYNTAX_AGENT_RESULT_FILE_THRESHOLD (wins over the setting).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSessionId } from '../../bootstrap/state.js'
import { logForDebugging } from '../../utils/debug.js'
import { getProjectTempDir } from '../../utils/permissions/filesystem.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

export const DEFAULT_RESULT_FILE_THRESHOLD = 20_000
const HEAD_CHARS = 2_000
const TAIL_CHARS = 1_000

export function resolveResultFileThreshold(
  settings: { agentResultFileThreshold?: unknown },
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.MAXIMO_SYNTAX_AGENT_RESULT_FILE_THRESHOLD?.trim()
  if (raw) {
    const n = Number(raw)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  }
  const s = settings.agentResultFileThreshold
  if (typeof s === 'number' && Number.isFinite(s) && s >= 0) return Math.floor(s)
  return DEFAULT_RESULT_FILE_THRESHOLD
}

export function getResultFileThreshold(): number {
  let settings: { agentResultFileThreshold?: unknown } = {}
  try {
    settings = getInitialSettings() as typeof settings
  } catch {
    // Settings unavailable: use the default.
  }
  return resolveResultFileThreshold(settings)
}

export function getAgentResultsDir(): string {
  return join(getProjectTempDir(), getSessionId(), 'agent-results')
}

/** Cuts at a line break near `at` when there is one, so lines stay whole. */
function cutNear(text: string, at: number, fromEnd: boolean): number {
  const window = 200
  if (fromEnd) {
    const nl = text.indexOf('\n', at)
    return nl !== -1 && nl - at <= window ? nl + 1 : at
  }
  const nl = text.lastIndexOf('\n', at)
  return nl !== -1 && at - nl <= window ? nl : at
}

/** The start and end of a long text, with what was left out in between. */
export function excerptLongText(text: string, path: string): string {
  const headEnd = cutNear(text, HEAD_CHARS, false)
  const tailStart = cutNear(text, text.length - TAIL_CHARS, true)
  const omitted = tailStart - headEnd
  return [
    text.slice(0, headEnd).trimEnd(),
    '',
    `[... ${omitted.toLocaleString('en-US')} characters left out. The full report (${text.length.toLocaleString('en-US')} characters) is saved at ${path}. Read that file for the rest before relying on this summary.]`,
    '',
    text.slice(tailStart).trimStart(),
  ].join('\n')
}

export type HandedBack = { text: string; resultFile?: string; resultChars?: number }

/**
 * Returns the text to give the parent. When the text is over the threshold,
 * saves the whole of it and returns an excerpt with the file's path. If the
 * file can't be written, the full text is returned unchanged.
 */
export function handBackLongText(
  text: string,
  agentId: string,
  threshold: number = getResultFileThreshold(),
  dir: string = getAgentResultsDir(),
): HandedBack {
  if (threshold <= 0 || text.length <= threshold) return { text }
  const safeId = agentId.replace(/[^A-Za-z0-9_-]/g, '_') || 'agent'
  const path = join(dir, `${safeId}.md`)
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(path, text, 'utf8')
  } catch (e) {
    logForDebugging(`[A6] could not save the result of ${agentId}: ${e}`)
    return { text }
  }
  return { text: excerptLongText(text, path), resultFile: path, resultChars: text.length }
}
