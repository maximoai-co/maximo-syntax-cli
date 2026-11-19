/**
 * Lessons — a small, ranked playbook the agent writes for itself
 * (Maximo Syntax 0.2.0).
 *
 * Inspired by Prime Agent's Continual Harness (small, evidence-backed edits to
 * durable harness state) and ACE's helpful/harmful-counted playbooks. When the
 * agent hits a failure and finds what works (the right test command, a flag a
 * provider rejects, a project quirk), it records a one-line lesson with the
 * Learn tool. Re-learning the same lesson reinforces it instead of adding a
 * duplicate; the best-ranked lessons are put into every new session's prompt
 * under a fixed token budget, so the harness gets better with use without the
 * prompt growing without bound.
 *
 * Project lessons live beside the project's auto-memory
 * (~/.maximo/projects/<project>/lessons.jsonl) so they never land in the
 * repository; global lessons live in ~/.maximo/lessons.jsonl. Both are plain
 * JSONL that a person can read and edit.
 */
import { randomUUID } from 'crypto'
import { appendFile, mkdir, readFile, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { getMaximoConfigHomeDir, isEnvDefinedFalsy } from '../../utils/envUtils.js'
import { getAutoMemPath } from '../../memdir/paths.js'

export type LessonScope = 'project' | 'global'

export type Lesson = {
  id: string
  lesson: string
  scope: LessonScope
  evidence?: string
  tags?: string[]
  created: string
  updated: string
  /** Times this lesson was (re)learned or confirmed useful. */
  helpful: number
  /** Times it was reported wrong; a lesson with harmful >= helpful is hidden. */
  harmful: number
  retired?: boolean
}

export const LESSON_MAX_CHARS = 280
const PROMPT_BUDGET_CHARS = 1_800 // ~450 tokens
const MAX_LESSONS_IN_PROMPT = 12

export function isLessonsEnabled(): boolean {
  return !isEnvDefinedFalsy(process.env.MAXIMO_SYNTAX_LESSONS)
}

export function lessonsPath(scope: LessonScope): string {
  if (scope === 'global') return join(getMaximoConfigHomeDir(), 'lessons.jsonl')
  // getAutoMemPath() is <config>/projects/<sanitized project>/memory/
  return join(dirname(getAutoMemPath().replace(/\/+$/, '')), 'lessons.jsonl')
}

async function readScope(scope: LessonScope): Promise<Lesson[]> {
  let raw = ''
  try {
    raw = await readFile(lessonsPath(scope), 'utf8')
  } catch {
    return []
  }
  // Later lines win for the same id (append-only updates).
  const byId = new Map<string, Lesson>()
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const l = JSON.parse(line) as Lesson
      if (l && typeof l.id === 'string' && typeof l.lesson === 'string') byId.set(l.id, { ...l, scope })
    } catch {
      // skip a damaged line
    }
  }
  return [...byId.values()]
}

export async function loadLessons(): Promise<Lesson[]> {
  const [project, global] = await Promise.all([readScope('project'), readScope('global')])
  return [...project, ...global].filter(l => !l.retired)
}

// Words in any language: the runtime's Unicode word breaker also splits
// scripts written without spaces (Chinese, Japanese, Thai), so no language's
// rules are hardcoded here.
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

function words(s: string): Set<string> {
  const out = new Set<string>()
  for (const seg of wordSegmenter.segment(s.normalize('NFKC').toLocaleLowerCase())) {
    if (seg.isWordLike) out.add(seg.segment)
  }
  return out
}

function similarity(a: string, b: string): number {
  const A = words(a)
  const B = words(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const w of A) if (B.has(w)) inter++
  return inter / Math.min(A.size, B.size)
}

function score(l: Lesson): number {
  const ageDays = (Date.now() - Date.parse(l.updated || l.created)) / 86_400_000
  const recency = Math.max(0, 1 - ageDays / 120)
  return l.helpful - 2 * l.harmful + recency + (l.scope === 'project' ? 0.5 : 0)
}

async function persist(l: Lesson): Promise<void> {
  const file = lessonsPath(l.scope)
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(l)}\n`, 'utf8')
}

export type LearnResult = { action: 'added' | 'reinforced' | 'updated' | 'retired'; lesson: Lesson }

export async function learn(input: {
  lesson: string
  scope?: LessonScope
  evidence?: string
  tags?: string[]
  replaces?: string
  wrong?: string
}): Promise<LearnResult> {
  const now = new Date().toISOString()
  const all = await loadLessons()

  // Report a lesson as wrong: count it against, retire it once it loses.
  if (input.wrong) {
    const target = all.find(l => l.id === input.wrong || l.id.startsWith(input.wrong!))
    if (!target) throw new Error(`No lesson with id ${input.wrong}`)
    const next = { ...target, harmful: target.harmful + 1, updated: now }
    if (next.harmful >= next.helpful) next.retired = true
    await persist(next)
    return { action: 'retired', lesson: next }
  }

  const text = input.lesson.replace(/\s+/g, ' ').trim().slice(0, LESSON_MAX_CHARS)
  if (!text) throw new Error('lesson is empty')
  const scope: LessonScope = input.scope ?? 'project'

  if (input.replaces) {
    const target = all.find(l => l.id === input.replaces || l.id.startsWith(input.replaces!))
    if (target) {
      const next: Lesson = { ...target, lesson: text, evidence: input.evidence ?? target.evidence, updated: now, helpful: target.helpful + 1 }
      await persist(next)
      return { action: 'updated', lesson: next }
    }
  }

  const dup = all
    .filter(l => l.scope === scope)
    .map(l => ({ l, s: similarity(l.lesson, text) }))
    .sort((x, y) => y.s - x.s)[0]
  if (dup && dup.s >= 0.8) {
    const next: Lesson = { ...dup.l, helpful: dup.l.helpful + 1, updated: now, evidence: input.evidence ?? dup.l.evidence }
    await persist(next)
    return { action: 'reinforced', lesson: next }
  }

  const fresh: Lesson = {
    id: randomUUID().slice(0, 8),
    lesson: text,
    scope,
    evidence: input.evidence?.slice(0, 400),
    tags: input.tags?.slice(0, 6),
    created: now,
    updated: now,
    helpful: 1,
    harmful: 0,
  }
  await persist(fresh)
  return { action: 'added', lesson: fresh }
}

/** Rewrite a scope file keeping only the latest line per lesson. */
export async function compactLessons(scope: LessonScope): Promise<void> {
  const lessons = await readScope(scope)
  await mkdir(dirname(lessonsPath(scope)), { recursive: true })
  await writeFile(lessonsPath(scope), lessons.map(l => JSON.stringify(l)).join('\n') + (lessons.length ? '\n' : ''), 'utf8')
}

/** The "# Lessons" system-prompt section, or null when there are none. */
export async function loadLessonsPrompt(): Promise<string | null> {
  if (!isLessonsEnabled()) return null
  let lessons: Lesson[]
  try {
    lessons = await loadLessons()
  } catch {
    return null
  }
  const ranked = lessons.filter(l => l.helpful > l.harmful).sort((a, b) => score(b) - score(a))
  const lines: string[] = []
  let used = 0
  for (const l of ranked) {
    if (lines.length >= MAX_LESSONS_IN_PROMPT) break
    const line = `- [${l.id}${l.scope === 'global' ? ' · global' : ''}${l.helpful > 1 ? ` · ×${l.helpful}` : ''}] ${l.lesson}`
    if (used + line.length > PROMPT_BUDGET_CHARS) break
    lines.push(line)
    used += line.length
  }
  const intro =
    '# Lessons\nShort lessons you recorded in earlier sessions with the Learn tool. Apply them; if one proves wrong, call Learn with `wrong` set to its id.'
  const howTo =
    'When you hit a failure and find what works (a command, flag, path, API quirk or project convention that will come up again), record it in one line with Learn. Re-learning reinforces it.'
  if (!lines.length) return `# Lessons\n${howTo}`
  const more = ranked.length > lines.length ? `\n(${ranked.length - lines.length} more not shown.)` : ''
  return `${intro}\n${lines.join('\n')}${more}\n${howTo}`
}
