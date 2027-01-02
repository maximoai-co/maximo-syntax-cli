import { describe, expect, test } from 'bun:test'
import { stringWidthJavaScript } from './stringWidth.js'

// Node uses the JavaScript count and Bun its own. Both have to say what a
// terminal draws, or everything after the symbol lands in the wrong column.
describe('stringWidth on Node', () => {
  test('symbols that terminals draw in one column count as one', () => {
    for (const char of ['✳', '✔', '✖', '⚠', '☀', '❤', '✂', '☎', '✓', '❯']) {
      expect(stringWidthJavaScript(char)).toBe(1)
      expect(stringWidthJavaScript(`${char} 12 passed`)).toBe(11)
      expect(stringWidthJavaScript(`\x1b[32m${char}\x1b[39m`)).toBe(1)
    }
  })

  test('emoji still count as two, also when a variation selector makes them so', () => {
    for (const text of ['✅', '❌', '👍', '👨‍👩‍👧', '⚠️', '❤️', '👍🏽', '🇳🇬', '1️⃣']) {
      expect(stringWidthJavaScript(text)).toBe(2)
    }
  })

  test('every symbol and dingbat counts as Bun counts it', () => {
    for (let code = 0x2600; code <= 0x27bf; code++) {
      // These got wide in Unicode 16; Bun does not know it yet.
      if ((code >= 0x2630 && code <= 0x2637) || (code >= 0x268a && code <= 0x268f)) continue
      for (const text of [String.fromCharCode(code), `a ${String.fromCharCode(code)} b`, `${String.fromCharCode(code)}\ufe0e`]) {
        expect(stringWidthJavaScript(text)).toBe(Bun.stringWidth(text, { ambiguousIsNarrow: true }))
      }
    }
  })
})
