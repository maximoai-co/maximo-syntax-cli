/**
 * The Code Mode script runner.
 *
 * Scripts run in a node:vm context that holds no Node APIs (no require,
 * process, fs, fetch or timers). Everything a script can do goes through one
 * host bridge, and the bridge only exchanges strings: arguments go out as
 * JSON, results come back as JSON and are parsed inside the context. So a
 * script only ever touches objects created in its own realm and cannot climb
 * a host prototype chain back to `process`. This keeps tool calls on the
 * permission path; it is not a security boundary against hostile code (a
 * busy loop can still hog the CPU until the timeout).
 */
import vm from 'node:vm'

export type BridgeHandler = (op: string, args: unknown[]) => Promise<unknown>

export type SandboxResult = {
  value: unknown
  hasValue: boolean
  logs: string[]
  error?: string
  timedOut?: boolean
  calls: number
}

const MAX_LOG_CHARS = 60_000

/**
 * Split code so its final expression (if any) can be returned, the way a
 * REPL echoes the last value. Tries the shortest trailing chunk that compiles
 * as `return (<tail>)` after the rest of the script; falls back to no value.
 */
export function splitForReturn(code: string): { head: string; tail: string | null } {
  const lines = code.replace(/\s+$/, '').split('\n')
  // Drop trailing comment-only lines.
  while (lines.length && /^\s*(\/\/.*)?$/.test(lines[lines.length - 1]!)) lines.pop()
  if (!lines.length) return { head: code, tail: null }
  const maxTail = Math.min(lines.length, 60)
  for (let k = 1; k <= maxTail; k++) {
    const head = lines.slice(0, lines.length - k).join('\n')
    let tail = lines.slice(lines.length - k).join('\n').trim()
    tail = tail.replace(/;\s*$/, '')
    if (!tail || /^(const|let|var|function|class|if|for|while|do|switch|try|return|throw|import|export)\b/.test(tail)) continue
    if (/^[}\])]/.test(tail)) continue
    const src = `(async () => {\n${head}\nreturn (${tail}\n);\n})`
    try {
      // Some runtimes (Bun 1.3) compile vm.Script lazily, so a bad tail only
      // fails when it runs. new Function must parse its body now.
      new vm.Script(src)
      new Function(src)
      return { head, tail }
    } catch {
      // keep widening
    }
  }
  return { head: code, tail: null }
}

const BOOTSTRAP = String.raw`
(function (bridge, sendLog) {
  'use strict';
  const g = globalThis;
  const call = async (op, ...args) => {
    const raw = await bridge(op, JSON.stringify(args));
    const res = JSON.parse(raw);
    if (!res.ok) {
      const err = new Error(res.error);
      if (res.data !== undefined) err.data = res.data;
      throw err;
    }
    return res.value;
  };
  const fmt = (v) => {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.stack || String(v);
    try { return JSON.stringify(v, (k, x) => typeof x === 'bigint' ? String(x) : x instanceof Map ? Object.fromEntries(x) : x instanceof Set ? [...x] : x, 2); } catch { return String(v); }
  };
  const log = (...a) => sendLog(a.map(fmt).join(' '));
  g.console = { log, info: log, warn: log, error: log, debug: log, table: log, dir: log };
  g.print = log;

  g.read = (path, opts) => call('read', String(path), opts || {});
  g.write = (path, content) => call('write', String(path), typeof content === 'string' ? content : fmt(content));
  // oldText may be a string or a RegExp (/x/g replaces every match; $1 works in newText).
  g.edit = (path, oldText, newText, opts) => {
    const re = Object.prototype.toString.call(oldText) === '[object RegExp]' ? { source: oldText.source, flags: oldText.flags } : null;
    return call('edit', String(path), re ? '' : String(oldText), String(newText), { ...(opts || {}), ...(re ? { regex: re } : {}) });
  };
  g.exists = (path) => call('exists', String(path));
  g.grep = (pattern, opts) => call('grep', String(pattern), opts || {});
  g.glob = (pattern, opts) => call('glob', String(pattern), opts || {});
  g.tool = (name, input) => call('tool', String(name), input || {});
  g.tools = new Proxy({}, { get: (_, name) => typeof name === 'string' && name !== 'then' ? (input) => call('tool', name, input || {}) : undefined });
  g.describe = (name) => call('describe', String(name));
  g.findTools = (query, limit) => call('findTools', String(query || ''), limit || 8);
  g.agent = (prompt, opts) => call('agent', String(prompt), opts || {});
  g.web = { fetch: (url, prompt) => call('webFetch', String(url), prompt ? String(prompt) : ''), search: (q) => call('webSearch', String(q)) };
  g.browser = new Proxy({}, { get: (_, action) => typeof action === 'string' && action !== 'then' ? (input) => call('browser', action, input || {}) : undefined });
  g.sleep = (ms) => call('sleep', Number(ms) || 0);
  g.learn = (lesson, opts) => call('learn', String(lesson), opts || {});

  const memo = new Map();
  g.store = (key, value) => { memo.set(String(key), value === undefined ? undefined : JSON.parse(JSON.stringify(value))); return value; };
  g.load = (key) => memo.get(String(key));

  const SAFE = /^[A-Za-z0-9_\-./:=@%+,]+$/;
  const quote = (v) => {
    if (Array.isArray(v)) return v.map(quote).join(' ');
    const s = String(v);
    if (s === '') return "''";
    return SAFE.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'";
  };
  const shell = (command) => {
    let nothrow = false;
    let timeout;
    let cwd;
    let pending = null;
    const run = () => (pending ??= call('bash', command, { timeout, cwd }).then((r) => {
      const res = {
        command,
        stdout: r.stdout,
        stderr: r.stderr,
        exitCode: r.exitCode,
        ok: r.exitCode === 0,
        text() { return String(r.stdout).trim(); },
        lines() { return String(r.stdout).split('\n').filter(Boolean); },
        json() { return JSON.parse(r.stdout); },
        toString() { return String(r.stdout); },
      };
      if (!nothrow && r.exitCode !== 0) {
        const err = new Error('Command failed (exit ' + r.exitCode + '): ' + command + '\n' + String(r.stdout + (r.stderr ? '\n' + r.stderr : '')).slice(-2000));
        err.result = res;
        throw err;
      }
      return res;
    }));
    const sp = {
      nothrow() { nothrow = true; return sp; },
      timeout(ms) { timeout = ms; return sp; },
      cwd(dir) { cwd = String(dir); return sp; },
      then(a, b) { return run().then(a, b); },
      catch(b) { return run().catch(b); },
      finally(f) { return run().finally(f); },
      text() { return run().then((r) => r.text()); },
      lines() { return run().then((r) => r.lines()); },
      json() { return run().then((r) => r.json()); },
    };
    return sp;
  };
  g.$ = (strings, ...values) => {
    if (typeof strings === 'string') return shell(strings);
    let cmd = strings[0];
    for (let i = 0; i < values.length; i++) cmd += quote(values[i]) + strings[i + 1];
    return shell(cmd);
  };
  g.sh = (command) => shell(String(command));
})
`

type Session = { context: vm.Context; setLogSink: (fn: (s: string) => void) => void; setBridge: (fn: BridgeHandler) => void }

const sessions = new Map<string, Session>()

function createSession(): Session {
  let logSink: (s: string) => void = () => {}
  let handler: BridgeHandler = async () => {
    throw new Error('Code Mode bridge not ready')
  }
  const context = vm.createContext(Object.create(null), {
    name: 'maximo-code-mode',
    codeGeneration: { strings: true, wasm: false },
  })
  // These two host functions are captured by the bootstrap closure only;
  // they never become globals the script can reach.
  const bridge = (op: string, argsJson: string): Promise<string> =>
    (async () => {
      try {
        const args = JSON.parse(argsJson) as unknown[]
        const value = await handler(op, args)
        return JSON.stringify({ ok: true, value: value === undefined ? null : value })
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        const data = (e as { data?: unknown })?.data
        return JSON.stringify({ ok: false, error: message, data })
      }
    })()
  const sendLog = (s: string) => logSink(String(s))
  const install = new vm.Script(BOOTSTRAP, { filename: 'code-mode-bootstrap.js' }).runInContext(context) as (
    b: typeof bridge,
    l: typeof sendLog,
  ) => void
  install(bridge, sendLog)
  return {
    context,
    setLogSink: fn => {
      logSink = fn
    },
    setBridge: fn => {
      handler = fn
    },
  }
}

export function resetCodeSession(key: string): void {
  sessions.delete(key)
}

/** Serialise a script's value for the model, inside its own realm. */
const SERIALIZE = new vm.Script(
  String.raw`(v) => {
    const seen = new WeakSet();
    if (v === undefined) return undefined;
    if (typeof v === 'string') return v;
    try {
      return JSON.stringify(v, (k, x) => {
        if (typeof x === 'bigint') return String(x);
        if (typeof x === 'function') return '[function ' + (x.name || 'anonymous') + ']';
        if (x instanceof Error) return { error: x.message };
        if (x instanceof Map) return Object.fromEntries(x);
        if (x instanceof Set) return [...x];
        if (x && typeof x === 'object') { if (seen.has(x)) return '[circular]'; seen.add(x); }
        return x;
      }, 2);
    } catch (e) { return String(v); }
  }`,
)

export async function runScript(opts: {
  sessionKey: string
  code: string
  bridge: BridgeHandler
  timeoutMs: number
  signal?: AbortSignal
}): Promise<SandboxResult> {
  let session = sessions.get(opts.sessionKey)
  if (!session) {
    session = createSession()
    sessions.set(opts.sessionKey, session)
  }
  const logs: string[] = []
  let logChars = 0
  let calls = 0
  let finished = false
  session.setLogSink(s => {
    if (finished) return
    if (logChars > MAX_LOG_CHARS) return
    logChars += s.length
    logs.push(logChars > MAX_LOG_CHARS ? `${s.slice(0, 2_000)}\n… (further output dropped)` : s)
  })
  session.setBridge(async (op, args) => {
    if (finished) throw new Error('This script has already finished or timed out')
    if (opts.signal?.aborted) throw new Error('Interrupted by the user')
    calls++
    return opts.bridge(op, args)
  })

  const { head, tail } = splitForReturn(opts.code)
  const source = `(async () => {\n${head}\n${tail !== null ? `return (${tail}\n);` : ''}\n})()`
  let script: vm.Script
  try {
    script = new vm.Script(source, { filename: 'code.js' })
  } catch (e) {
    finished = true
    return { value: undefined, hasValue: false, logs, calls, error: `SyntaxError: ${(e as Error).message}` }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => resolve('timeout'), opts.timeoutMs)
  })
  const aborted = new Promise<'aborted'>(resolve => {
    if (opts.signal?.aborted) resolve('aborted')
    opts.signal?.addEventListener('abort', () => resolve('aborted'), { once: true })
  })
  try {
    const running = script.runInContext(session.context, { timeout: Math.min(opts.timeoutMs, 30_000) }) as Promise<unknown>
    const outcome = await Promise.race([
      running.then(
        v => ({ kind: 'value' as const, v }),
        e => ({ kind: 'error' as const, e }),
      ),
      timeout,
      aborted,
    ])
    if (outcome === 'timeout') {
      return { value: undefined, hasValue: false, logs, calls, timedOut: true, error: `Timed out after ${Math.round(opts.timeoutMs / 1000)}s` }
    }
    if (outcome === 'aborted') {
      return { value: undefined, hasValue: false, logs, calls, error: 'Interrupted by the user' }
    }
    if (outcome.kind === 'error') {
      const e = outcome.e as { message?: string; stack?: string; name?: string }
      // The message, plus only the stack frames inside the script itself
      // (code.js:line): frames from the bridge or the CLI bundle are noise.
      const head = `${e?.name ?? 'Error'}: ${e?.message ?? String(e)}`
      const frames = String(e?.stack ?? '').split('\n').filter(l => /^\s*at /.test(l) && /\bcode\.js:\d+/.test(l)).slice(0, 3)
      const message = [head, ...frames].join('\n')
      return { value: undefined, hasValue: false, logs, calls, error: message }
    }
    const serialize = SERIALIZE.runInContext(session.context) as (v: unknown) => string | undefined
    const value = serialize(outcome.v)
    // A top-level `return x` works too: the script runs inside an async function.
    return { value, hasValue: value !== undefined, logs, calls }
  } catch (e) {
    return { value: undefined, hasValue: false, logs, calls, error: (e as Error).message }
  } finally {
    finished = true
    if (timer) clearTimeout(timer)
  }
}
