import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { getGlobalConfig, saveGlobalConfig } from '../../utils/config.js'
import { isAtlasOnly, maximoDefaultModel, MAXIMO_STARTER_MODEL, needsPlanForModel, newestAtlas, rememberAtlasOnly } from './planAccess.js'

const before = process.env.OPENAI_MODEL
const setFree = (value?: string) => saveGlobalConfig(current => ({ ...current, maximoFreeModel: value }))

beforeEach(() => setFree(undefined))
afterEach(() => {
  setFree(undefined)
  if (before === undefined) delete process.env.OPENAI_MODEL
  else process.env.OPENAI_MODEL = before
})

describe('what an account covers', () => {
  test('reads it from the usage answer, and says nothing when the answer does not', () => {
    const answer = (plan: string, payAsYouGo: boolean) => ({ data: { plan, credits: { payAsYouGo } } })
    expect(isAtlasOnly(answer('free', false))).toBe(true)
    expect(isAtlasOnly(answer('free', true))).toBe(false)
    expect(isAtlasOnly(answer('plus', false))).toBe(false)
    expect(isAtlasOnly({})).toBeUndefined()
    expect(isAtlasOnly(null)).toBeUndefined()
    expect(isAtlasOnly({ data: { plan: 'free' } })).toBeUndefined()
  })

  test('picks the newest Atlas by number, not by spelling', () => {
    expect(newestAtlas(['maximo-atlas-1.6', 'maximo-atlas-1.10', 'maximo-atlas-1.9', 'maximo-pandora-4'])).toBe('maximo-atlas-1.10')
    expect(newestAtlas(['maximo-atlas-1.5-ultra-fast', 'maximo-pandora-4'])).toBe('maximo-atlas-1.6')
    expect(newestAtlas([])).toBe('maximo-atlas-1.6')
  })

  test('a Free account starts on Atlas, and goes back after buying a plan', () => {
    process.env.OPENAI_MODEL = MAXIMO_STARTER_MODEL
    rememberAtlasOnly(true, ['maximo-atlas-1.7', 'maximo-pandora-4'])
    expect(maximoDefaultModel()).toBe('maximo-atlas-1.7')
    expect(process.env.OPENAI_MODEL).toBe('maximo-atlas-1.7')
    rememberAtlasOnly(true) // the usage answer carries no model list
    expect(getGlobalConfig().maximoFreeModel).toBe('maximo-atlas-1.7')
    rememberAtlasOnly(false)
    expect(maximoDefaultModel()).toBe(MAXIMO_STARTER_MODEL)
    expect(process.env.OPENAI_MODEL).toBe(MAXIMO_STARTER_MODEL)
  })

  test('a model the person set stays', () => {
    process.env.OPENAI_MODEL = 'maximo-pandora-4'
    rememberAtlasOnly(true)
    expect(process.env.OPENAI_MODEL).toBe('maximo-pandora-4')
  })

  test('only a refusal about the model switches models', () => {
    expect(needsPlanForModel({ error: { error: { type: 'plan_limit_reached', code: 'plan_required', message: 'x' } } })).toBe(true)
    expect(needsPlanForModel({ error: { error: { type: 'insufficient_credits', code: 'insufficient_credits', message: 'x' } } })).toBe(true)
    expect(needsPlanForModel({ error: { error: { type: 'plan_limit_reached', code: 'five_hour_limit', message: 'x' } } })).toBe(false)
    expect(needsPlanForModel(new Error('402'))).toBe(false)
  })
})
