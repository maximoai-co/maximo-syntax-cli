/**
 * Lean Context — observation masking for long agent runs (Maximo Syntax 0.2.0).
 *
 * Tool output dominates an agent's context: file reads, command dumps, page
 * snapshots. Most of it is only useful for a few steps. JetBrains' "The
 * Complexity Trap" (arXiv 2508.21433) found that replacing old observations
 * with short placeholders halves cost while matching or beating LLM
 * summarisation; Codex, Grok Build and Prime Agent all trim stale output too.
 *
 * What gets masked:
 *  - superseded output, always: an older page snapshot once a newer one
 *    exists, an older read of a file that was read again or changed since,
 *    and an older run of the exact same shell command;
 *  - bulky output that has fallen behind the most recent `keepRecent` results.
 *
 * Masking is cache-aware. Providers bill a cached prefix at a fraction of the
 * input price (Atlas 1.5: $0.03 vs $0.20 per M), and every change to old
 * messages invalidates the cache from that point on. So masks are applied in
 * batches, only once enough tokens are waiting, and a masked result stays
 * masked for the rest of the session, which keeps every later prefix stable.
 *
 * The model is never left guessing: each placeholder names the call and says
 * how to get the output back, and a masked file read is dropped from the read
 * dedup cache so re-reading returns the full file again.
 */
import type { ToolUseContext } from '../../Tool.js'
import type { Message } from '../../types/message.js'
import { isEnvDefinedFalsy } from '../../utils/envUtils.js'
import { logForDebugging } from '../../utils/debug.js'
import { getContextWindowForModel } from '../../utils/context.js'
import { getMainLoopModel } from '../../utils/model/model.js'

export type LeanContextConfig = {
  enabled: boolean
  /** Most recent maskable results always kept verbatim. */
  keepRecent: number
  /** Results smaller than this (tokens) are never masked by age. */
  minTokens: number
  /** Tokens that must be waiting before a batch is applied. */
  batchTokens: number
  /**
   * Context size (tokens) below which results are never masked by age. Under
   * it the saving is a fraction of a cent of cached input, while a result the
   * model still needed costs a whole round trip to fetch again (live: Atlas
   * re-ran a search whose output had just been cleared).
   */
  minContextTokens: number
  /**
   * (fresh input price - cached price) / cached price. Masking rewrites
   * history, so everything after the first masked result is re-sent
   * uncached once; it only pays when the tokens saved over the requests
   * still to come outweigh that. ~6 for Atlas 1.5 ($0.20 vs $0.03 per M) and
   * most cached providers; 0 = the provider has no prompt cache, always mask.
   */
  cacheRatio: number
  /** Past this many tokens of conversation, mask whatever the economics say. */
  hardTokens: number
}

export const LEAN_CONTEXT_DEFAULTS: LeanContextConfig = {
  enabled: true,
  keepRecent: 12,
  minTokens: 350,
  batchTokens: 4_500,
  minContextTokens: 72_000,
  cacheRatio: 6,
  hardTokens: 100_000,
}

/**
 * Large-window models (>=500K context, e.g. 1M models) should not evict recent
 * research/file reads at 48K-64K: keeping only 6 results when a report draws on
 * 10+ files causes LRU re-read thrashing and breaks prompt caching.
 */
export const LEAN_CONTEXT_LARGE_WINDOW_DEFAULTS: LeanContextConfig = {
  enabled: true,
  keepRecent: 24,
  minTokens: 500,
  batchTokens: 8_000,
  minContextTokens: 160_000,
  cacheRatio: 6,
  hardTokens: 240_000,
}

export function getLeanContextConfig(model?: string): LeanContextConfig {
  const env = process.env
  const num = (v: string | undefined, d: number) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : d
  }
  const activeModel = model || getMainLoopModel()
  const contextWindow = activeModel ? getContextWindowForModel(activeModel) : 0
  const base =
    contextWindow >= 500_000
      ? LEAN_CONTEXT_LARGE_WINDOW_DEFAULTS
      : LEAN_CONTEXT_DEFAULTS
  return {
    enabled: !isEnvDefinedFalsy(env.MAXIMO_SYNTAX_LEAN_CONTEXT),
    keepRecent: Math.max(1, num(env.MAXIMO_SYNTAX_LEAN_KEEP_RECENT, base.keepRecent)),
    minTokens: num(env.MAXIMO_SYNTAX_LEAN_MIN_TOKENS, base.minTokens),
    batchTokens: num(env.MAXIMO_SYNTAX_LEAN_BATCH_TOKENS, base.batchTokens),
    minContextTokens: num(env.MAXIMO_SYNTAX_LEAN_MIN_CONTEXT_TOKENS, base.minContextTokens),
    cacheRatio: num(env.MAXIMO_SYNTAX_LEAN_CACHE_RATIO, base.cacheRatio),
    hardTokens: num(env.MAXIMO_SYNTAX_LEAN_HARD_TOKENS, base.hardTokens),
  }
}

/** Tools whose output is an observation that can be fetched again. */
const MASKABLE_TOOLS = new Set([
  'Read',
  'Bash',
  'PowerShell',
  'Grep',
  'Glob',
  'WebFetch',
  'WebSearch',
  'LSP',
  'Code',
  'Browser',
  'TaskOutput',
])

/** Output that steers the agent (instructions, answers, reports) is kept. */
const NEVER_MASK = new Set([
  'Skill',
  'ToolSearch',
  'AskUserQuestion',
  'Agent',
  'TodoWrite',
  'EnterPlanMode',
  'ExitPlanMode',
  'Learn',
])

const PLACEHOLDER_PREFIX = '[Lean Context:'

export function isLeanPlaceholder(content: unknown): boolean {
  return typeof content === 'string' && content.startsWith(PLACEHOLDER_PREFIX)
}

type ToolUseInfo = {
  id: string
  name: string
  input: Record<string, unknown>
  order: number
}

type ResultInfo = {
  id: string
  tokens: number
  isError: boolean
  /** First characters of the result text (tells a full page from a diff). */
  head: string
}

/** Session-wide decisions: once masked, a result stays masked (stable prefix). */
const masked = new Map<string, string>()
let totalSaved = 0

export function resetLeanContextState(): void {
  masked.clear()
  totalSaved = 0
}

export function getLeanContextStats(): { masked: number; tokensSaved: number } {
  return { masked: masked.size, tokensSaved: totalSaved }
}

function estimateTokens(content: unknown): number {
  if (typeof content === 'string') return Math.ceil(content.length / 4)
  if (!Array.isArray(content)) return 0
  let n = 0
  for (const block of content as Array<Record<string, unknown>>) {
    if (block?.type === 'text' && typeof block.text === 'string') n += Math.ceil(block.text.length / 4)
    else if (block?.type === 'image') n += 1_500
    else if (block?.type === 'tool_reference') n += 5
    else n += Math.ceil(JSON.stringify(block ?? '').length / 4)
  }
  return n
}

function isMaskableTool(name: string): boolean {
  if (NEVER_MASK.has(name)) return false
  if (MASKABLE_TOOLS.has(name)) return true
  // MCP tools (mcp__server__tool) return observations too: pages, inboxes, files.
  return name.startsWith('mcp__')
}

const BROWSER_PAGE_ACTIONS = ['snapshot', 'open', 'click', 'type', 'select', 'press', 'scroll', 'back', 'wait', 'tabs']

/** A call whose output describes the current page (full or as a diff). */
const isSnapshotCall = (u: ToolUseInfo) =>
  /(^|__)browser_snapshot$/.test(u.name) ||
  (u.name === 'Browser' && BROWSER_PAGE_ACTIONS.includes(String(u.input.action ?? ''))) ||
  /(^|__)(browser_navigate|playwright_browser_snapshot|take_snapshot)$/.test(u.name)

/**
 * The built-in Browser tool answers actions with a diff against the last
 * snapshot, so only its full pages (text starting "Page: ") replace earlier
 * page output; a diff never hides the snapshot it is a diff of.
 */
export const BROWSER_FULL_PAGE_MARKER = 'Page: '

function firstText(content: unknown): string {
  if (typeof content === 'string') return content.slice(0, 16)
  if (Array.isArray(content)) {
    for (const b of content as Array<Record<string, unknown>>) {
      if (b?.type === 'text' && typeof b.text === 'string') return b.text.slice(0, 16)
    }
  }
  return ''
}

const filePathOf = (u: ToolUseInfo): string | null => {
  const p = u.input.file_path ?? u.input.path ?? u.input.notebook_path
  return typeof p === 'string' && p ? p : null
}

function describeCall(u: ToolUseInfo): string {
  const pick = (k: string) => (typeof u.input[k] === 'string' ? (u.input[k] as string) : '')
  let arg =
    filePathOf(u) ??
    (pick('command') || pick('pattern') || pick('url') || pick('query') || pick('action') || pick('code').split('\n')[0] || '')
  arg = arg.replace(/\s+/g, ' ').trim()
  if (arg.length > 90) arg = `${arg.slice(0, 87)}...`
  return arg ? `${u.name}(${arg})` : u.name
}

function placeholder(u: ToolUseInfo, tokens: number, reason: 'superseded' | 'aged'): string {
  const call = describeCall(u)
  if (reason === 'superseded') {
    return `${PLACEHOLDER_PREFIX} output of ${call} (~${tokens} tokens) was replaced by a newer result further down. Use the newer one and do not re-run.]`
  }
  return `${PLACEHOLDER_PREFIX} earlier output of ${call} (~${tokens} tokens) was trimmed to keep context lean. Use what you already gathered from it; only re-run if a specific exact value is missing and strictly required.]`
}

/**
 * Returns `messages` with stale tool results replaced by placeholders.
 * Pure with respect to its input (messages are copied on write).
 */
export function applyLeanContext(
  messages: Message[],
  toolUseContext?: ToolUseContext,
  config: LeanContextConfig = getLeanContextConfig(toolUseContext?.options?.mainLoopModel),
): { messages: Message[]; tokensSaved: number; newlyMasked: number } {
  if (!config.enabled || messages.length === 0) {
    return { messages, tokensSaved: 0, newlyMasked: 0 }
  }

  // 1. Index tool calls and their results in order.
  const uses: ToolUseInfo[] = []
  const useById = new Map<string, ToolUseInfo>()
  const results = new Map<string, ResultInfo>()
  // Tokens per message as the model will see them (masked results count as
  // their placeholder), and where each tool result sits.
  const msgTokens: number[] = []
  const resultAt = new Map<string, number>()
  let requestsSoFar = 0
  for (const m of messages) {
    const content = (m as { message?: { content?: unknown } }).message?.content
    let t = 0
    if (typeof content === 'string') t = estimateTokens(content)
    else if (Array.isArray(content)) {
      for (const b of content as Array<Record<string, unknown>>) {
        t += b?.type === 'tool_result' && typeof b.tool_use_id === 'string' && masked.has(b.tool_use_id) ? 40 : estimateTokens([b])
        if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') resultAt.set(b.tool_use_id, msgTokens.length)
      }
    }
    msgTokens.push(t)
    if (m.type === 'assistant') requestsSoFar++
    if (!Array.isArray(content)) continue
    if (m.type === 'assistant') {
      for (const b of content as Array<Record<string, unknown>>) {
        if (b?.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
          const info: ToolUseInfo = {
            id: b.id,
            name: b.name,
            input: (b.input as Record<string, unknown>) ?? {},
            order: uses.length,
          }
          uses.push(info)
          useById.set(b.id, info)
        }
      }
    } else if (m.type === 'user') {
      for (const b of content as Array<Record<string, unknown>>) {
        if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
          results.set(b.tool_use_id, {
            id: b.tool_use_id,
            tokens: estimateTokens(b.content),
            isError: b.is_error === true,
            head: firstText(b.content),
          })
        }
      }
    }
  }

  const answered = uses.filter(u => results.has(u.id) && isMaskableTool(u.name))
  if (answered.length === 0) return reapply(messages, toolUseContext)

  // 2. Superseded results.
  const superseded = new Set<string>()
  const snapshots = answered.filter(isSnapshotCall)
  const isFullPage = (u: ToolUseInfo) =>
    u.name !== 'Browser' || (results.get(u.id)?.head ?? '').startsWith(BROWSER_FULL_PAGE_MARKER)
  let laterFull = false
  for (let i = snapshots.length - 1; i >= 0; i--) {
    const s = snapshots[i]!
    if (laterFull) superseded.add(s.id)
    if (isFullPage(s) && !results.get(s.id)?.isError) laterFull = true
  }

  const lastTouchOfPath = new Map<string, number>()
  for (const u of uses) {
    const p = filePathOf(u)
    if (p && ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(u.name)) {
      lastTouchOfPath.set(p, u.order)
    }
  }
  for (const u of answered) {
    if (u.name !== 'Read') continue
    const p = filePathOf(u)
    if (p && (lastTouchOfPath.get(p) ?? -1) > u.order) superseded.add(u.id)
  }

  const lastRunOfCommand = new Map<string, number>()
  for (const u of answered) {
    if (u.name === 'Bash' || u.name === 'PowerShell') {
      const cmd = String(u.input.command ?? '').trim()
      if (cmd) lastRunOfCommand.set(cmd, u.order)
    }
  }
  for (const u of answered) {
    if (u.name !== 'Bash' && u.name !== 'PowerShell') continue
    const cmd = String(u.input.command ?? '').trim()
    if (cmd && (lastRunOfCommand.get(cmd) ?? -1) > u.order) superseded.add(u.id)
  }

  // 3. Aged results: bulky output behind the most recent `keepRecent`, and
  // only once the context is big enough for masking to matter.
  const recent = new Set(answered.slice(-config.keepRecent).map(u => u.id))
  const contextNow = msgTokens.reduce((a, x) => a + x, 0)
  const ageOut = contextNow >= config.minContextTokens
  const candidates: Array<{ use: ToolUseInfo; tokens: number; reason: 'superseded' | 'aged' }> = []
  for (const u of answered) {
    if (masked.has(u.id)) continue
    const r = results.get(u.id)!
    if (r.isError || r.tokens < 40) continue
    if (superseded.has(u.id) && r.tokens >= 120) {
      candidates.push({ use: u, tokens: r.tokens, reason: 'superseded' })
      continue
    }
    if (recent.has(u.id) || !ageOut) continue
    const floor = u.name.startsWith('mcp__') ? config.minTokens * 2 : config.minTokens
    if (r.tokens >= floor) candidates.push({ use: u, tokens: r.tokens, reason: 'aged' })
  }

  // 4. Batch: only rewrite history once it is worth a cache miss.
  // Superseded output is dead weight, so it counts double toward the batch.
  const waiting = candidates.reduce((a, c) => a + (c.reason === 'superseded' ? 2 : 1) * c.tokens, 0)
  let newlyMasked = 0
  // 5. Cache economics: masking re-sends everything after the first masked
  // result uncached once (cost ~ suffix x cacheRatio, in cached-token units)
  // and saves the masked tokens on every later request (~ masked x requests
  // still to come, estimated as the requests so far, 3..25).
  let pays = true
  if (candidates.length && config.cacheRatio > 0) {
    const first = Math.min(...candidates.map(c => resultAt.get(c.use.id) ?? msgTokens.length))
    const suffix = msgTokens.slice(first).reduce((a, x) => a + x, 0)
    const raw = candidates.reduce((a, c) => a + c.tokens, 0)
    const context = msgTokens.reduce((a, x) => a + x, 0)
    const ahead = Math.min(25, Math.max(3, requestsSoFar))
    pays = waiting * ahead >= Math.max(0, suffix - raw) * config.cacheRatio || context >= config.hardTokens
  }
  if (waiting >= config.batchTokens && pays) {
    for (const c of candidates) {
      masked.set(c.use.id, placeholder(c.use, c.tokens, c.reason))
      totalSaved += c.tokens
      newlyMasked++
      // A masked read must come back in full if the model reads it again.
      if (c.use.name === 'Read' && toolUseContext?.readFileState) {
        const p = filePathOf(c.use)
        if (p) forgetRead(toolUseContext, p)
      }
    }
    logForDebugging(
      `[LeanContext] masked ${newlyMasked} results (~${candidates.reduce((a, c) => a + c.tokens, 0)} tokens); session total ${masked.size} results, ~${totalSaved} tokens`,
    )
  }

  const applied = reapply(messages, toolUseContext)
  return { ...applied, newlyMasked }
}

function forgetRead(ctx: ToolUseContext, filePath: string): void {
  try {
    const cache = ctx.readFileState
    for (const key of [filePath, ...Array.from(cache.keys())]) {
      if (key === filePath || key.endsWith(`/${filePath.replace(/^\.\//, '')}`)) {
        const state = cache.get(key)
        // offset -1 never matches a real Read range, so the dedup stub is
        // skipped and the next Read returns the whole file; Edit still sees
        // the file as read.
        if (state && state.offset !== undefined) cache.set(key, { ...state, offset: -1 })
      }
    }
  } catch {
    // best effort
  }
}

function reapply(
  messages: Message[],
  _ctx?: ToolUseContext,
): { messages: Message[]; tokensSaved: number; newlyMasked: number } {
  if (masked.size === 0) return { messages, tokensSaved: 0, newlyMasked: 0 }
  let tokensSaved = 0
  const out = messages.map(m => {
    if (m.type !== 'user') return m
    const content = (m as { message?: { content?: unknown } }).message?.content
    if (!Array.isArray(content)) return m
    let touched = false
    const next = (content as Array<Record<string, unknown>>).map(b => {
      if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        const stub = masked.get(b.tool_use_id)
        if (stub && b.content !== stub) {
          tokensSaved += estimateTokens(b.content)
          touched = true
          return { ...b, content: stub }
        }
      }
      return b
    })
    if (!touched) return m
    return { ...m, message: { ...(m as { message: object }).message, content: next } } as Message
  })
  return { messages: out, tokensSaved, newlyMasked: 0 }
}
