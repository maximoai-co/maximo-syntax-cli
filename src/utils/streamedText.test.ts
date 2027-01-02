import { describe, expect, test } from 'bun:test'
import { StreamedText } from './streamedText.js'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('StreamedText', () => {
  test('shows finished lines only, the first one at once', () => {
    const seen: (string | null)[] = []
    const text = new StreamedText(lines => seen.push(lines))
    text.append('Hello ')
    text.append('there')
    expect(seen).toEqual([])
    text.append('.\nNext')
    expect(seen).toEqual(['Hello there.\n'])
    expect(text.text).toBe('Hello there.\nNext')
  })

  test('many quick lines become few updates, and the last finished line is never lost', async () => {
    const seen: (string | null)[] = []
    const text = new StreamedText(lines => seen.push(lines), 20)
    for (let i = 0; i < 500; i++) text.append(`line ${i}\n`)
    text.append('unfinished')
    expect(seen).toEqual(['line 0\n'])
    await sleep(60)
    expect(seen.length).toBe(2)
    expect(seen[1]!.endsWith('line 499\n')).toBe(true)
  })

  test('clearing is immediate, once, and stops a waiting update', async () => {
    const seen: (string | null)[] = []
    const text = new StreamedText(lines => seen.push(lines), 20)
    text.append('a\n')
    text.append('b\n')
    text.clear()
    text.clear()
    expect(seen).toEqual(['a\n', null])
    expect(text.text).toBeNull()
    await sleep(50)
    expect(seen).toEqual(['a\n', null])
    text.append('new\n')
    expect(seen.at(-1)).toBe('new\n')
  })

  test('clearing text that was never shown reports nothing', () => {
    const seen: (string | null)[] = []
    const text = new StreamedText(lines => seen.push(lines))
    text.append('half a line')
    text.clear()
    expect(seen).toEqual([])
  })
})
