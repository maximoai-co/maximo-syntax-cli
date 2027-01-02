import { eastAsianWidth } from 'get-east-asian-width'
import wrapAnsiNpm from 'wrap-ansi'

type WrapAnsiOptions = {
  hard?: boolean
  wordWrap?: boolean
  trim?: boolean
}

// wrap-ansi measures the whole current row again for every word it adds, with
// a grapheme segmenter and an emoji regex each time. While an answer streams,
// that was most of the time the interface spent working. Nearly every line on
// screen is plain text with colour codes, where each character is one column
// wide, so this file wraps those lines by counting, and remembers the rest.
//
// The output is the same as wrap-ansi's, character for character
// (fastWrap.test.ts compares the two). Anything this file is not sure about
// goes to wrap-ansi itself.
//
// One difference is on purpose: wrap-ansi counts symbols such as ✔ ✖ ⚠ as two
// columns. Terminals draw them in one, and stringWidth counts one.

const ESC = 0x1b
const LOWER_M = 0x6d

/** True for characters that are one column wide in every string they appear in. */
export function isPlainChar(code: number): boolean {
  if (code < 0x7f) return code >= 0x20
  return (
    (code >= 0xc0 && code <= 0x24f) || // accented Latin letters
    (code >= 0x2010 && code <= 0x2027) || // dashes, curly quotes, bullet, ellipsis
    (code >= 0x2500 && code <= 0x259f) || // box drawing and blocks
    (code >= 0x2600 && code <= 0x27bf && eastAsianWidth(code) === 1) // ✓ ✔ ✖ ⚠ ❯, not ✅
  )
}

/** Index of the `m` that ends the colour code starting at `start`, or -1. */
function colourCodeEnd(text: string, start: number): number {
  if (text.charCodeAt(start + 1) !== 0x5b) return -1
  for (let i = start + 2; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === LOWER_M) return i
    if (!((code >= 0x30 && code <= 0x39) || code === 0x3b)) return -1
  }
  return -1
}

/** Columns a plain line takes, or -1 when it holds anything else. */
export function plainWidth(line: string): number {
  let width = 0
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i)
    if (code === ESC) {
      i = colourCodeEnd(line, i)
      if (i === -1) return -1
    } else if (isPlainChar(code)) {
      width++
    } else {
      return -1
    }
  }
  return width
}

/** wrap-ansi's wrapWord for a plain word. Returns the width of the last row. */
function wrapPlainWord(
  rows: string[],
  word: string,
  columns: number,
  rowWidth: number,
): number {
  let visible = rowWidth
  let row = rows[rows.length - 1]!
  for (let i = 0; i < word.length; i++) {
    if (word.charCodeAt(i) === ESC) {
      const end = colourCodeEnd(word, i)
      row += word.slice(i, end + 1)
      i = end
      continue
    }
    if (visible + 1 <= columns) {
      row += word[i]
    } else {
      rows[rows.length - 1] = row
      row = word[i]!
      rows.push(row)
      visible = 0
    }
    visible++
    if (visible === columns && i < word.length - 1) {
      rows[rows.length - 1] = row
      row = ''
      rows.push(row)
      visible = 0
    }
  }
  rows[rows.length - 1] = row
  // A last row of nothing but colour codes belongs to the row above it.
  if (!visible && row.length > 0 && rows.length > 1) {
    rows.pop()
    rows[rows.length - 1] += row
    return plainWidth(rows[rows.length - 1]!)
  }
  return visible
}

/** The code that ends a style, as ansi-styles lists them. */
function closingCode(open: number): number | undefined {
  if (open === 1 || open === 2) return 22
  if (open === 3 || open === 4 || (open >= 7 && open <= 9)) return open + 20
  if (open === 53) return 55
  if ((open >= 30 && open <= 37) || (open >= 90 && open <= 97)) return 39
  if ((open >= 40 && open <= 47) || (open >= 100 && open <= 107)) return 49
  return undefined
}

/** Closes the open colour before each line break and opens it again after. */
function carryColours(rows: string[]): string {
  const text = rows.join('\n')
  if (rows.length === 1 || !text.includes('\x1b')) return text
  const simpleCode = /\[(\d+)m/g
  let found: RegExpExecArray | null | undefined
  let open: number | undefined
  let out = ''
  let copied = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === ESC) {
      // Like wrap-ansi: the first code with a single number from here on. It
      // can be a later one, when this code has several numbers (true colour).
      if (found === undefined || (found !== null && found.index <= i)) {
        simpleCode.lastIndex = i
        found = simpleCode.exec(text)
      }
      if (found) {
        const value = Number.parseFloat(found[1]!)
        open = value === 39 ? undefined : value
      }
    } else if (code === 0x0a) {
      const close = open ? closingCode(open) : undefined
      if (close) {
        out += `${text.slice(copied, i)}\x1b[${close}m\n\x1b[${open}m`
        copied = i + 1
      }
    }
  }
  return out + text.slice(copied)
}

/** One plain line, wrapped as wrap-ansi does with { trim: false, hard: true }. */
function wrapPlainLine(line: string, columns: number): string {
  const rows = ['']
  let rowWidth = 0
  const words = line.split(' ')
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!
    const width = plainWidth(word)
    if (index !== 0) {
      if (rowWidth >= columns) {
        rows.push('')
        rowWidth = 0
      }
      rows[rows.length - 1] += ' '
      rowWidth++
    }
    if (width > columns) {
      const remaining = columns - rowWidth
      const startingHere = 1 + Math.floor((width - remaining - 1) / columns)
      const startingNext = Math.floor((width - 1) / columns)
      if (startingNext < startingHere) {
        rows.push('')
        rowWidth = 0
      }
      rowWidth = wrapPlainWord(rows, word, columns, rowWidth)
      continue
    }
    if (rowWidth + width > columns && rowWidth > 0 && width > 0) {
      rows.push('')
      rowWidth = 0
    }
    rows[rows.length - 1] += word
    rowWidth += width
  }
  return carryColours(rows)
}

// Lines already wrapped. While text streams in, only its last lines are new.
const MAX_LINES = 4096
const MAX_CACHED_LENGTH = 4096
const wrapped = new Map<string, string>()

function wrapLine(
  line: string,
  columns: number,
  options: WrapAnsiOptions,
): string {
  const exact = options.trim === false && options.hard === true && options.wordWrap !== false
  const width = exact && columns >= 1 && Number.isInteger(columns) ? plainWidth(line) : -1
  // A plain line that fits is already its own answer.
  if (width !== -1 && width <= columns) return line

  const keep = line.length <= MAX_CACHED_LENGTH
  const key = keep
    ? `${columns}|${options.trim === false ? 0 : 1}${options.hard ? 1 : 0}${options.wordWrap === false ? 0 : 1}|${line}`
    : ''
  const hit = keep ? wrapped.get(key) : undefined
  if (hit !== undefined) return hit

  const result =
    width !== -1 ? wrapPlainLine(line, columns) : wrapAnsiNpm(line, columns, options)
  if (keep) {
    if (wrapped.size >= MAX_LINES) wrapped.clear()
    wrapped.set(key, result)
  }
  return result
}

/** wrap-ansi, with the same output and far less work. */
export function fastWrap(
  input: string,
  columns: number,
  options: WrapAnsiOptions = {},
): string {
  const text = String(input).normalize().replaceAll('\r\n', '\n')
  if (!text.includes('\n')) return wrapLine(text, columns, options)
  return text
    .split('\n')
    .map(line => wrapLine(line, columns, options))
    .join('\n')
}
