import { describe, expect, test } from 'bun:test'
import {
  effectiveAgentPermissionMode as eff,
  isPermissionModeCapped,
  uncappedAgentPermissionMode,
} from './agentPermissions.js'

describe('A3: effectiveAgentPermissionMode', () => {
  test('no request keeps the parent mode', () => {
    expect(eff('default', undefined)).toBe('default')
    expect(eff('plan', undefined)).toBe('plan')
  })

  test('an agent can narrow the parent mode', () => {
    expect(eff('default', 'plan')).toBe('plan')
    expect(eff('default', 'dontAsk')).toBe('dontAsk')
    expect(eff('default', 'bubble')).toBe('bubble')
  })

  test('an agent can never widen the parent mode', () => {
    expect(eff('default', 'bypassPermissions')).toBe('default')
    expect(eff('default', 'acceptEdits')).toBe('default')
    expect(eff('plan', 'acceptEdits')).toBe('plan')
    expect(eff('plan', 'default')).toBe('plan')
    expect(eff('dontAsk', 'default')).toBe('dontAsk')
  })

  test('a parent in acceptEdits, auto or bypassPermissions keeps its mode, as before', () => {
    expect(eff('acceptEdits', 'plan')).toBe('acceptEdits')
    expect(eff('bypassPermissions', 'default')).toBe('bypassPermissions')
    expect(eff('auto', 'bypassPermissions')).toBe('auto')
  })

  test('capped is reported only when the request was lowered', () => {
    expect(isPermissionModeCapped('default', 'bypassPermissions')).toBe(true)
    expect(isPermissionModeCapped('default', 'plan')).toBe(false)
    expect(isPermissionModeCapped('acceptEdits', 'plan')).toBe(false)
  })

  test('teammates keep the earlier rule', () => {
    expect(uncappedAgentPermissionMode('default', 'acceptEdits')).toBe('acceptEdits')
    expect(uncappedAgentPermissionMode('acceptEdits', 'plan')).toBe('acceptEdits')
  })
})
