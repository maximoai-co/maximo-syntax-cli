/**
 * Browser (Maximo Syntax 0.2.0): a token-lean browser for the agent.
 *
 * Drives Chrome over the DevTools Protocol. Pages come back as a compact
 * outline with element refs (like agent-browser and Playwright MCP's
 * snapshots, but leaner), and every action returns only the lines that
 * changed, so a ten-step flow costs a fraction of re-reading the page.
 */
import React from 'react'
import { z } from 'zod/v4'
import { buildTool, type ToolDef } from '../../Tool.js'
import { MessageResponse } from '../../components/MessageResponse.js'
import { Text } from '../../ink.js'
import type { PermissionUpdate } from '../../types/permissions.js'
import { isEnvDefinedFalsy, isEnvTruthy } from '../../utils/envUtils.js'
import { lazySchema } from '../../utils/lazySchema.js'
import type { PermissionDecision } from '../../utils/permissions/PermissionResult.js'
import { getRuleByContentsForTool } from '../../utils/permissions/permissions.js'
import { type CdpPage, findChrome, getBrowserSession } from './cdp.js'
import { buildOutline, FULL_BUDGET, LEAN_BUDGET, type Budget, type Outline, renderDiff, renderFull } from './outline.js'
import { INSTALL, type PageSnapshot } from './pageScripts.js'
import { BROWSER_TOOL_NAME, BROWSER_TOOL_PROMPT } from './prompt.js'

const ACTIONS = ['open', 'snapshot', 'click', 'type', 'select', 'press', 'scroll', 'back', 'wait', 'text', 'screenshot', 'eval', 'tabs', 'close'] as const
type Action = (typeof ACTIONS)[number]
const READ_ACTIONS = new Set<Action>(['snapshot', 'text', 'screenshot', 'tabs', 'wait', 'close'])

const inputSchema = lazySchema(() =>
  z.strictObject({
    action: z.enum(ACTIONS).describe('What to do'),
    url: z.string().optional().describe('open: the URL'),
    ref: z.string().optional().describe('Element ref from the outline, e.g. e12'),
    text: z.string().optional().describe('type: text to enter; wait: text to wait for'),
    submit: z.boolean().optional().describe('type: press Enter afterwards'),
    append: z.boolean().optional().describe('type: keep the existing text'),
    value: z.string().optional().describe('select: option value or visible text'),
    key: z.string().optional().describe('press: key or combo, e.g. Enter, Escape, Meta+a'),
    direction: z.enum(['down', 'up']).optional().describe('scroll direction (default down)'),
    amount: z.number().optional().describe('scroll: screens (default 1)'),
    ms: z.number().optional().describe('wait: milliseconds'),
    expression: z.string().optional().describe('eval: JavaScript to run in the page'),
    full: z.boolean().optional().describe('snapshot: whole page; screenshot: whole page'),
    tab: z.string().optional().describe('tabs/close: tab id'),
    new_tab: z.boolean().optional().describe('open: in a new tab'),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>
type Input = z.infer<InputSchema>

const outputSchema = lazySchema(() =>
  z.object({
    action: z.string(),
    url: z.string(),
    title: z.string(),
    text: z.string(),
    image: z.string().optional(),
  }),
)
type OutputSchema = ReturnType<typeof outputSchema>
export type Output = z.infer<OutputSchema>

const MAX_TEXT_CHARS = 24_000
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… [${s.length - n} more chars; use text with a ref to read one part]` : s)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export function isBrowserToolEnabled(): boolean {
  const flag = process.env.MAXIMO_SYNTAX_BROWSER
  if (isEnvDefinedFalsy(flag)) return false
  // Kydanet Agents get the Computer's shared browser as browser_* MCP tools
  // (the Owner watches it live), so the local one stays out of the way there.
  if (process.env.KYDANET_AGENT && !isEnvTruthy(flag)) return false
  return findChrome() !== null
}

// ---------- per-tab state ----------

type TabState = { outline: Outline | null; budget: Budget; dialogs: string[]; mainFrame?: string; wired?: boolean }
const tabState = new Map<string, TabState>()
const approvedHosts = new Set<string>()
let currentUrl = ''

function stateOf(page: CdpPage): TabState {
  let st = tabState.get(page.targetId)
  if (!st) {
    st = { outline: null, budget: LEAN_BUDGET, dialogs: [] }
    tabState.set(page.targetId, st)
  }
  if (!st.wired) {
    st.wired = true
    page.on('Page.javascriptDialogOpening', p => {
      const accept = true
      st!.dialogs.push(`Dialog (${p.type}) "${String(p.message ?? '').slice(0, 200)}" was accepted.`)
      void page.send('Page.handleJavaScriptDialog', { accept, promptText: p.defaultPrompt ?? '' }).catch(() => {})
    })
  }
  return st
}

const msc = <T>(page: CdpPage, call: string, timeoutMs = 15_000) => page.evaluate<T>(`${INSTALL};${call}`, timeoutMs)

async function snapshotOf(page: CdpPage, budget: Budget): Promise<Outline> {
  const s = await msc<PageSnapshot>(page, 'window.__msc.snapshot()')
  return buildOutline(s, budget)
}

async function waitLoad(page: CdpPage, maxMs = 20_000): Promise<void> {
  const until = Date.now() + maxMs
  while (Date.now() < until) {
    try {
      const state = await page.evaluate<string>('document.readyState', 3_000)
      if (state === 'complete' || state === 'interactive') break
    } catch {
      // the old document is going away
    }
    await sleep(150)
  }
  try {
    await msc(page, 'window.__msc.settle(1500, 250)', 4_000)
  } catch {}
}

/** Run an action, then wait for the page to finish reacting (navigation or DOM quiet). */
async function act(page: CdpPage, fn: () => Promise<void>): Promise<void> {
  const st = stateOf(page)
  if (!st.mainFrame) {
    try {
      const tree = await page.send<any>('Page.getFrameTree')
      st.mainFrame = tree.frameTree.frame.id
    } catch {}
  }
  let navigating = false
  const off = page.on('Page.frameStartedLoading', p => {
    if (!st.mainFrame || p.frameId === st.mainFrame) navigating = true
  })
  try {
    await fn()
    await sleep(120)
    if (navigating) {
      await waitLoad(page)
    } else {
      try {
        await msc(page, 'window.__msc.settle(2500, 250)', 4_000)
      } catch {
        await waitLoad(page)
      }
    }
  } finally {
    off()
  }
}

/** The page after an action: a diff when that reads better, else the full outline. */
async function pageResult(page: CdpPage, notes: string[] = [], forceFull = false, budget?: Budget): Promise<{ text: string; url: string; title: string }> {
  const st = stateOf(page)
  notes = [...notes, ...st.dialogs.splice(0)]
  if (forceFull) {
    const o = await snapshotOf(page, budget ?? LEAN_BUDGET)
    st.outline = o
    st.budget = budget ?? LEAN_BUDGET
    return { text: renderFull(o, notes), url: o.url, title: o.title }
  }
  const o = await snapshotOf(page, st.budget)
  const diff = st.outline ? renderDiff(st.outline, o, notes) : null
  if (diff !== null) {
    st.outline = o
    return { text: diff, url: o.url, title: o.title }
  }
  const lean = st.budget === LEAN_BUDGET ? o : await snapshotOf(page, LEAN_BUDGET)
  st.outline = lean
  st.budget = LEAN_BUDGET
  return { text: renderFull(lean, notes), url: lean.url, title: lean.title }
}

// ---------- input helpers ----------

export function normalizeUrl(raw: string): string {
  const url = raw.trim()
  if (/^(localhost|127\.0\.0\.1|\[::1\]|[\w.-]+\.localhost)(:\d+)?(\/|$)/i.test(url)) return `http://${url}`
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^(about|data):/i.test(url)) return url
  return `https://${url}`
}

function hostOf(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol === 'about:' || u.protocol === 'data:') return null
    if (u.protocol === 'file:') return 'file'
    return u.hostname
  } catch {
    return null
  }
}

const isLocalHost = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost')

const KEYS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ' },
}
const KEY_ALIASES: Record<string, string> = { esc: 'Escape', return: 'Enter', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', del: 'Delete', ' ': 'Space' }
const MODS: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 }
const COMMANDS: Record<string, string> = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut', z: 'undo' }

async function pressKey(page: CdpPage, combo: string): Promise<void> {
  const parts = combo.split('+').map(p => p.trim()).filter(Boolean)
  let modifiers = 0
  let keyName = parts.pop() ?? ''
  if (!keyName && combo.endsWith('+')) keyName = '+'
  for (const m of parts) {
    const bit = MODS[m.toLowerCase()]
    if (bit === undefined) throw new Error(`Unknown modifier "${m}" (use Alt, Control, Meta, Shift)`)
    modifiers |= bit
  }
  const named = KEYS[keyName] ?? KEYS[KEY_ALIASES[keyName.toLowerCase()] ?? ''] ?? Object.entries(KEYS).find(([k]) => k.toLowerCase() === keyName.toLowerCase())?.[1]
  let key: string
  let code: string
  let keyCode: number
  let text: string | undefined
  if (named) {
    key = Object.keys(KEYS).find(k => KEYS[k] === named) ?? keyName
    if (key === 'Space') key = ' '
    ;({ code, keyCode, text } = named)
  } else if ([...keyName].length === 1) {
    key = keyName
    const up = keyName.toUpperCase()
    code = /[a-z]/i.test(keyName) ? `Key${up}` : /\d/.test(keyName) ? `Digit${keyName}` : ''
    keyCode = up.charCodeAt(0)
    text = keyName
  } else {
    throw new Error(`Unknown key "${keyName}"`)
  }
  const chord = (modifiers & (1 | 2 | 4)) !== 0
  if (chord) text = undefined
  const commands = chord && (modifiers & (2 | 4)) && COMMANDS[key.toLowerCase()] ? [COMMANDS[key.toLowerCase()]] : undefined
  const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }
  await page.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}), ...(commands ? { commands } : {}) })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}

async function clickRef(page: CdpPage, ref: string): Promise<string[]> {
  const pt = await msc<{ x: number; y: number; w: number; h: number; covered: string }>(page, `window.__msc.point(${JSON.stringify(ref)})`)
  if (pt.w < 1 || pt.h < 1) {
    await msc(page, `window.__msc.get(${JSON.stringify(ref)}).click()`)
    return []
  }
  const at = { x: pt.x, y: pt.y }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1 })
  return pt.covered ? [`Note: ${ref} was covered by <${pt.covered}>, which took the click. Close it first if that was not intended.`] : []
}

function needs(input: Input, field: keyof Input): void {
  if (input[field] === undefined || input[field] === '') throw new Error(`${input.action} needs "${field}"`)
}

// ---------- the tool ----------

export const BrowserTool = buildTool({
  name: BROWSER_TOOL_NAME,
  searchHint: 'browse websites: open, click, type, fill forms, read pages, screenshot (Chrome)',
  maxResultSizeChars: 60_000,
  // Always loaded: behind ToolSearch every browser task began with a lookup
  // round trip. Its schema costs about 900 tokens, nearly all cached.
  shouldDefer: false,
  strict: true,
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  get outputSchema(): OutputSchema {
    return outputSchema()
  },
  isEnabled() {
    return isBrowserToolEnabled()
  },
  isConcurrencySafe() {
    return false
  },
  isReadOnly(input) {
    return READ_ACTIONS.has(input?.action as Action)
  },
  toAutoClassifierInput(input) {
    const what = input.url ?? input.ref ?? input.key ?? input.expression ?? ''
    return `Browser ${input.action} ${what}${input.text ? ` text=${JSON.stringify(input.text.slice(0, 120))}` : ''}${currentUrl ? ` (page ${currentUrl})` : ''}`
  },
  userFacingName() {
    return 'Browser'
  },
  getToolUseSummary(input) {
    if (!input?.action) return null
    return `${input.action} ${input.url ?? input.ref ?? input.key ?? ''}`.trim()
  },
  async description() {
    return 'Drive a Chrome browser with compact page outlines and element refs'
  },
  async prompt() {
    return BROWSER_TOOL_PROMPT
  },
  async validateInput(input) {
    const req: Partial<Record<Action, keyof Input>> = { open: 'url', click: 'ref', type: 'ref', select: 'ref', press: 'key', eval: 'expression' }
    const field = req[input.action]
    if (field && (input[field] === undefined || input[field] === '')) {
      return { result: false, message: `${input.action} needs "${field}"`, errorCode: 1 }
    }
    if (input.action === 'type' && input.text === undefined) return { result: false, message: 'type needs "text"', errorCode: 1 }
    if (input.action === 'select' && input.value === undefined) return { result: false, message: 'select needs "value"', errorCode: 1 }
    if (input.action === 'open') {
      const proto = /^([a-z][a-z0-9+.-]*):/i.exec(normalizeUrl(input.url!))?.[1]?.toLowerCase()
      if (!proto || !['http', 'https', 'file', 'about', 'data'].includes(proto)) {
        return { result: false, message: `Unsupported URL scheme in ${input.url}`, errorCode: 2 }
      }
    }
    return { result: true }
  },
  async checkPermissions(input, context): Promise<PermissionDecision> {
    const allow = (reason: string): PermissionDecision => ({ behavior: 'allow', updatedInput: input, decisionReason: { type: 'other', reason } })
    if (READ_ACTIONS.has(input.action)) return allow('Reads the open page')
    const host = input.action === 'open' ? hostOf(normalizeUrl(input.url ?? '')) : hostOf(currentUrl)
    if (!host) return allow('Blank page')
    if (isLocalHost(host)) return allow('Local development server')
    const ruleContent = `domain:${host}`
    const permissionContext = context.getAppState().toolPermissionContext
    const deny = getRuleByContentsForTool(permissionContext, BrowserTool, 'deny').get(ruleContent)
    if (deny) return { behavior: 'deny', message: `Browser is not allowed on ${host}.`, decisionReason: { type: 'rule', rule: deny } }
    const ask = getRuleByContentsForTool(permissionContext, BrowserTool, 'ask').get(ruleContent)
    const suggestions: PermissionUpdate[] = [
      { type: 'addRules', destination: 'localSettings', rules: [{ toolName: BROWSER_TOOL_NAME, ruleContent }], behavior: 'allow' },
    ]
    if (ask) return { behavior: 'ask', message: `Maximo wants to use the browser on ${host}.`, decisionReason: { type: 'rule', rule: ask }, suggestions }
    const allowRule = getRuleByContentsForTool(permissionContext, BrowserTool, 'allow').get(ruleContent)
    if (allowRule) return { behavior: 'allow', updatedInput: input, decisionReason: { type: 'rule', rule: allowRule } }
    if (input.action !== 'open' && approvedHosts.has(host)) return allow(`${host} was approved this session`)
    return { behavior: 'ask', message: `Maximo wants to use the browser on ${host}.`, suggestions }
  },
  mapToolResultToToolResultBlockParam(output, toolUseID) {
    if (output.image) {
      return {
        tool_use_id: toolUseID,
        type: 'tool_result',
        content: [
          { type: 'text', text: output.text },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: output.image } },
        ],
      }
    }
    return { tool_use_id: toolUseID, type: 'tool_result', content: output.text }
  },
  renderToolUseMessage(input: Partial<Input>) {
    const what = input.url ?? (input.ref ? `${input.ref}${input.text !== undefined ? ` ← ${JSON.stringify(input.text.slice(0, 40))}` : ''}` : (input.key ?? input.text ?? ''))
    return `${input.action ?? ''} ${what}`.trim()
  },
  renderToolResultMessage(output: Output) {
    const first = output.text.split('\n')[0] ?? ''
    return React.createElement(
      MessageResponse,
      null,
      React.createElement(Text, { dimColor: true }, `${first.slice(0, 150)}${output.image ? ' · screenshot' : ''}`),
    )
  },
  async call(input, toolUseContext) {
    const session = getBrowserSession()
    const signal = toolUseContext.abortController.signal
    const done = (r: { text: string; url: string; title: string }, image?: string) => {
      currentUrl = r.url
      const h = hostOf(r.url)
      if (h) approvedHosts.add(h)
      return { data: { action: input.action, url: r.url, title: r.title, text: r.text, ...(image ? { image } : {}) } }
    }

    if (input.action === 'close') {
      if (input.tab) {
        await session.closeTab(input.tab)
        return done({ text: `Closed tab ${input.tab}.`, url: '', title: '' })
      }
      session.stop()
      tabState.clear()
      return done({ text: 'Browser closed.', url: '', title: '' })
    }

    if (input.action === 'open') {
      const url = normalizeUrl(input.url!)
      const host = hostOf(url)
      if (host) approvedHosts.add(host)
      const page = input.new_tab ? await session.newTab(url) : await session.page()
      tabState.delete(page.targetId)
      if (!input.new_tab) {
        const nav = await page.send<{ errorText?: string }>('Page.navigate', { url })
        if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`)
      }
      await waitLoad(page)
      return done(await pageResult(page, [], true))
    }

    if (input.action === 'tabs') {
      if (input.tab) {
        const page = await session.switchTo(input.tab)
        return done(await pageResult(page, [], true))
      }
      const tabs = await session.tabs()
      const lines = tabs.map(t => `${t.id.slice(0, 8)}${t.current ? ' (current)' : ''} ${t.title || '(untitled)'} — ${t.url}`)
      return done({ text: `Tabs:\n${lines.join('\n') || '(none)'}`, url: currentUrl, title: '' })
    }

    const page = await session.page()
    if (signal.aborted) throw new Error('Interrupted')

    switch (input.action) {
      case 'snapshot':
        return done(await pageResult(page, [], true, input.full ? FULL_BUDGET : LEAN_BUDGET))

      case 'click': {
        let notes: string[] = []
        await act(page, async () => {
          notes = await clickRef(page, input.ref!)
        })
        return done(await pageResult(page, notes))
      }

      case 'type': {
        const ref = JSON.stringify(input.ref!)
        await act(page, async () => {
          let focused = await msc<boolean>(page, `window.__msc.focusForTyping(${ref}, ${!input.append})`)
          if (!focused) {
            await clickRef(page, input.ref!)
            focused = await msc<boolean>(page, `window.__msc.focusForTyping(${ref}, ${!input.append})`)
          }
          if (input.text) await page.send('Input.insertText', { text: input.text })
          else if (!input.append) await pressKey(page, 'Backspace')
          if (input.submit) await pressKey(page, 'Enter')
        })
        return done(await pageResult(page))
      }

      case 'select': {
        let picked = ''
        await act(page, async () => {
          picked = await msc<string>(page, `window.__msc.choose(${JSON.stringify(input.ref!)}, ${JSON.stringify(input.value!)})`)
        })
        return done(await pageResult(page, [`Selected "${picked}".`]))
      }

      case 'press':
        await act(page, () => pressKey(page, input.key!))
        return done(await pageResult(page))

      case 'scroll': {
        await act(page, async () => {
          if (input.ref) {
            await msc(page, `window.__msc.get(${JSON.stringify(input.ref)}).scrollIntoView({block:'center',behavior:'instant'})`)
            return
          }
          const vp = await page.evaluate<{ w: number; h: number }>('({w: innerWidth, h: innerHeight})')
          const dy = Math.round(vp.h * 0.85 * Math.max(0.1, Math.min(input.amount ?? 1, 20))) * (input.direction === 'up' ? -1 : 1)
          await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(vp.w / 2), y: Math.round(vp.h / 2), deltaX: 0, deltaY: dy })
        })
        return done(await pageResult(page))
      }

      case 'back': {
        const hist = await page.send<{ currentIndex: number; entries: Array<{ id: number }> }>('Page.getNavigationHistory')
        if (hist.currentIndex <= 0) throw new Error('No page to go back to')
        await act(page, () => page.send('Page.navigateToHistoryEntry', { entryId: hist.entries[hist.currentIndex - 1]!.id }))
        return done(await pageResult(page))
      }

      case 'wait': {
        const notes: string[] = []
        if (input.text) {
          const until = Date.now() + Math.min(input.ms ?? 10_000, 60_000)
          let found = false
          while (Date.now() < until && !signal.aborted) {
            try {
              found = await page.evaluate<boolean>(`(document.body && document.body.innerText || '').includes(${JSON.stringify(input.text)})`, 3_000)
            } catch {}
            if (found) break
            await sleep(250)
          }
          notes.push(found ? `Found "${input.text}".` : `"${input.text}" did not appear within ${Math.round((input.ms ?? 10_000) / 1000)}s.`)
        } else {
          await sleep(Math.max(0, Math.min(input.ms ?? 1_000, 30_000)))
        }
        return done(await pageResult(page, notes))
      }

      case 'text': {
        const body = await msc<string>(page, `window.__msc.text(${input.ref ? JSON.stringify(input.ref) : 'null'})`)
        const meta = await page.evaluate<{ t: string; u: string }>('({t: document.title, u: location.href})')
        return done({ text: `Text of ${input.ref ? `${input.ref} on ` : ''}${meta.t || '(untitled)'} — ${meta.u}:\n${clip(body, MAX_TEXT_CHARS)}`, url: meta.u, title: meta.t })
      }

      case 'screenshot': {
        const params: Record<string, unknown> = { format: 'jpeg', quality: 60 }
        if (input.full) {
          const size = await page.evaluate<{ w: number; h: number }>('({w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight})')
          params.captureBeyondViewport = true
          params.clip = { x: 0, y: 0, width: Math.min(size.w, 1600), height: Math.min(size.h, 8000), scale: 1 }
        }
        const shot = await page.send<{ data: string }>('Page.captureScreenshot', params, 30_000)
        const meta = await page.evaluate<{ t: string; u: string }>('({t: document.title, u: location.href})')
        return done({ text: `Screenshot of ${meta.t || '(untitled)'} — ${meta.u}`, url: meta.u, title: meta.t }, shot.data)
      }

      case 'eval': {
        let value: unknown
        try {
          value = await page.evaluate(input.expression!, 30_000)
        } catch (e) {
          throw new Error(`Script error: ${(e as Error).message}`)
        }
        const meta = await page.evaluate<{ t: string; u: string }>('({t: document.title, u: location.href})')
        const text = value === undefined ? 'undefined' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        return done({ text: clip(text ?? 'null', 12_000), url: meta.u, title: meta.t })
      }

      default:
        needs(input, 'action')
        throw new Error(`Unknown action ${input.action}`)
    }
  },
} satisfies ToolDef<InputSchema, Output>)
