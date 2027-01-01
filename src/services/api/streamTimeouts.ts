/**
 * Timeouts that keep a model request from hanging on a dead connection.
 *
 * A streaming response can stop sending data without closing the
 * connection. The SDK and fetch timeouts only cover the wait for response
 * headers, so without a watchdog the CLI can sit there for many minutes.
 *
 * Two limits apply while a stream is open, for every provider:
 *   - first chunk: how long to wait for the first real data. Reasoning models
 *     and local models that are still loading can be slow here, so this is
 *     generous (5 minutes by default).
 *   - idle: how long the stream may go quiet after that (90 s by default).
 * These are separate from the overall request timeout (API_TIMEOUT_MS),
 * which no longer cuts off a long answer that is still arriving.
 *
 * Settings (shell or the `env` block of settings.json):
 *   MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS         idle limit in ms
 *   MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS  first-chunk limit in ms
 *   MAXIMO_SYNTAX_DISABLE_STREAM_WATCHDOG=1      turn both off
 * Older names still work: CLAUDE_STREAM_IDLE_TIMEOUT_MS for the idle limit,
 * and CLAUDE_ENABLE_STREAM_WATCHDOG=0 to turn the watchdog off.
 */

type Env = Record<string, string | undefined>

export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000
export const DEFAULT_STREAM_FIRST_CHUNK_TIMEOUT_MS = 300_000
/** Longest Retry-After the CLI will honour outside persistent mode. */
export const DEFAULT_MAX_RETRY_AFTER_MS = 5 * 60_000
/** Timeout for listing a provider's models. */
export const MODEL_LIST_TIMEOUT_MS = 15_000

export type StreamTimeouts = {
  enabled: boolean
  firstChunkMs: number
  idleMs: number
}

function positiveMs(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

function isFalsy(raw: string | undefined): boolean {
  return raw !== undefined && ['0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase())
}

function isTruthy(raw: string | undefined): boolean {
  return raw !== undefined && ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase())
}

export function getStreamTimeouts(env: Env = process.env): StreamTimeouts {
  const enabled = !(
    isTruthy(env.MAXIMO_SYNTAX_DISABLE_STREAM_WATCHDOG) ||
    isFalsy(env.MAXIMO_SYNTAX_ENABLE_STREAM_WATCHDOG) ||
    isFalsy(env.CLAUDE_ENABLE_STREAM_WATCHDOG)
  )
  const idleMs =
    positiveMs(env.MAXIMO_SYNTAX_STREAM_IDLE_TIMEOUT_MS) ??
    positiveMs(env.CLAUDE_STREAM_IDLE_TIMEOUT_MS) ??
    DEFAULT_STREAM_IDLE_TIMEOUT_MS
  const firstChunkMs =
    positiveMs(env.MAXIMO_SYNTAX_STREAM_FIRST_CHUNK_TIMEOUT_MS) ??
    Math.max(DEFAULT_STREAM_FIRST_CHUNK_TIMEOUT_MS, idleMs)
  return { enabled, firstChunkMs, idleMs }
}

export class StreamIdleTimeoutError extends Error {
  readonly phase: 'first_chunk' | 'idle'
  readonly timeoutMs: number
  constructor(phase: 'first_chunk' | 'idle', timeoutMs: number) {
    super(
      phase === 'first_chunk'
        ? `Stream idle timeout - no data received within ${Math.round(timeoutMs / 1000)}s of the request`
        : `Stream idle timeout - no chunks received for ${Math.round(timeoutMs / 1000)}s`,
    )
    this.name = 'StreamIdleTimeoutError'
    this.phase = phase
    this.timeoutMs = timeoutMs
  }
}

/**
 * Wraps a body reader so each read() fails with StreamIdleTimeoutError when
 * no data arrives in time. The first read uses the first-chunk limit, later
 * reads the idle limit. On timeout the reader is cancelled.
 */
export function readWithTimeouts<T>(
  reader: ReadableStreamDefaultReader<T>,
  timeouts: StreamTimeouts = getStreamTimeouts(),
): () => ReturnType<ReadableStreamDefaultReader<T>['read']> {
  let first = true
  return async () => {
    if (!timeouts.enabled) return reader.read()
    const phase = first ? 'first_chunk' : 'idle'
    const ms = first ? timeouts.firstChunkMs : timeouts.idleMs
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new StreamIdleTimeoutError(phase, ms)), ms)
        }),
      ])
      first = false
      return result
    } catch (error) {
      if (error instanceof StreamIdleTimeoutError) {
        reader.cancel(error).catch(() => {})
      }
      throw error
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
}

/** Longest Retry-After to honour, from MAXIMO_SYNTAX_MAX_RETRY_AFTER_MS. */
export function getMaxRetryAfterMs(env: Env = process.env): number {
  return positiveMs(env.MAXIMO_SYNTAX_MAX_RETRY_AFTER_MS) ?? DEFAULT_MAX_RETRY_AFTER_MS
}

/**
 * Parses a Retry-After header value: either seconds (RFC 9110 allows only
 * whole seconds, some servers send decimals) or an HTTP date. Returns
 * milliseconds to wait, or null when the value can't be read.
 */
export function parseRetryAfterMs(value: string | null | undefined, now: number = Date.now()): number | null {
  if (value === null || value === undefined) return null
  const v = value.trim()
  if (v === '') return null
  if (/^\d+(\.\d+)?$/.test(v)) {
    return Math.round(Number(v) * 1000)
  }
  // HTTP-date form, e.g. "Wed, 21 Oct 2015 07:28:00 GMT". Require letters so
  // things like "-5" (which Date.parse reads as a year) are rejected.
  if (!/[a-z]/i.test(v)) return null
  const at = Date.parse(v)
  if (Number.isNaN(at)) return null
  return Math.max(0, at - now)
}
