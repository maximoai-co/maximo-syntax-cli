/**
 * Stops a sub-agent that is going in circles.
 *
 * Sub-agents have no turn limit by default, because a number of steps can't
 * tell a long job from a stuck one. This looks at what each step brought back
 * instead. A step that brings anything new, or changes anything, starts the
 * count again, so long work that moves forward is never stopped.
 *
 * Only two things count as going nowhere:
 *
 * - the same call with the same answer as before ("repeat"), and
 * - reading or searching files where every line was already seen ("reread").
 *   This catches the same file read again with cat, head, sed or Read.
 *
 * "Before" means the last 30 steps: older results are trimmed from a long
 * agent's memory, so looking something up again much later is honest work.
 *
 * Waiting (sleep, waiting for a task or another agent) never counts.
 *
 * The agent is reminded twice while it is happening. If it still goes on, the
 * run ends with its work so far (outcome partial_stuck), and the main agent is
 * told why and can continue it.
 *
 * Pure state for one run, so tests can pin it down.
 */
import { createHash } from 'node:crypto'

export type StuckCall = {
  id?: string
  name: string
  input?: Record<string, unknown> | null
  /** The tool says this call changes nothing. */
  readOnly?: boolean
  /** The call's tool_result content, as sent to the model. */
  result: unknown
}

export type StuckStop = {
  kind: 'repeat' | 'reread'
  /** The step it kept doing, in a few words. */
  step: string
  /** How many steps in a row brought nothing new. */
  steps: number
}

/** A repeat is certain, so it weighs twice as much as a re-read. */
const REPEAT_WEIGHT = 2
const REREAD_WEIGHT = 1
/** 4 repeats or 8 re-reads in a row. */
export const FIRST_REMINDER_AT = 8
/** 8 repeats or 16 re-reads in a row. */
export const SECOND_REMINDER_AT = 16
/** 12 repeats or 24 re-reads in a row, after both reminders. */
export const STOP_AT = 24
/** Steps the agent gets to react after the last reminder. */
const ROOM_TO_REACT = 3

/** Output with fewer lines than this says too little to call it a re-read. */
const MIN_LINES = 3
/** A header or counter may differ while the rest was all seen before. */
const NEW_LINE_ALLOWANCE = 0.02
const MAX_LINES_PER_RESULT = 5_000
/** How long something counts as already seen, in steps. */
export const REMEMBERS = 30
const MAX_LINES_KEPT = 150_000

const FILE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const WAITING_TOOLS = new Set([
  'Sleep',
  'TaskOutput',
  'BashOutput',
  'AgentOutputTool',
  'TaskGet',
  'TaskList',
  'Crew',
  'SendMessage',
  'AskUserQuestion',
])
const WAITING_COMMAND = /(?:^|[;&|(\s])(?:sleep|wait|inotifywait|watch|Start-Sleep|Wait-[A-Z]\w*)(?:\s|;|$)|\btail\b[^|;&]*\s(?:-\w*[fF]|--follow)\b/
const UNCHANGED = /^(?:<[^>]+>\s*)?File unchanged since last read\b/

export function isWaitingCall(call: Pick<StuckCall, 'name' | 'input'>): boolean {
  if (WAITING_TOOLS.has(call.name)) return true
  const input = call.input ?? {}
  if (SHELL_TOOLS.has(call.name)) {
    return typeof input.command === 'string' && WAITING_COMMAND.test(input.command)
  }
  // Tools of other makers: browser_wait_for, { action: "wait" }.
  if (/(?:^|[_.-])(?:wait|sleep|poll)/i.test(call.name)) return true
  return ['action', 'command', 'op', 'type'].some(
    key => typeof input[key] === 'string' && /^(?:wait|sleep|poll)/i.test(input[key] as string),
  )
}

const hash = (text: string): string => createHash('sha1').update(text).digest('base64')

/** Keys in a fixed order, so the same input always reads the same. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      // What a shell step is called in the app is not part of what it does.
      .filter(([key, v]) => v !== undefined && key !== 'description')
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, v]) => `${JSON.stringify(key)}:${stable(v)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** Times and durations change on every run without meaning anything new. */
const withoutTimes = (text: string): string =>
  text
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?/g, '<time>')
    .replace(/\b\d{1,2}:\d\d:\d\d(?:[.,]\d+)?\b/g, '<time>')
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|µs|us|ns|s|sec|secs|seconds?)\b/g, '<took>')

type Output = { text: string; media: string }

function outputOf(result: unknown): Output {
  if (typeof result === 'string') return { text: result, media: '' }
  if (!Array.isArray(result)) return { text: result == null ? '' : stable(result), media: '' }
  let text = ''
  let media = ''
  for (const block of result as Array<Record<string, unknown>>) {
    if (block?.type === 'text' && typeof block.text === 'string') text += `${block.text}\n`
    // A new picture is something new, even when the words beside it are not.
    else media += hash(stable(block))
  }
  return { text, media }
}

/** The lines that say something, without the line numbers tools put in front. */
function linesOf(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split('\n')) {
    if (out.length >= MAX_LINES_PER_RESULT) break
    const line = raw
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;]*m/g, '')
      .replace(/^\s*(?:[^\s:]+:)?\d+(?:→|\t|:|-)/, '')
      .trim()
    if (line.length >= 3 && /[\p{L}\p{N}]/u.test(line)) out.push(line)
  }
  return out
}

const lineKey = (line: string): number => {
  // FNV-1a over the line and its length: cheap, and a clash only makes one
  // line look seen.
  let h = 0x811c9dc5 ^ line.length
  for (let i = 0; i < line.length; i++) h = Math.imul(h ^ line.charCodeAt(i), 0x01000193)
  return h >>> 0
}

function nameStep(call: StuckCall): string {
  const input = call.input ?? {}
  const what = [input.command, input.file_path, input.path, input.pattern, input.url, input.query].find(
    v => typeof v === 'string' && v.trim() !== '',
  ) as string | undefined
  const label = what ? `${call.name}: ${what.replace(/\s+/g, ' ').trim()}` : call.name
  return label.length > 140 ? `${label.slice(0, 137)}...` : label
}

type Verdict = 'new' | 'repeat' | 'reread' | 'unclear'

export class StuckCheck {
  private answers = new Map<string, { answer: string; at: number }>()
  /** Line -> the step it was last seen in. */
  private seen = new Map<number, number>()
  private score = 0
  private idle = 0
  private repeats = 0
  private reminders = 0
  private rounds = 0
  private remindedAt = -ROOM_TO_REACT
  private step = ''

  /** One round: every tool call of one model response, with its answer. */
  observeRound(calls: StuckCall[]): { remind?: string; stop?: StuckStop } {
    this.rounds++
    this.tidy()
    const verdicts: Verdict[] = []
    let named: StuckCall | undefined
    for (const call of calls) {
      if (isWaitingCall(call)) continue
      const verdict = this.judge(call)
      verdicts.push(verdict)
      if (verdict === 'repeat' || (verdict === 'reread' && !named)) named = call
    }
    if (verdicts.length === 0) return {}
    if (verdicts.includes('new')) {
      this.startAgain()
      return {}
    }
    if (!named) return {}

    const repeat = verdicts.includes('repeat') && !verdicts.includes('reread')
    this.score += repeat ? REPEAT_WEIGHT : REREAD_WEIGHT
    this.idle++
    if (repeat) this.repeats++
    this.step = nameStep(named)

    if (
      this.score >= STOP_AT &&
      this.reminders >= 2 &&
      this.rounds - this.remindedAt >= ROOM_TO_REACT
    ) {
      return {
        stop: {
          kind: this.repeats * 2 >= this.idle ? 'repeat' : 'reread',
          step: this.step,
          steps: this.idle,
        },
      }
    }
    if (this.reminders === 0 && this.score >= FIRST_REMINDER_AT) {
      this.reminders = 1
      this.remindedAt = this.rounds
      return {
        remind:
          `Loop check: your last ${this.idle} steps brought back nothing new (latest: ${this.step}). ` +
          `If you are waiting for something, use one command that waits for it. ` +
          `Otherwise try a different approach, or finish with what you have.`,
      }
    }
    if (this.reminders === 1 && this.score >= SECOND_REMINDER_AT && this.rounds - this.remindedAt >= ROOM_TO_REACT) {
      this.reminders = 2
      this.remindedAt = this.rounds
      return {
        remind:
          `Your last ${this.idle} steps still brought back nothing new (latest: ${this.step}). ` +
          `If this goes on you will be paused and your work handed back unfinished. ` +
          `Do something different now, or write your result: what is done, what is left and what is in the way.`,
      }
    }
    return {}
  }

  /**
   * Another check reminded the agent in this round. That counts as the first
   * reminder; the second one, which says it will be paused, is always ours.
   */
  noteReminder(): void {
    if (this.score === 0 || this.reminders > 0) return
    this.reminders = 1
    this.remindedAt = this.rounds
  }

  /** The conversation was summarised: reading things again is needed now. */
  forget(): void {
    this.answers.clear()
    this.seen.clear()
    this.startAgain()
  }

  /** Someone wrote to the agent: it gets room to act on that. */
  startOver(): void {
    this.startAgain()
  }

  private recent(at: number | undefined): boolean {
    return at !== undefined && this.rounds - at <= REMEMBERS
  }

  /** Lets go of what is too old to count. */
  private tidy(): void {
    if (this.rounds % REMEMBERS !== 0) return
    for (const [key, { at }] of this.answers) if (!this.recent(at)) this.answers.delete(key)
    for (const [key, at] of this.seen) if (!this.recent(at)) this.seen.delete(key)
  }

  private startAgain(): void {
    this.score = 0
    this.idle = 0
    this.repeats = 0
    this.reminders = 0
    this.step = ''
  }

  private judge(call: StuckCall): Verdict {
    const { text, media } = outputOf(call.result)
    const key = hash(`${call.name}\n${stable(call.input ?? {})}`)
    const answer = hash(withoutTimes(text)) + media
    const before = this.answers.get(key)
    this.answers.set(key, { answer, at: this.rounds })

    const looksAtFiles = FILE_TOOLS.has(call.name) || (SHELL_TOOLS.has(call.name) && call.readOnly === true)
    const lines = looksAtFiles && !media ? linesOf(text) : []
    let fresh = 0
    for (const line of lines) {
      const k = lineKey(line)
      if (!this.recent(this.seen.get(k))) fresh++
      if (this.seen.has(k) || this.seen.size < MAX_LINES_KEPT) this.seen.set(k, this.rounds)
    }

    if ((before?.answer === answer && this.recent(before.at)) || UNCHANGED.test(text.trim())) return 'repeat'
    if (!looksAtFiles || media || lines.length === 0) return 'new'
    if (fresh > Math.floor(lines.length * NEW_LINE_ALLOWANCE)) return 'new'
    return lines.length >= MIN_LINES ? 'reread' : 'unclear'
  }
}

const stuckStops = new Map<string, StuckStop>()

export function markStuck(agentId: string, stop: StuckStop): void {
  stuckStops.set(agentId, stop)
}

export function takeStuck(agentId: string): StuckStop | undefined {
  const v = stuckStops.get(agentId)
  stuckStops.delete(agentId)
  return v
}

/** "it kept repeating the same step (Bash: npm test) ..." for the main agent. */
export function describeStuck(stop: StuckStop | undefined): string {
  if (!stop) return 'its last steps brought nothing new'
  return stop.kind === 'repeat'
    ? `it kept repeating steps with the same result, ${stop.steps} in a row (latest: ${stop.step})`
    : `it kept re-reading what it had already seen, ${stop.steps} steps in a row (latest: ${stop.step})`
}

/** The same for a person, in the app. */
export function stuckForPeople(stop: StuckStop): string {
  return stop.kind === 'repeat'
    ? `Paused: it kept repeating the same step with the same result, ${stop.steps} times in a row. The main Agent was told why.`
    : `Paused: it kept re-reading what it had already seen, ${stop.steps} steps in a row. The main Agent was told why.`
}
