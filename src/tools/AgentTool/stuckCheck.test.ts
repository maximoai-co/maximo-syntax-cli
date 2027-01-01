import { describe, expect, test } from 'bun:test'
import { describeStuck, isWaitingCall, markStuck, StuckCheck, stuckForPeople, takeStuck, type StuckCall } from './stuckCheck.js'

const bash = (command: string, result: unknown, readOnly = false): StuckCall => ({ name: 'Bash', input: { command }, readOnly, result })
const read = (file_path: string, result: string, extra = {}): StuckCall => ({ name: 'Read', input: { file_path, ...extra }, readOnly: true, result })
const file = (name: string, n = 60) => Array.from({ length: n }, (_, i) => `${name} says line ${i} of it`)

/** Runs rounds until the check stops the agent or `max` is reached. */
function drive(check: StuckCheck, round: (i: number) => StuckCall[], max: number) {
  const reminders: number[] = []
  for (let i = 1; i <= max; i++) {
    const out = check.observeRound(round(i))
    if (out.remind) reminders.push(i)
    if (out.stop) return { stop: out.stop, at: i, reminders }
  }
  return { stop: undefined, at: max, reminders }
}

describe('a sub-agent going in circles', () => {
  test('the same call with the same answer: two reminders, then a stop', () => {
    const r = drive(new StuckCheck(), () => [bash('npm test', 'FAIL x\n1 failed in 2.1s')], 100)
    expect(r.reminders).toEqual([5, 9])
    expect(r.at).toBe(13)
    expect(r.stop).toEqual({ kind: 'repeat', step: 'Bash: npm test', steps: 12 })
  })

  test('times in the answer do not hide a repeat', () => {
    const r = drive(new StuckCheck(), i => [bash('npm test', `FAIL x\n1 failed in ${i}.3s at 2027-01-01T10:00:${String(i % 60).padStart(2, '0')}Z`)], 100)
    expect(r.at).toBe(13)
  })

  test('two calls taking turns are still a circle', () => {
    const r = drive(new StuckCheck(), i => [i % 2 ? bash('make a', 'error a') : bash('make b', 'error b')], 100)
    expect(r.at).toBe(14)
  })

  test('the same file read again in different ways', () => {
    const lines = file('notes')
    const ways = [
      (i: number) => bash(`cat notes.txt | head -${40 + i}`, lines.slice(0, 40 + (i % 20)).join('\n'), true),
      (i: number) => bash(`sed -n ${i},50p notes.txt`, lines.slice(i % 30, 50).join('\n'), true),
      (i: number) => read('notes.txt', lines.slice(i % 20).map((l, n) => `${String(n + 1).padStart(6)}→${l}`).join('\n'), { offset: i }),
      (i: number) => bash(`grep -n says notes.txt | tail -${20 + i}`, lines.slice(20).map((l, n) => `${n + 21}:${l}`).join('\n'), true),
    ]
    const check = new StuckCheck()
    check.observeRound([read('notes.txt', lines.join('\n'))])
    const r = drive(check, i => [ways[i % ways.length]!(i)], 100)
    expect(r.stop?.kind).toBe('reread')
    expect(r.reminders.length).toBe(2)
    expect(r.at).toBeGreaterThanOrEqual(20)
    expect(r.at).toBeLessThanOrEqual(26)
  })

  test('an unchanged file read again and again', () => {
    const check = new StuckCheck()
    check.observeRound([read('a.txt', file('a').join('\n'))])
    const r = drive(check, () => [read('a.txt', 'File unchanged since last read. The content from the earlier Read tool_result in this conversation is still current — refer to that instead of re-reading.')], 100)
    expect(r.stop?.kind).toBe('repeat')
  })

  test('undoing and redoing the same edit', () => {
    const edit = (a: string, b: string): StuckCall => ({ name: 'Edit', input: { file_path: 'x.ts', old_string: a, new_string: b }, result: 'The file x.ts has been updated.' })
    const r = drive(new StuckCheck(), i => [i % 2 ? edit('a', 'b') : edit('b', 'a')], 100)
    expect(r.at).toBe(14)
  })

  test('a reminder from the other loop check counts as the first; the warning is still said before a stop', () => {
    const check = new StuckCheck()
    const r = drive(check, i => {
      if (i === 4 || i === 7) check.noteReminder()
      return [bash('x', 'same')]
    }, 100)
    expect(r.reminders).toEqual([9])
    expect(r.at).toBe(13)
  })
})

describe('long work that moves forward', () => {
  test('1,000 steps with something new each time: never a word', () => {
    const r = drive(new StuckCheck(), i => [read(`src/${i}.ts`, file(`f${i}`).join('\n'))], 1_000)
    expect(r).toEqual({ stop: undefined, at: 1_000, reminders: [] })
  })

  test('edit, test, read for hundreds of rounds with the same failing test', () => {
    const r = drive(new StuckCheck(), i => {
      if (i % 3 === 0) return [{ name: 'Edit', input: { file_path: 'x.ts', old_string: `v${i}`, new_string: `v${i + 1}` }, result: 'The file x.ts has been updated.' }]
      return i % 3 === 1 ? [bash('npm test', 'FAIL x\nexpected 1 to be 2')] : [read('x.ts', file('x').join('\n'))]
    }, 900)
    expect(r).toEqual({ stop: undefined, at: 900, reminders: [] })
  })

  test('the same kind of job over many items, each answering only "ok"', () => {
    const r = drive(new StuckCheck(), i => [bash(`convert img_${i}.png img_${i}.webp`, 'ok')], 500)
    expect(r.reminders).toEqual([])
  })

  test('waiting for something, however long', () => {
    expect(isWaitingCall({ name: 'Bash', input: { command: 'sleep 30 && tail -5 build.log' } })).toBe(true)
    expect(isWaitingCall({ name: 'Bash', input: { command: 'tail -n 20 -f build.log' } })).toBe(true)
    expect(isWaitingCall({ name: 'Bash', input: { command: 'cat waiting-list.txt' } })).toBe(false)
    expect(isWaitingCall({ name: 'mcp__browser__browser_wait_for', input: {} })).toBe(true)
    expect(isWaitingCall({ name: 'mcp__x__do', input: { action: 'wait' } })).toBe(true)
    const r = drive(new StuckCheck(), () => [bash('sleep 30; tail -5 build.log', 'still building')], 300)
    expect(r.reminders).toEqual([])
  })

  test('the same click with a new picture each time', () => {
    const r = drive(new StuckCheck(), i => [{ name: 'mcp__browser__click', input: { ref: 'next' }, result: [{ type: 'text', text: 'Clicked' }, { type: 'image', source: { type: 'base64', data: `p${i}` } }] }], 300)
    expect(r.reminders).toEqual([])
  })

  test('a counter that moves', () => {
    const r = drive(new StuckCheck(), i => [bash('wc -l out.csv', `${i * 100} out.csv`, true)], 300)
    expect(r.reminders).toEqual([])
  })

  test('looking something up again much later', () => {
    const check = new StuckCheck()
    const r = drive(check, i => [read(`${i % 45}.ts`, file(`f${i % 45}`).join('\n'))], 400)
    expect(r.reminders).toEqual([])
  })

  test('one new thing starts the count again', () => {
    const r = drive(new StuckCheck(), i => [i % 10 === 0 ? bash(`step ${i}`, 'done') : bash('npm test', 'FAIL')], 400)
    expect(r.stop).toBeUndefined()
  })

  test('one call in a group that brings something new is enough', () => {
    const r = drive(new StuckCheck(), i => [bash('npm test', 'FAIL'), read(`${i}.ts`, file(`n${i}`).join('\n'))], 200)
    expect(r.reminders).toEqual([])
  })

  test('after the conversation is summarised, everything may be read again', () => {
    const check = new StuckCheck()
    const again = (n: number) => read(`${n}.ts`, file(`n${n}`).join('\n'))
    for (let n = 0; n < 40; n++) check.observeRound([again(n)])
    check.forget()
    const r = drive(check, i => [again(i - 1)], 40)
    expect(r.reminders).toEqual([])
  })
})

describe('what is said about it', () => {
  test('mark and take once, and plain words', () => {
    const stop = { kind: 'repeat' as const, step: 'Bash: npm test', steps: 12 }
    markStuck('a1', stop)
    expect(takeStuck('a1')).toEqual(stop)
    expect(takeStuck('a1')).toBeUndefined()
    expect(describeStuck(stop)).toContain('12 in a row (latest: Bash: npm test)')
    expect(stuckForPeople({ ...stop, kind: 'reread' })).toContain('re-reading what it had already seen')
  })
})
