/**
 * Turns a page snapshot into the text the model sees, and diffs it against the
 * previous one so an action costs a few lines instead of a whole page.
 */
import type { PageSnapshot } from './pageScripts.js'

export const FULL_PAGE_MARKER = 'Page: ' // Lean Context keys on this prefix.

export type Budget = { maxRefs: number; maxTextChars: number }
export const LEAN_BUDGET: Budget = { maxRefs: 250, maxTextChars: 6_000 } // ≈2.5K tokens at most
export const FULL_BUDGET: Budget = { maxRefs: 1_500, maxTextChars: 60_000 }

export type Outline = {
  title: string
  url: string
  lines: string[]
  above: number
  below: number
  scrollNote: string
}

/** Pick the part of the page to show: all of it if it fits, else from the scroll position down. */
export function buildOutline(s: PageSnapshot, budget: Budget): Outline {
  const items = s.items
  const cost = (from: number) => {
    let refs = 0
    let chars = 0
    let i = from
    for (; i < items.length; i++) {
      const it = items[i]!
      if (it.kind === 'ref') {
        if (refs >= budget.maxRefs) break
        refs++
      } else {
        if (chars + it.line.length > budget.maxTextChars) break
        chars += it.line.length
      }
    }
    return i
  }
  let start = 0
  let end = cost(0)
  if (end < items.length && s.scrollY > 0) {
    const top = s.scrollY - s.viewportHeight * 0.25
    const idx = items.findIndex(it => it.y >= top)
    if (idx > 0) {
      start = idx
      end = cost(idx)
    }
  }
  const screens = s.viewportHeight > 0 ? s.pageHeight / s.viewportHeight : 1
  const scrollNote =
    screens > 1.15
      ? `scroll ${Math.round((s.scrollY / Math.max(1, s.pageHeight - s.viewportHeight)) * 100)}% of ${screens.toFixed(1)} screens`
      : ''
  return {
    title: s.title || '(untitled)',
    url: s.url,
    lines: items.slice(start, end).map(i => i.line),
    above: start,
    below: items.length - end,
    scrollNote,
  }
}

function footer(o: Outline): string {
  const parts: string[] = []
  if (o.above) parts.push(`${o.above} items above (scroll up)`)
  if (o.below) parts.push(`${o.below} items below (scroll down, or snapshot with full: true)`)
  return parts.length ? `… ${parts.join('; ')}` : ''
}

export function renderFull(o: Outline, notes: string[] = []): string {
  const head = `${FULL_PAGE_MARKER}${o.title} — ${o.url}${o.scrollNote ? ` (${o.scrollNote})` : ''}`
  const body = o.lines.length ? o.lines.join('\n') : '(empty page)'
  return [head, ...notes, body, footer(o)].filter(Boolean).join('\n')
}

const refOfLine = (line: string) => /^(?:#+ )?(e\d+) /.exec(line)?.[1] ?? null

/**
 * A diff of `next` against `prev`, or null when a full page reads better
 * (navigation, or most of the page changed).
 */
export function renderDiff(prev: Outline, next: Outline, notes: string[] = []): string | null {
  if (prev.url.split('#')[0] !== next.url.split('#')[0]) return null
  const prevByRef = new Map<string, string>()
  const prevCount = new Map<string, number>()
  for (const l of prev.lines) {
    const r = refOfLine(l)
    if (r) prevByRef.set(r, l)
    prevCount.set(l, (prevCount.get(l) ?? 0) + 1)
  }
  const out: string[] = []
  let added = 0
  let changed = 0
  let unchanged = 0
  const seenRefs = new Set<string>()
  for (const l of next.lines) {
    const left = prevCount.get(l) ?? 0
    if (left > 0) {
      prevCount.set(l, left - 1)
      unchanged++
      const r = refOfLine(l)
      if (r) seenRefs.add(r)
      continue
    }
    const r = refOfLine(l)
    if (r && prevByRef.has(r)) {
      seenRefs.add(r)
      const old = prevByRef.get(r)!
      prevCount.set(old, Math.max(0, (prevCount.get(old) ?? 0) - 1))
      out.push(`~ ${l}`)
      changed++
    } else {
      out.push(`+ ${l}`)
      added++
    }
  }
  const removedLines: string[] = []
  for (const [l, n] of prevCount) {
    if (n <= 0) continue
    const r = refOfLine(l)
    if (r && seenRefs.has(r)) continue
    for (let i = 0; i < n; i++) removedLines.push(`- ${l}`)
  }
  const removed = removedLines.length
  const total = added + changed + removed
  if (total > Math.max(12, (next.lines.length + prev.lines.length) * 0.35)) return null
  const where = `${next.title} — ${next.url}${next.scrollNote ? ` (${next.scrollNote})` : ''}`
  if (total === 0) {
    return [`No visible change on ${where}.`, ...notes, footer(next)].filter(Boolean).join('\n')
  }
  const counts = [added && `${added} added`, changed && `${changed} changed`, removed && `${removed} removed`, `${unchanged} unchanged`]
    .filter(Boolean)
    .join(', ')
  return [`Changes on ${where}: ${counts}`, ...notes, ...out, ...removedLines.slice(0, 40), removed > 40 ? `- … ${removed - 40} more removed` : '', footer(next)]
    .filter(Boolean)
    .join('\n')
}
