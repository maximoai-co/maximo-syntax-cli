/**
 * A small Chrome DevTools Protocol driver for the Browser tool.
 *
 * One headless (or visible) Chrome per CLI process with a persistent profile
 * under ~/.maximo/browser-profile, so sign-ins survive between sessions. Talks
 * to each tab over its own DevTools WebSocket; no Playwright download needed.
 */
import { spawn, type ChildProcess } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import WebSocket from 'ws'
import { getMaximoConfigHomeDir } from '../../utils/envUtils.js'

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void }

export class CdpPage {
  private ws: WebSocket
  private seq = 0
  private pending = new Map<number, Pending>()
  private listeners = new Map<string, Array<(params: any) => void>>()
  readonly ready: Promise<void>

  constructor(
    readonly targetId: string,
    wsUrl: string,
  ) {
    this.ws = new WebSocket(wsUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 })
    this.ready = new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve())
      this.ws.once('error', reject)
    })
    this.ws.on('message', (data: unknown) => {
      let msg: any
      try {
        msg = JSON.parse(String(data))
      } catch {
        return
      }
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id)
        if (!p) return
        this.pending.delete(msg.id)
        if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP error'))
        else p.resolve(msg.result)
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params)
      }
    })
    this.ws.on('close', () => {
      for (const p of this.pending.values()) p.reject(new Error('Browser tab closed'))
      this.pending.clear()
    })
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: v => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: e => {
          clearTimeout(timer)
          reject(e)
        },
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  on(method: string, fn: (params: any) => void): () => void {
    const list = this.listeners.get(method) ?? []
    list.push(fn)
    this.listeners.set(method, list)
    return () => this.listeners.set(method, (this.listeners.get(method) ?? []).filter(f => f !== fn))
  }

  waitFor(method: string, timeoutMs: number): Promise<boolean> {
    return new Promise(resolve => {
      const off = this.on(method, () => {
        clearTimeout(timer)
        off()
        resolve(true)
      })
      const timer = setTimeout(() => {
        off()
        resolve(false)
      }, timeoutMs)
    })
  }

  async evaluate<T = unknown>(expression: string, timeoutMs = 15_000): Promise<T> {
    const r = await this.send<any>(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true, userGesture: true },
      timeoutMs,
    )
    if (r.exceptionDetails) {
      const d = r.exceptionDetails
      throw new Error(d.exception?.description?.split('\n')[0] ?? d.text ?? 'Script error')
    }
    return r.result?.value as T
  }

  close(): void {
    try {
      this.ws.close()
    } catch {}
  }
}

export function findChrome(): string | null {
  const env = process.env.MAXIMO_SYNTAX_BROWSER_PATH ?? process.env.CHROME_PATH
  if (env && existsSync(env)) return env
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        ]
      : process.platform === 'win32'
        ? [
            `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
            `${process.env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
            `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium']
  return candidates.find(c => c && existsSync(c)) ?? null
}

export class BrowserSession {
  private proc: ChildProcess | null = null
  private port = 0
  private pages = new Map<string, CdpPage>()
  current: string | null = null

  get running(): boolean {
    return this.proc !== null && this.proc.exitCode === null
  }

  async start(): Promise<void> {
    if (this.running) return
    const chrome = findChrome()
    if (!chrome) {
      throw new Error('No Chrome, Chromium, Edge or Brave found. Install Chrome or set MAXIMO_SYNTAX_BROWSER_PATH.')
    }
    const profile = process.env.MAXIMO_SYNTAX_BROWSER_PROFILE ?? join(getMaximoConfigHomeDir(), 'browser-profile')
    mkdirSync(profile, { recursive: true })
    const headless = process.env.MAXIMO_SYNTAX_BROWSER_HEADLESS !== '0'
    const args = [
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,MediaRouter',
      '--disable-background-networking',
      // No keychain prompts (a headless agent can't answer them).
      '--use-mock-keychain',
      '--password-store=basic',
      '--window-size=1280,900',
      ...(headless ? ['--headless=new'] : []),
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      'about:blank',
    ]
    const proc = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: false })
    this.proc = proc
    this.port = await new Promise<number>((resolve, reject) => {
      let buf = ''
      const timer = setTimeout(() => reject(new Error('Chrome did not start within 20s')), 20_000)
      proc.stderr!.on('data', d => {
        buf += String(d)
        const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(buf)
        if (m) {
          clearTimeout(timer)
          resolve(Number(m[1]))
        }
      })
      proc.once('exit', code => {
        clearTimeout(timer)
        reject(new Error(`Chrome exited (${code}) before it was ready. Another Chrome may be using the profile; close it or set MAXIMO_SYNTAX_BROWSER_PROFILE.`))
      })
    })
    const cleanup = () => this.stop()
    process.once('exit', cleanup)
  }

  stop(): void {
    for (const p of this.pages.values()) p.close()
    this.pages.clear()
    this.current = null
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.kill('SIGTERM')
      } catch {}
    }
    this.proc = null
  }

  private async http<T>(path: string, method = 'GET'): Promise<T> {
    const res = await fetch(`http://127.0.0.1:${this.port}${path}`, { method })
    if (!res.ok) throw new Error(`DevTools ${path}: HTTP ${res.status}`)
    return (await res.json()) as T
  }

  async tabs(): Promise<Array<{ id: string; url: string; title: string; current: boolean }>> {
    await this.start()
    const list = await this.http<Array<{ id: string; type: string; url: string; title: string }>>('/json/list')
    return list.filter(t => t.type === 'page').map(t => ({ id: t.id, url: t.url, title: t.title, current: t.id === this.current }))
  }

  async page(): Promise<CdpPage> {
    await this.start()
    if (this.current && this.pages.has(this.current)) return this.pages.get(this.current)!
    const tabs = await this.http<Array<{ id: string; type: string; webSocketDebuggerUrl: string }>>('/json/list')
    const tab = tabs.find(t => t.type === 'page')
    if (!tab) return this.newTab('about:blank')
    return this.attach(tab.id, tab.webSocketDebuggerUrl)
  }

  async newTab(url: string): Promise<CdpPage> {
    await this.start()
    const t = await this.http<{ id: string; webSocketDebuggerUrl: string }>(`/json/new?${encodeURIComponent(url)}`, 'PUT')
    return this.attach(t.id, t.webSocketDebuggerUrl)
  }

  async switchTo(id: string): Promise<CdpPage> {
    const tabs = await this.http<Array<{ id: string; type: string; webSocketDebuggerUrl: string }>>('/json/list')
    const tab = tabs.find(t => t.id === id || t.id.startsWith(id))
    if (!tab) throw new Error(`No tab ${id}`)
    await this.http(`/json/activate/${tab.id}`).catch(() => {})
    return this.attach(tab.id, tab.webSocketDebuggerUrl)
  }

  async closeTab(id?: string): Promise<void> {
    const target = id ?? this.current
    if (!target) return
    await fetch(`http://127.0.0.1:${this.port}/json/close/${target}`).catch(() => {})
    this.pages.get(target)?.close()
    this.pages.delete(target)
    if (this.current === target) this.current = null
  }

  private async attach(id: string, wsUrl: string): Promise<CdpPage> {
    let page = this.pages.get(id)
    if (!page) {
      page = new CdpPage(id, wsUrl)
      await page.ready
      await Promise.all([page.send('Page.enable'), page.send('Runtime.enable'), page.send('DOM.enable')])
      this.pages.set(id, page)
    }
    this.current = id
    return page
  }
}

let shared: BrowserSession | null = null
export function getBrowserSession(): BrowserSession {
  return (shared ??= new BrowserSession())
}
