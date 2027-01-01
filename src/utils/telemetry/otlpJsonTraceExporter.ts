/**
 * A9: a small OTLP/HTTP JSON trace exporter with no extra dependencies.
 *
 * OTEL_EXPORTER_OTLP_PROTOCOL=http/json used to load
 * @opentelemetry/exporter-trace-otlp-http, which is not a dependency, so
 * trace export failed at startup. This exporter speaks the same protocol
 * (POST {endpoint}/v1/traces with the OTLP JSON body) using fetch, so traces
 * reach any standard collector (OpenTelemetry Collector, Jaeger, Tempo,
 * Honeycomb, Langfuse and the like). It is used when that package is absent.
 */
import type { ExportResult } from '@opentelemetry/core'
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base'

type AnyValue =
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number }
  | { arrayValue: { values: AnyValue[] } }

type KeyValue = { key: string; value: AnyValue }

const SUCCESS = 0
const FAILED = 1

function toAnyValue(value: unknown): AnyValue {
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: value }
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toAnyValue) } }
  }
  return { stringValue: String(value) }
}

export function toKeyValues(
  attributes: Record<string, unknown> | undefined,
): KeyValue[] {
  if (!attributes) return []
  return Object.entries(attributes)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([key, v]) => ({ key, value: toAnyValue(v) }))
}

function hrTimeToNanos(time: [number, number]): string {
  return (BigInt(time[0]) * 1_000_000_000n + BigInt(time[1])).toString()
}

/** The OTLP JSON request body for a batch of finished spans. */
export function toOtlpJson(spans: ReadableSpan[]): unknown {
  const byResource = new Map<unknown, Map<string, ReadableSpan[]>>()
  for (const span of spans) {
    const scope = span.instrumentationScope
    const scopeKey = `${scope?.name ?? ''}@${scope?.version ?? ''}`
    let scopes = byResource.get(span.resource)
    if (!scopes) {
      scopes = new Map()
      byResource.set(span.resource, scopes)
    }
    const list = scopes.get(scopeKey) ?? []
    list.push(span)
    scopes.set(scopeKey, list)
  }
  return {
    resourceSpans: [...byResource.entries()].map(([resource, scopes]) => ({
      resource: {
        attributes: toKeyValues(
          (resource as { attributes?: Record<string, unknown> } | undefined)
            ?.attributes,
        ),
      },
      scopeSpans: [...scopes.values()].map(list => ({
        scope: {
          name: list[0]!.instrumentationScope?.name ?? '',
          version: list[0]!.instrumentationScope?.version ?? '',
        },
        spans: list.map(span => {
          const ctx = span.spanContext()
          const parentId = span.parentSpanContext?.spanId
          return {
            traceId: ctx.traceId,
            spanId: ctx.spanId,
            ...(parentId ? { parentSpanId: parentId } : {}),
            name: span.name,
            // OTLP span kinds are the API's values plus one.
            kind: (span.kind ?? 0) + 1,
            startTimeUnixNano: hrTimeToNanos(span.startTime),
            endTimeUnixNano: hrTimeToNanos(span.endTime),
            attributes: toKeyValues(span.attributes),
            events: (span.events ?? []).map(event => ({
              name: event.name,
              timeUnixNano: hrTimeToNanos(event.time),
              attributes: toKeyValues(event.attributes),
            })),
            status: {
              code: span.status?.code ?? 0,
              ...(span.status?.message ? { message: span.status.message } : {}),
            },
          }
        }),
      })),
    })),
  }
}

/** Where traces go: the traces endpoint as given, or {endpoint}/v1/traces. */
export function getOtlpTracesUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const tracesEndpoint = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim()
  if (tracesEndpoint) return tracesEndpoint
  const base = (env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() ||
    'http://localhost:4318').replace(/\/+$/, '')
  return `${base}/v1/traces`
}

export class OtlpJsonTraceExporter implements SpanExporter {
  private readonly pending = new Set<Promise<void>>()
  private stopped = false

  constructor(
    private readonly options: {
      url?: string
      headers?: () => Promise<Record<string, string>>
      timeoutMs?: number
    } = {},
  ) {}

  export(
    spans: ReadableSpan[],
    resultCallback: (result: ExportResult) => void,
  ): void {
    if (this.stopped || spans.length === 0) {
      resultCallback({ code: this.stopped ? FAILED : SUCCESS })
      return
    }
    const send = this.send(spans).then(
      () => resultCallback({ code: SUCCESS }),
      (error: unknown) =>
        resultCallback({
          code: FAILED,
          error: error instanceof Error ? error : new Error(String(error)),
        }),
    )
    this.pending.add(send)
    void send.finally(() => this.pending.delete(send))
  }

  private async send(spans: ReadableSpan[]): Promise<void> {
    const headers = {
      'Content-Type': 'application/json',
      ...((await this.options.headers?.()) ?? {}),
    }
    const response = await fetch(this.options.url ?? getOtlpTracesUrl(), {
      method: 'POST',
      headers,
      body: JSON.stringify(toOtlpJson(spans)),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
    })
    if (!response.ok) {
      throw new Error(`OTLP trace export failed: HTTP ${response.status}`)
    }
  }

  async forceFlush(): Promise<void> {
    await Promise.allSettled([...this.pending])
  }

  async shutdown(): Promise<void> {
    await this.forceFlush()
    this.stopped = true
  }
}
