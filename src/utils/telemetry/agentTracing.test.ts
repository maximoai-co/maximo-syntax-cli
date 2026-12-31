import { describe, expect, test } from 'bun:test'
import { isAgentStreamTextOn, isAgentStreamEventProgress } from '../../tools/AgentTool/agentStreamText.js'
import { isAgentTracingSettingOn } from './agentTracing.js'
import { getOtlpTracesUrl, toKeyValues, toOtlpJson } from './otlpJsonTraceExporter.js'

describe('A9: switches are off by default', () => {
  test('agent tracing: setting, then env overrides', () => {
    expect(isAgentTracingSettingOn({}, {})).toBe(false)
    expect(isAgentTracingSettingOn({ agentTracing: true }, {})).toBe(true)
    expect(isAgentTracingSettingOn({ agentTracing: true }, { MAXIMO_SYNTAX_AGENT_TRACING: '0' })).toBe(false)
    expect(isAgentTracingSettingOn({}, { MAXIMO_SYNTAX_AGENT_TRACING: '1' })).toBe(true)
    expect(isAgentTracingSettingOn({ agentTracing: 'yes' }, {})).toBe(false)
  })

  test('sub-agent text streaming: setting, then env overrides', () => {
    expect(isAgentStreamTextOn({}, {})).toBe(false)
    expect(isAgentStreamTextOn({ agentStreamText: true }, {})).toBe(true)
    expect(isAgentStreamTextOn({ agentStreamText: true }, { MAXIMO_SYNTAX_STREAM_AGENT_TEXT: 'false' })).toBe(false)
    expect(isAgentStreamTextOn({}, { MAXIMO_SYNTAX_STREAM_AGENT_TEXT: 'true' })).toBe(true)
    expect(isAgentStreamEventProgress({ type: 'agent_stream_event', event: {} })).toBe(true)
    expect(isAgentStreamEventProgress({ type: 'agent_progress' })).toBe(false)
    expect(isAgentStreamEventProgress(null)).toBe(false)
  })
})

describe('A9: built-in OTLP JSON trace exporter', () => {
  test('endpoint: traces endpoint as given, else base plus /v1/traces', () => {
    expect(getOtlpTracesUrl({})).toBe('http://localhost:4318/v1/traces')
    expect(getOtlpTracesUrl({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c:4318/' })).toBe('http://c:4318/v1/traces')
    expect(getOtlpTracesUrl({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c', OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://t/x' })).toBe('http://t/x')
  })

  test('attribute values use OTLP types', () => {
    expect(toKeyValues({ s: 'a', i: 3, d: 0.5, b: true, arr: ['x'], u: undefined })).toEqual([
      { key: 's', value: { stringValue: 'a' } },
      { key: 'i', value: { intValue: '3' } },
      { key: 'd', value: { doubleValue: 0.5 } },
      { key: 'b', value: { boolValue: true } },
      { key: 'arr', value: { arrayValue: { values: [{ stringValue: 'x' }] } } },
    ])
  })

  test('spans are grouped by resource and scope, with ids, parent, times and status', () => {
    const resource = { attributes: { 'service.name': 'maximo-syntax' } }
    const span = (name: string, spanId: string, parent?: string) => ({
      name,
      kind: 0,
      resource,
      instrumentationScope: { name: 'scope', version: '1' },
      spanContext: () => ({ traceId: 't'.repeat(32), spanId }),
      parentSpanContext: parent ? { spanId: parent } : undefined,
      startTime: [1, 5] as [number, number],
      endTime: [2, 0] as [number, number],
      attributes: { 'gen_ai.agent.name': 'reviewer' },
      events: [],
      status: { code: 2, message: 'boom' },
    })
    const body = toOtlpJson([span('invoke_agent reviewer', 'a'), span('execute_tool Glob', 'b', 'a')] as never) as any
    expect(body.resourceSpans).toHaveLength(1)
    expect(body.resourceSpans[0].resource.attributes[0]).toEqual({ key: 'service.name', value: { stringValue: 'maximo-syntax' } })
    const spans = body.resourceSpans[0].scopeSpans[0].spans
    expect(body.resourceSpans[0].scopeSpans[0].scope).toEqual({ name: 'scope', version: '1' })
    expect(spans[0]).toMatchObject({ spanId: 'a', name: 'invoke_agent reviewer', kind: 1, startTimeUnixNano: '1000000005', endTimeUnixNano: '2000000000', status: { code: 2, message: 'boom' } })
    expect(spans[0].parentSpanId).toBeUndefined()
    expect(spans[1].parentSpanId).toBe('a')
  })
})
