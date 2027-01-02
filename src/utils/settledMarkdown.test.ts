import { beforeAll, describe, expect, test } from 'bun:test'
import { marked, type Token } from 'marked'
import { configureMarked, formatToken } from './markdown.js'
import { SettledMarkdown } from './settledMarkdown.js'

// The rows the whole text gives when it is formatted in one go: the way a
// finished message is drawn. null stands for a table, drawn on its own.
function rowsAtOnce(tokens: Token[]): (string[] | null)[] {
  const out: (string[] | null)[] = []
  let text = ''
  const flush = () => {
    if (text.trim()) out.push(text.trim().split('\n'))
    text = ''
  }
  for (const token of tokens) {
    if (token.type === 'table') {
      flush()
      out.push(null)
    } else text += formatToken(token, 'dark')
  }
  flush()
  return out
}

function rowsInPieces(settled: SettledMarkdown): (string[] | null)[] {
  return settled.format('dark', null).flatMap(piece => {
    if (piece.type === 'table') return [null]
    const parts = [...piece.parts, piece.last.trimEnd()]
    // An empty text takes no row in the interface, so there must be none.
    for (const part of piece.parts) expect(part).not.toBe('')
    return piece.parts.length === 0 && !piece.last.trim() ? [] : [parts.flatMap(part => part.split('\n'))]
  })
}

const BLOCKS = [
  'A paragraph with **bold** text and `code`.\n\n',
  'Two lines\nin one paragraph.\n\n',
  '# Title\n\n',
  '## Heading\nstraight into text\n\n',
  '- one\n- two\n  - three\n\n',
  '1. first\n2. second\n\n',
  '- loose\n\n- list\n\n',
  '```js\nconst a = 1;\n\nconst b = 2;\n```\n\n',
  '```\nplain\n```\n',
  '---\n\n',
  '---\n',
  '> quoted\n> twice\n\n',
  '| a | b |\n|---|---|\n| 1 | 2 |\n\n',
  '\n\n\n',
  '<div>html</div>\n\n',
  'Ends without a gap.\n',
  '   \n',
]

beforeAll(() => configureMarked())

describe('SettledMarkdown', () => {
  test('blocks added one by one give the same rows as the whole text', () => {
    let seed = 5
    const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
    for (let round = 0; round < 3000; round++) {
      let text = ''
      for (let n = 1 + Math.floor(next() * 9); n > 0; n--) text += BLOCKS[Math.floor(next() * BLOCKS.length)]
      const tokens = marked.lexer(text)
      const settled = new SettledMarkdown()
      for (let i = 0; i < tokens.length; ) {
        const count = 1 + Math.floor(next() * 3)
        settled.add(tokens.slice(i, i + count))
        i += count
        if (next() < 0.5) expect(rowsInPieces(settled)).toEqual(rowsAtOnce(tokens.slice(0, i)))
      }
      expect(rowsInPieces(settled)).toEqual(rowsAtOnce(tokens))
    }
  })

  test('a finished part never changes when more is added', () => {
    const settled = new SettledMarkdown()
    settled.add(marked.lexer('One.\n\nTwo.\n\nThree.\n\n'))
    const piece = settled.format('dark', null)[0]!
    if (piece.type !== 'text') throw new Error('expected text')
    const before = [...piece.parts]
    settled.add(marked.lexer('Four.\n\nFive.\n\n'))
    settled.format('dark', null)
    expect(piece.parts.slice(0, before.length)).toEqual(before)
    expect(piece.parts.length).toBeGreaterThan(before.length)
  })

  test('a new theme formats everything again', () => {
    const settled = new SettledMarkdown()
    settled.add(marked.lexer('Some `code` here.\n\nMore `code`.\n\n'))
    const count = settled.format('dark', null).length
    expect(settled.format('light', null).length).toBe(count)
    expect(settled.size).toBe(4)
  })
})
