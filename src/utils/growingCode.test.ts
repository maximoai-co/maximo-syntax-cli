import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { highlight } from 'cli-highlight'
import { GrowingCode } from './growingCode.js'


const root = join(import.meta.dir, '..', '..')

// Marks each coloured part in the text itself, line by line as chalk does.
// Real colours depend on the terminal the tests run in, and without them every
// block would look the same and prove nothing.
const mark = (name: string) => (text: string) =>
  text
    .split('\n')
    .map(line => (line ? `<${name}>${line}</${name}>` : line))
    .join('\n')
const theme = Object.fromEntries(
  ['keyword', 'string', 'comment', 'doctag', 'number', 'title', 'function', 'class', 'built_in', 'literal', 'attr', 'tag', 'name', 'subst', 'meta', 'params'].map(
    name => [name, mark(name)],
  ),
)
const colour = (language: string) => (code: string) => highlight(code, { language, theme })

const long = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join('\n')
const SAMPLES: [string, string][] = [
  ['ts', readFileSync(join(root, 'src/ink/fastWrap.ts'), 'utf8')],
  ['ts', readFileSync(join(root, 'src/utils/growingCode.ts'), 'utf8')],
  ['js', `/*\n${long(90, i => ` * note ${i} const return "x"`)}\n */\n${long(60, i => `const v${i} = \`a\n\${b}\n\`;`)}`],
  ['python', `${long(40, i => `def f${i}(x):\n    """Doc\n    string ${i}"""\n    return x * ${i}  # note`)}`],
  ['bash', long(120, i => (i % 7 ? `echo "step ${i}" && ls -la` : `# part ${i}\n`))],
  ['html', `<ul>\n${long(150, i => `  <li class="row">${i}</li>`)}\n</ul>`],
  ['plaintext', long(200, i => `   plain ${i}`)],
]

describe('GrowingCode', () => {
  test.each(SAMPLES)('%s: line by line it has the colours of the whole block', (language, code) => {
    const format = colour(language)
    const growing = new GrowingCode()
    const lines = code.split('\n')
    for (let n = 1; n <= lines.length; n++) {
      const soFar = lines.slice(0, n).join('\n')
      const tail = growing.update(soFar, format, [language])
      if (n % 9 !== 0 && n !== lines.length) continue
      expect([...growing.parts, tail].join('\n')).toBe(format(soFar))
    }
    for (const part of growing.parts) expect(part).not.toBe('')
    if (language !== 'plaintext') expect(format(code)).toContain('</')
  })

  test('little is coloured again, however long the block gets', () => {
    let coloured = 0
    const growing = new GrowingCode()
    const format = (code: string) => {
      coloured += code.split('\n').length
      return code
    }
    const lines = Array.from({ length: 2000 }, (_, i) => `line ${i}`)
    let text = ''
    for (const line of lines) {
      text += line + '\n'
      growing.update(text, format, [])
    }
    expect(coloured / lines.length).toBeLessThan(40)
  })

  test('other text or other colours start again', () => {
    const growing = new GrowingCode()
    const code = long(200, i => `line ${i}`)
    growing.update(code, c => c, ['dark'])
    expect(growing.parts.length).toBe(1)
    expect(growing.update('short', c => c, ['dark'])).toBe('short')
    expect(growing.parts.length).toBe(0)
    growing.update(code, c => c, ['dark'])
    const light = growing.update(code, c => c.toUpperCase(), ['light'])
    expect([...growing.parts, light].join('\n')).toBe(code.toUpperCase())
  })
})
