import { describe, expect, test, beforeEach, afterEach } from 'bun:test'
import {
  applyLeanContext,
  getLeanContextConfig,
  LEAN_CONTEXT_DEFAULTS,
  LEAN_CONTEXT_LARGE_WINDOW_DEFAULTS,
  resetLeanContextState,
} from './leanContext.js'
import { TurnSpinGuard } from './spinGuard.js'
import type { Message } from '../../types/message.js'

const savedEnv = { ...process.env }

beforeEach(() => {
  resetLeanContextState()
})

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key]
  }
  Object.assign(process.env, savedEnv)
})

describe('Lean Context scaling and placeholder', () => {
  test('uses large-window defaults for 1M Maximo Atlas models', () => {
    process.env.MAXIMO_SYNTAX_USE_OPENAI = '1'
    const cfg = getLeanContextConfig('maximo-atlas-1.7')
    expect(cfg.keepRecent).toBe(LEAN_CONTEXT_LARGE_WINDOW_DEFAULTS.keepRecent)
    expect(cfg.minContextTokens).toBe(LEAN_CONTEXT_LARGE_WINDOW_DEFAULTS.minContextTokens)
    expect(cfg.hardTokens).toBe(LEAN_CONTEXT_LARGE_WINDOW_DEFAULTS.hardTokens)
  })

  test('uses standard defaults for smaller-window models and honors env overrides', () => {
    process.env.MAXIMO_SYNTAX_USE_OPENAI = '1'
    const std = getLeanContextConfig('gpt-4o')
    expect(std.keepRecent).toBe(LEAN_CONTEXT_DEFAULTS.keepRecent)
    expect(std.minContextTokens).toBe(LEAN_CONTEXT_DEFAULTS.minContextTokens)

    process.env.MAXIMO_SYNTAX_LEAN_KEEP_RECENT = '18'
    const custom = getLeanContextConfig('maximo-atlas-1.7')
    expect(custom.keepRecent).toBe(18)
  })

  test('aged placeholder tells the model not to blindly re-run trimmed outputs', () => {
    const big = 'x'.repeat(20_000) // ~5000 tokens
    const messages: Message[] = []
    for (let i = 0; i < 4; i++) {
      messages.push({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'Read', input: { file_path: `/tmp/f${i}.txt` } }] },
      } as unknown as Message)
      messages.push({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: big }] },
      } as unknown as Message)
    }

    const res = applyLeanContext(messages, undefined, {
      enabled: true,
      keepRecent: 2,
      minTokens: 100,
      batchTokens: 1_000,
      minContextTokens: 1_000,
      cacheRatio: 0,
      hardTokens: 2_000,
    })
    expect(res.newlyMasked).toBe(2)
    const firstResult = ((res.messages[1] as unknown as { message: { content: Array<{ content: string }> } }).message.content[0]!).content
    expect(firstResult).toContain('[Lean Context:')
    expect(firstResult).not.toContain('Run it again if you need it.')
    expect(firstResult).toContain('Use what you already gathered from it')
  })
})

describe('TurnSpinGuard', () => {
  test('triggers soft then firm reminder when re-reading the same unchanged file', () => {
    const guard = new TurnSpinGuard()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/censor_probe.txt' } }])).toBeNull()
    expect(guard.observeRound([{ name: 'Bash', input: { command: 'cat /work/censor_probe.txt' } }])).toBeNull()
    const soft = guard.observeRound([{ name: 'Bash', input: { command: 'head -n 50 /work/censor_probe.txt' } }])
    expect(soft?.level).toBe('soft')
    expect(soft?.repeatedTarget).toBe('/work/censor_probe.txt')

    // Spaced by >= 3 rounds before firm reminder
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/censor_probe.txt' } }])).toBeNull()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/other.txt' } }])).toBeNull()
    const firm = guard.observeRound([{ name: 'Read', input: { file_path: '/work/censor_probe.txt' } }])
    expect(firm?.level).toBe('firm')
  })

  test('resets counter when a file is edited so edit-verify loops never false-trigger', () => {
    const guard = new TurnSpinGuard()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/app.ts' } }])).toBeNull()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/app.ts' } }])).toBeNull()
    expect(guard.observeRound([{ name: 'Edit', input: { file_path: '/work/app.ts' } }])).toBeNull()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/app.ts' } }])).toBeNull()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/app.ts' } }])).toBeNull()
  })

  test('triggers when model repeatedly announces wrapping up while still running read tools', () => {
    const guard = new TurnSpinGuard()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/a.txt' } }], 'I have everything, one final quick check.')).toBeNull()
    expect(guard.observeRound([{ name: 'Read', input: { file_path: '/work/b.txt' } }], 'Wrapping up after one last check.')).toBeNull()
    const soft = guard.observeRound([{ name: 'Read', input: { file_path: '/work/c.txt' } }], 'All evidence is in, last pass before writing the report.')
    expect(soft?.level).toBe('soft')
  })
})
