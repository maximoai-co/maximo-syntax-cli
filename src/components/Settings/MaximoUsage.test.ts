import { expect, test } from 'bun:test'
import { creditsText, resetsText } from './MaximoUsage.js'

const credits = (over = {}) => ({ enabled: false, balance: 0, paying: false, payAsYouGo: false, ...over })

test('the credits line says what happens at a limit', () => {
  expect(creditsText({ plan: 'plus', credits: credits({ balance: 4.2, enabled: true }) })).toBe('$4.20 in API credits. They take over at a limit.')
  expect(creditsText({ plan: 'plus', credits: credits({ balance: 4.2 }) })).toBe('$4.20 in API credits. They stay untouched at a limit.')
  expect(creditsText({ plan: 'plus', credits: credits() })).toStartWith('No API credits.')
  expect(creditsText({ plan: 'free', credits: credits() })).toBe('')
  expect(creditsText({ plan: 'free', credits: credits({ enabled: true }) })).toStartWith('Your API credits are used up.')
  expect(creditsText({ plan: 'free', credits: credits({ balance: 15.78, payAsYouGo: true, enabled: true }) })).toBe('You pay as you go. $15.78 in API credits left.')
})

test('banked resets name the one that expires first', () => {
  const expires_at = new Date(Date.now() + 40 * 86400e3).toISOString()
  expect(resetsText({ resets: [] })).toBe('')
  expect(resetsText({ resets: [{ id: 'a', expires_at }] })).toStartWith('1 banked reset. It expires ')
  expect(resetsText({ resets: [{ id: 'a', expires_at }, { id: 'b', expires_at }] })).toStartWith('2 banked resets. The first expires ')
})
