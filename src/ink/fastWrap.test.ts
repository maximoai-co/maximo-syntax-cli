import { describe, expect, test } from 'bun:test'
import wrapAnsiNpm from 'wrap-ansi'
import { fastWrap, isPlainChar } from './fastWrap.js'
import { stringWidthJavaScript } from './stringWidth.js'

// A small seeded generator, so a failure can be repeated.
function random(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

const PIECES = [
  'a', 'the', 'total', 'checkout', 'src/components/PromptInput.tsx', ' ', ' ', ' ', '  ', '   ',
  'x'.repeat(31), '-', '- ', '…', '“quoted”', 'é', 'naïve', '│', '└─', '█',
  '\x1b[1m', '\x1b[22m', '\x1b[31m', '\x1b[39m', '\x1b[38;2;34;211;238m', '\x1b[48;5;12m', '\x1b[49m', '\x1b[0m', '\x1b[m', '\x1b[2m',
]
const ODD = ['漢字', '👍', '👨‍👩‍👧', '⚠️', '✓', '❯', '✅', '\t', '\u200d', 'e\u0301', '\x1b]8;;https://maximoai.co\x07link\x1b]8;;\x07', '\x1b[2K', '\x1b', '\u00a0', '\u00ad', '‼', '\r']

// FAST_WRAP_LINES=60000 checks more of them. wrap-ansi itself is the slow part.
const LINES = Number(process.env.FAST_WRAP_LINES) || 15_000

const show = (s: string) => JSON.stringify(s)

describe('fastWrap', () => {
  test('every character counted as plain is one column for wrap-ansi too', () => {
    for (let code = 0; code <= 0xffff; code++) {
      if (!isPlainChar(code)) continue
      const char = String.fromCharCode(code)
      if (char === ' ') continue
      // ✔ and the like: wrap-ansi says two, terminals and stringWidth say one.
      if (/\p{Emoji}/u.test(char) && code > 0x7f) {
        expect(stringWidthJavaScript(char)).toBe(1)
        expect(fastWrap(char + char, 1, { trim: false, hard: true })).toBe(`${char}\n${char}`)
        expect(fastWrap(char + char, 2, { trim: false, hard: true })).toBe(char + char)
        continue
      }
      if (wrapAnsiNpm(char + char, 1, { trim: false, hard: true }) !== `${char}\n${char}` || wrapAnsiNpm(char + char, 2, { trim: false, hard: true }) !== char + char) {
        throw new Error(`U+${code.toString(16)} is not one plain column`)
      }
    }
  })

  test('plain lines wrap exactly as wrap-ansi wraps them', () => {
    const next = random(33)
    for (let i = 0; i < LINES; i++) {
      let line = ''
      for (let n = Math.floor(next() * 24); n > 0; n--) line += PIECES[Math.floor(next() * PIECES.length)]
      const columns = 1 + Math.floor(next() * (next() < 0.5 ? 12 : 90))
      const options = { trim: false, hard: true }
      const got = fastWrap(line, columns, options)
      const want = wrapAnsiNpm(line, columns, options)
      if (got !== want) throw new Error(`columns ${columns}\nline ${show(line)}\ngot  ${show(got)}\nwant ${show(want)}`)
    }
  }, 60_000)

  test('lines with wide, joined or unusual characters do too, in every mode', () => {
    const next = random(7)
    const modes = [{ trim: false, hard: true }, { trim: true, hard: true }, { hard: true }, { trim: false }, { trim: false, hard: true, wordWrap: false }, {}]
    for (let i = 0; i < LINES / 3; i++) {
      let text = ''
      for (let n = Math.floor(next() * 16); n > 0; n--) {
        const from = next() < 0.2 ? ODD : PIECES
        text += from[Math.floor(next() * from.length)]
        if (next() < 0.08) text += next() < 0.5 ? '\n' : '\r\n'
      }
      const columns = 1 + Math.floor(next() * 60)
      const options = modes[Math.floor(next() * modes.length)]!
      const got = fastWrap(text, columns, options)
      const want = wrapAnsiNpm(text, columns, options)
      if (got !== want) throw new Error(`columns ${columns} ${JSON.stringify(options)}\ntext ${show(text)}\ngot  ${show(got)}\nwant ${show(want)}`)
    }
  }, 60_000)

  test('every style code is closed and opened again at a line break', () => {
    for (let code = 0; code <= 110; code++) {
      const line = `\x1b[${code}mone two three four\x1b[0m five six`
      const options = { trim: false, hard: true }
      expect(fastWrap(line, 8, options)).toBe(wrapAnsiNpm(line, 8, options))
    }
  })

  test('a width that is not a whole number of columns gives the same answer', () => {
    for (const columns of [-3, 0, 0.5, 7.5, Number.POSITIVE_INFINITY]) {
      const options = { trim: false, hard: true }
      const line = 'some words that are longer than the row they go in'
      expect(fastWrap(line, columns, options)).toBe(wrapAnsiNpm(line, columns, options))
    }
  })
})
