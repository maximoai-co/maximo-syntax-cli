import { expect, test } from 'bun:test'
import { splitForReturn } from './sandbox.js'

test('a last line with two statements is not returned as one value', () => {
  const code = 'agent("do it", { type: "slowpoke" }); await sleep(60000)'
  expect(splitForReturn(code)).toEqual({ head: code, tail: null })
})

test('a last expression is still returned', () => {
  expect(splitForReturn('const a = 1\na + 1')).toEqual({ head: 'const a = 1', tail: 'a + 1' })
})
