/**
 * The crew: the sub-agents one main session has working for it.
 *
 * With the crew on, every agent the main session starts runs in the
 * background under a short name. Agents and the main session can see who is
 * working, read each other's work, message each other and share notes, and a
 * host (Kydanet) gets one approval per group of agents plus live events.
 *
 * This file holds the state and the rules. It knows nothing about tools, app
 * state or the output stream: those are handed in, so it can be tested alone.
 *
 * Environment: MAXIMO_SYNTAX_CREW=1 turns it on (off by default).
 */
import { AbortError } from '../../utils/errors.js'
import { isEnvTruthy } from '../../utils/envUtils.js'

export const MAIN = 'main'
export const EVERYONE = 'all'

/** How long a group waits for more agents once the model has stopped writing. */
const GROUP_SETTLE_MS = 60
/** How long a host may take to say whether a group may start. */
const APPROVAL_LIMIT_MS = 15 * 60_000
const NO_ANSWER =
  'Nobody answered whether sub-agents may start. Do the work yourself, one step at a time, and do not start sub-agents again for this request.'
const MAX_STEPS = 80
const MAX_TEXTS = 30
const MAX_NOTES = 50
const MAX_NOTE_CHARS = 1_000
const MAX_MESSAGE_CHARS = 8_000
const MAX_NAME_CHARS = 28

export function isCrewEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEnvTruthy(env.MAXIMO_SYNTAX_CREW)
}

export type CrewStatus = 'working' | 'done' | 'partial' | 'failed' | 'stopped'

export type CrewStep = {
  id: string
  tool: string
  label: string
  ok?: boolean
  at: number
}

export type CrewMember = {
  id: string
  name: string
  title: string
  agentType: string
  model: string
  effort?: string
  /** What the call asked for, so a continued agent keeps its model. */
  requestedModel?: string
  requestedEffort?: string
  background: boolean
  toolUseId?: string
  /** Agents started together. Their results reach the main session together. */
  group: string
  status: CrewStatus
  startedAt: number
  endedAt?: number
  steps: CrewStep[]
  stepCount: number
  texts: string[]
  tokens: number
  result?: string
  error?: string
  /** Set once the agent can no longer take a message. */
  closing: boolean
}

export type CrewNote = { from: string; text: string; at: number }

export type CrewEvent =
  | {
      event: 'start'
      id: string
      name: string
      title: string
      agent_type: string
      model: string
      effort?: string
      background: boolean
      tool_use_id?: string
      group: string
      prompt: string
      resumed: boolean
    }
  | { event: 'step'; id: string; step: { id: string; tool: string; label: string; input: Record<string, unknown> }; stats: CrewStats }
  | { event: 'step_done'; id: string; step_id: string; ok: boolean; output: string; stats: CrewStats }
  | { event: 'text'; id: string; text: string; stats: CrewStats }
  | { event: 'message'; from: string; to: string; text: string }
  | { event: 'note'; from: string; text: string }
  | { event: 'end'; id: string; status: Exclude<CrewStatus, 'working'>; result: string; error?: string; stats: CrewStats }

export type CrewStats = { tokens: number; tool_uses: number; duration_ms: number }

export type CrewCandidate = {
  toolUseId?: string
  name?: string
  title: string
  agentType: string
  model: string
  effort?: string
  prompt: string
}

/** What the host answers when asked whether a group of agents may start. */
export type CrewDecision =
  | { behavior: 'allow'; model?: string; effort?: string }
  | { behavior: 'deny'; message?: string }

export type CrewHost = {
  /** Shows one event to the host. */
  emit?: (event: CrewEvent) => void
  /** Asks the host about a whole group. Left out: agents start at once. */
  approve?: (
    request: { group: string; agents: CrewCandidate[]; running: number },
    signal: AbortSignal,
  ) => Promise<CrewDecision>
}

export type CrewLinks = {
  /** Puts a message in a working agent's inbox (read at its next step). */
  toAgent: (agentId: string, text: string) => void
  /** Puts a message in the main session's queue, and wakes it if it is idle. */
  toMain: (text: string) => void
}

type Group = {
  id: string
  candidates: CrewCandidate[]
  lastJoin: number
  decision: Promise<CrewDecision>
  settle: (d: CrewDecision) => void
  fail: (e: unknown) => void
  closed: boolean
  timer?: ReturnType<typeof setTimeout>
  signal: AbortSignal
}

type UsageLike = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

type MessageLike = {
  type: string
  uuid?: string
  /** Written by Syntax when a request failed, not by the model. */
  isApiErrorMessage?: boolean
  message?: { id?: string; content?: unknown; usage?: UsageLike }
}

export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

/** Shortens long strings in a tool's input so an event stays small. */
export function clipInput(input: unknown, max = 600): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 12)) {
    if (typeof value === 'string') out[key] = clip(value, max)
    else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value
    else {
      const json = safeJson(value)
      out[key] = json.length <= max ? value : clip(json, max)
    }
  }
  return out
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return ''
  }
}

/** "Analyze the pricing pages" → "analyze-pricing". */
export function crewNameFrom(raw: string): string {
  const words = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(w => w && !SMALL_WORDS.has(w))
  let name = ''
  for (const word of words) {
    const next = name ? `${name}-${word}` : word
    if (next.length > MAX_NAME_CHARS) break
    name = next
    if (name.split('-').length >= 2) break
  }
  return name || clip(words[0] ?? 'helper', MAX_NAME_CHARS).replace(/…$/, '')
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'with', 'from', 'by', 'at', 'or'])

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(b => (b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? String((b as { text?: unknown }).text ?? '') : ''))
    .filter(Boolean)
    .join('\n')
}

/** One plain line for a step, used when agents read each other's work. */
export function stepLabel(tool: string, input: Record<string, unknown>): string {
  const pick = ['description', 'file_path', 'path', 'pattern', 'query', 'url', 'command', 'title', 'action', 'prompt']
    .map(k => input[k])
    .find(v => typeof v === 'string' && v.trim())
  return pick ? `${tool}: ${clip(String(pick).replace(/\s+/g, ' ').trim(), 140)}` : tool
}

export class Crew {
  private readonly members = new Map<string, CrewMember>()
  private readonly notes: CrewNote[] = []
  private readonly groups = new Map<string, Group>()
  private readonly waiters = new Map<string, Set<() => void>>()
  /** Each response's own message, not a copy of its usage: a streamed one gets its final counts after it was seen. */
  private readonly usage = new Map<string, Map<string, { usage?: UsageLike }>>()
  /** Requests takeUsage() has already handed over. */
  private readonly counted = new Set<string>()
  /** The last request of an agent failed, in Syntax's words. */
  private readonly failures = new Map<string, string>()
  private readonly main: { texts: string[]; steps: CrewStep[] } = { texts: [], steps: [] }
  private mainStreaming = false
  private host: CrewHost = {}
  private links: CrewLinks = { toAgent: () => {}, toMain: () => {} }

  constructor(
    private readonly now: () => number = Date.now,
    private readonly approvalLimitMs = APPROVAL_LIMIT_MS,
  ) {}

  connect(host: CrewHost, links?: CrewLinks): void {
    this.host = host
    if (links) this.links = links
  }

  setLinks(links: CrewLinks): void {
    this.links = links
  }

  // ── Who is on the crew ──────────────────────────────────────────────────

  get(id: string | undefined): CrewMember | undefined {
    return id ? this.members.get(id) : undefined
  }

  list(): CrewMember[] {
    return [...this.members.values()]
  }

  working(): CrewMember[] {
    return this.list().filter(m => m.status === 'working')
  }

  /** Finds a member by name or id. The newest wins when a name repeats. */
  find(who: string): CrewMember | undefined {
    const wanted = who.trim().replace(/^@/, '')
    const byId = this.members.get(wanted)
    if (byId) return byId
    const lower = wanted.toLowerCase()
    return this.list()
      .reverse()
      .find(m => m.name.toLowerCase() === lower)
  }

  /** How a caller is shown to others: its name, or "main". */
  nameOf(agentId: string | undefined): string {
    if (!agentId) return MAIN
    return this.members.get(agentId)?.name ?? agentId
  }

  private uniqueName(wanted: string): string {
    const taken = new Set(this.list().map(m => m.name.toLowerCase()))
    taken.add(MAIN)
    taken.add(EVERYONE)
    for (const reserved of ['you', 'person', 'user']) taken.add(reserved)
    if (!taken.has(wanted)) return wanted
    for (let n = 2; ; n++) if (!taken.has(`${wanted}-${n}`)) return `${wanted}-${n}`
  }

  // ── Starting a group ────────────────────────────────────────────────────

  /** The main session's model started or stopped writing its message. */
  noteMainStreaming(streaming: boolean): void {
    this.mainStreaming = streaming
    if (!streaming) for (const g of this.groups.values()) this.armGroup(g)
  }

  /**
   * Every agent started in one message is one group, asked about once. The
   * answer is given when the message is complete, so the person sees all of
   * them. Without a host that approves, agents start at once.
   */
  async admit(groupId: string, candidate: CrewCandidate, signal: AbortSignal): Promise<CrewDecision> {
    if (!this.host.approve) return { behavior: 'allow' }
    if (signal.aborted) throw new AbortError()
    let group = this.groups.get(groupId)
    if (!group) {
      let settle!: (d: CrewDecision) => void
      let fail!: (e: unknown) => void
      const decision = new Promise<CrewDecision>((resolve, reject) => {
        settle = resolve
        fail = reject
      })
      // Every caller awaits this; the extra catch only stops a stray warning.
      decision.catch(() => {})
      group = { id: groupId, candidates: [], lastJoin: 0, decision, settle, fail, closed: false, signal }
      this.groups.set(groupId, group)
      // Old answers are only needed while their message is being run.
      if (this.groups.size > 20) {
        const oldest = [...this.groups.values()].find(g => g.closed && g.id !== groupId)
        if (oldest) this.groups.delete(oldest.id)
      }
    }
    if (!group.closed) {
      group.candidates.push(candidate)
      group.lastJoin = this.now()
      this.armGroup(group)
    }
    return group.decision
  }

  private armGroup(group: Group): void {
    if (group.closed || group.candidates.length === 0) return
    clearTimeout(group.timer)
    if (this.mainStreaming) return
    group.timer = setTimeout(() => void this.askAbout(group), GROUP_SETTLE_MS)
  }

  private async askAbout(group: Group): Promise<void> {
    if (group.closed) return
    group.closed = true
    const approve = this.host.approve
    if (!approve) return group.settle({ behavior: 'allow' })
    // A host that restarted never saw the question, so it can't hold the
    // session forever: past the limit the work goes on without these agents.
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(), this.approvalLimitMs)
    timer.unref?.()
    try {
      group.settle(
        await approve(
          { group: group.id, agents: group.candidates, running: this.working().length },
          AbortSignal.any([group.signal, late.signal]),
        ),
      )
    } catch (error) {
      if (late.signal.aborted && !group.signal.aborted) group.settle({ behavior: 'deny', message: NO_ANSWER })
      else group.fail(error)
    } finally {
      clearTimeout(timer)
    }
  }

  // ── A member's life ─────────────────────────────────────────────────────

  join(
    input: {
      id: string
      name?: string
      title: string
      agentType: string
      model: string
      effort?: string
      requestedModel?: string
      requestedEffort?: string
      background: boolean
      toolUseId?: string
      group: string
      prompt: string
    },
  ): CrewMember {
    const member: CrewMember = {
      id: input.id,
      name: this.uniqueName(crewNameFrom(input.name?.trim() || input.title)),
      title: input.title,
      agentType: input.agentType,
      model: input.model,
      effort: input.effort,
      requestedModel: input.requestedModel,
      requestedEffort: input.requestedEffort,
      background: input.background,
      toolUseId: input.toolUseId,
      group: input.group,
      status: 'working',
      startedAt: this.now(),
      steps: [],
      stepCount: 0,
      texts: [],
      tokens: 0,
      closing: false,
    }
    this.members.set(member.id, member)
    this.emitStart(member, input.prompt, false)
    return member
  }

  /** A finished member was given more to do. */
  rejoin(id: string, prompt: string): void {
    const member = this.members.get(id)
    if (!member) return
    // On its own now: its next result must not wait for its old group.
    member.group = `${id}:${this.now()}`
    member.background = true
    member.status = 'working'
    member.closing = false
    member.startedAt = this.now()
    member.endedAt = undefined
    member.result = undefined
    member.error = undefined
    this.emitStart(member, prompt, true)
  }

  private emitStart(m: CrewMember, prompt: string, resumed: boolean): void {
    this.emit({
      event: 'start',
      id: m.id,
      name: m.name,
      title: m.title,
      agent_type: m.agentType,
      model: m.model,
      ...(m.effort ? { effort: m.effort } : {}),
      background: m.background,
      ...(m.toolUseId ? { tool_use_id: m.toolUseId } : {}),
      group: m.group,
      prompt: clip(prompt, 4_000),
      resumed,
    })
  }

  /** Follows one agent through the messages its run yields. */
  observe(id: string, message: MessageLike): void {
    const member = this.members.get(id)
    if (!member || !message.message) return
    if (message.type === 'assistant') {
      const content = Array.isArray(message.message.content) ? message.message.content : []
      // A failed request is how the run ended, not something the agent said.
      if (message.isApiErrorMessage) {
        this.failures.set(id, textOf(content).replace(/^API Error:\s*/i, '').trim())
        return
      }
      this.failures.delete(id)
      const key = message.message.id ?? message.uuid ?? ''
      if (message.message.usage) {
        let seen = this.usage.get(id)
        if (!seen) this.usage.set(id, (seen = new Map()))
        seen.set(key, message.message)
      }
      const text = textOf(content).trim()
      if (text) {
        member.texts.push(text)
        if (member.texts.length > MAX_TEXTS) member.texts.shift()
        this.emit({ event: 'text', id, text: clip(text, 6_000), stats: this.stats(member) })
      }
      for (const block of content as Array<{ type?: string; id?: string; name?: string; input?: unknown }>) {
        if (block?.type !== 'tool_use' || !block.id || !block.name) continue
        const input = clipInput(block.input)
        const step: CrewStep = { id: block.id, tool: block.name, label: stepLabel(block.name, input), at: this.now() }
        member.steps.push(step)
        member.stepCount++
        if (member.steps.length > MAX_STEPS) member.steps.shift()
        this.emit({ event: 'step', id, step: { id: step.id, tool: step.tool, label: step.label, input }, stats: this.stats(member) })
      }
      return
    }
    if (message.type === 'user' && Array.isArray(message.message.content)) {
      for (const block of message.message.content as Array<{ type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }>) {
        if (block?.type !== 'tool_result' || !block.tool_use_id) continue
        const step = member.steps.find(s => s.id === block.tool_use_id)
        if (step) step.ok = !block.is_error
        this.emit({
          event: 'step_done',
          id,
          step_id: block.tool_use_id,
          ok: !block.is_error,
          output: clip(textOf(block.content).trim(), 600),
          stats: this.stats(member),
        })
      }
    }
  }

  /**
   * An agent waits for a free place (agentLimits.maxConcurrent). It shows as a
   * step that is not its work, so it is neither counted nor read by the others.
   * Call the result once it may start.
   */
  waiting(id: string): () => void {
    const member = this.members.get(id)
    if (!member) return () => undefined
    const stepId = `queue-${id}-${member.stepCount}`
    this.emit({ event: 'step', id, step: { id: stepId, tool: 'Queue', label: 'Waiting its turn', input: {} }, stats: this.stats(member) })
    return () => {
      if (member.status === 'working') this.emit({ event: 'step_done', id, step_id: stepId, ok: true, output: '', stats: this.stats(member) })
    }
  }

  finish(id: string, status: Exclude<CrewStatus, 'working'>, error?: string): void {
    const member = this.members.get(id)
    if (!member || member.status !== 'working') return
    // The run ends by itself after a request that failed for good.
    const failure = this.failures.get(id)
    if (failure !== undefined && (status === 'done' || status === 'partial')) {
      status = 'failed'
      error ??= failure || 'The request failed.'
    }
    member.status = status
    member.closing = true
    member.endedAt = this.now()
    member.error = error
    member.result = member.texts.at(-1) ?? ''
    this.emit({
      event: 'end',
      id,
      status,
      result: clip(member.result, 12_000),
      ...(error ? { error: clip(error, 600) } : {}),
      stats: this.stats(member),
    })
    this.wake(id)
    // Anyone waiting for this agent should stop waiting.
    for (const key of this.waiters.keys()) this.wake(key)
  }

  /**
   * What the agents' requests used since this was last asked, by model. Each
   * request counts once, so a resumed agent never counts twice.
   */
  takeUsage(): Array<{ model: string; usage: Required<{ [K in keyof UsageLike]: number }> }> {
    const byModel = new Map<string, Required<{ [K in keyof UsageLike]: number }>>()
    for (const [id, responses] of this.usage) {
      for (const [key, { usage }] of responses) {
        const mark = `${id}:${key}`
        if (!usage || this.counted.has(mark)) continue
        this.counted.add(mark)
        const model = this.members.get(id)?.model ?? ''
        let sum = byModel.get(model)
        if (!sum) byModel.set(model, (sum = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }))
        sum.input_tokens += usage.input_tokens ?? 0
        sum.output_tokens += usage.output_tokens ?? 0
        sum.cache_read_input_tokens += usage.cache_read_input_tokens ?? 0
        sum.cache_creation_input_tokens += usage.cache_creation_input_tokens ?? 0
      }
    }
    return [...byModel].map(([model, usage]) => ({ model, usage }))
  }

  private stats(m: CrewMember): CrewStats {
    const seen = this.usage.get(m.id)
    if (seen) m.tokens = totalTokens(seen)
    return { tokens: m.tokens, tool_uses: m.stepCount, duration_ms: (m.endedAt ?? this.now()) - m.startedAt }
  }

  /** What the main session says and does, so agents can read it too. */
  observeMain(message: MessageLike & { parent_tool_use_id?: string | null }): void {
    if (message.type !== 'assistant' || message.parent_tool_use_id || !message.message) return
    const content = Array.isArray(message.message.content) ? message.message.content : []
    const text = textOf(content).trim()
    if (text) {
      this.main.texts.push(text)
      if (this.main.texts.length > MAX_TEXTS) this.main.texts.shift()
    }
    for (const block of content as Array<{ type?: string; id?: string; name?: string; input?: unknown }>) {
      if (block?.type !== 'tool_use' || !block.id || !block.name) continue
      this.main.steps.push({ id: block.id, tool: block.name, label: stepLabel(block.name, clipInput(block.input)), at: this.now() })
      if (this.main.steps.length > MAX_STEPS) this.main.steps.shift()
    }
  }

  // ── Talking ─────────────────────────────────────────────────────────────

  /**
   * Sends a message. `from` is an agent id, or undefined for the main session,
   * or `{ person: true }` for the person watching.
   */
  send(from: string | undefined | { person: true }, to: string, raw: string): { delivered: string[]; finished?: CrewMember; unknown?: boolean } {
    const text = clip(raw.trim(), MAX_MESSAGE_CHARS)
    const fromPerson = typeof from === 'object'
    const fromId = fromPerson ? undefined : from
    const sender = fromPerson ? 'user' : this.nameOf(fromId)
    const target = to.trim().replace(/^@/, '')
    if (target.toLowerCase() === EVERYONE) {
      const others = this.working().filter(m => m.id !== fromId && !m.closing)
      for (const m of others) this.deliver(m.id, sender, text)
      const delivered = others.map(m => m.name)
      if (fromId) {
        this.links.toMain(crewMessage(sender, text))
        delivered.push(MAIN)
      }
      if (delivered.length) this.emit({ event: 'message', from: fromPerson ? 'person' : sender, to: EVERYONE, text })
      return { delivered }
    }
    if (target.toLowerCase() === MAIN) {
      if (!fromId) return { delivered: [] }
      this.links.toMain(crewMessage(sender, text))
      this.emit({ event: 'message', from: sender, to: MAIN, text })
      return { delivered: [MAIN] }
    }
    const member = this.find(target)
    if (!member) return { delivered: [], unknown: true }
    if (member.id === fromId) return { delivered: [] }
    if (member.status !== 'working' || member.closing) return { delivered: [], finished: member }
    this.deliver(member.id, sender, text)
    this.emit({ event: 'message', from: fromPerson ? 'person' : sender, to: member.name, text })
    return { delivered: [member.name] }
  }

  private deliver(id: string, sender: string, text: string): void {
    this.links.toAgent(id, crewMessage(sender, text))
    this.wake(id)
  }

  addNote(from: string | undefined, raw: string): CrewNote {
    const note = { from: this.nameOf(from), text: clip(raw.trim(), MAX_NOTE_CHARS), at: this.now() }
    this.notes.push(note)
    if (this.notes.length > MAX_NOTES) this.notes.shift()
    this.emit({ event: 'note', from: note.from, text: note.text })
    return note
  }

  listNotes(): readonly CrewNote[] {
    return this.notes
  }

  /**
   * The agent has nothing left to do. From here it takes no more messages:
   * the check for waiting ones and this happen together, so none is lost.
   */
  close(id: string): void {
    const member = this.members.get(id)
    if (member) member.closing = true
  }

  /** Resolves when the agent gets a message, someone finishes, or time runs out. */
  waitForNews(id: string, ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new AbortError())
      const set = this.waiters.get(id) ?? new Set<() => void>()
      this.waiters.set(id, set)
      const end = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        set.delete(done)
        if (set.size === 0) this.waiters.delete(id)
      }
      const done = () => {
        end()
        resolve()
      }
      const onAbort = () => {
        end()
        reject(new AbortError())
      }
      const timer = setTimeout(done, ms)
      signal.addEventListener('abort', onAbort, { once: true })
      set.add(done)
    })
  }

  private wake(id: string): void {
    for (const done of [...(this.waiters.get(id) ?? [])]) done()
  }

  // ── Results reach the main session together ─────────────────────────────

  /**
   * True while this agent's result should wait for the rest of its group, so
   * the main session wakes once instead of once per agent. A failed or stopped
   * agent never waits: the main session may want to act on it.
   */
  holdsResult(id: string, isRunning: (agentId: string) => boolean): boolean {
    const member = this.members.get(id)
    if (!member || (member.status !== 'done' && member.status !== 'partial')) return false
    return this.list().some(m => m.group === member.group && m.id !== id && m.background && isRunning(m.id))
  }

  // ── Words for the model ─────────────────────────────────────────────────

  roster(forId?: string): string {
    const lines = this.list()
      .filter(m => m.id !== forId)
      .map(m => `- ${m.name}: ${m.title} (${m.status}${m.status === 'working' ? `, ${m.stepCount} steps` : ''}; ${m.model}${m.effort ? `, ${m.effort} effort` : ''})`)
    return lines.join('\n')
  }

  /** Put in front of a new agent's task. */
  briefing(member: CrewMember): string {
    const others = this.working().filter(m => m.id !== member.id)
    const notes = this.notes.slice(-12)
    return [
      `You are "${member.name}", a sub-agent working for the main session.`,
      others.length
        ? `Working alongside you:\n${others.map(m => `- ${m.name}: ${m.title}`).join('\n')}`
        : 'You are the only sub-agent right now; others may join.',
      `With the Crew tool you can see who is working, read what they (or "main") have done, message them by name, "main" or "all", and share notes. Message someone only when it changes what they should do or you need what only they have. Never edit a file another agent is working on; message them instead.`,
      notes.length ? `Shared notes so far:\n${notes.map(n => `- ${n.from}: ${n.text}`).join('\n')}` : '',
      'Your last message is handed to the main session, so make it the full result, not a status line.',
      'Your task:',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  read(who: string): string | undefined {
    const target = who.trim().replace(/^@/, '')
    if (target.toLowerCase() === MAIN) {
      return workText('main', 'the main session', this.main.steps, this.main.texts)
    }
    const m = this.find(target)
    if (!m) return undefined
    const head = `${m.name}: ${m.title} (${m.status}; ${m.stepCount} steps)`
    if (m.status !== 'working') {
      return `${head}\n${m.error ? `Error: ${m.error}\n` : ''}Result:\n${clip(m.result || '(nothing written)', 16_000)}`
    }
    return workText(m.name, head, m.steps, m.texts)
  }

  private emit(event: CrewEvent): void {
    try {
      this.host.emit?.(event)
    } catch {
      // Showing progress must never stop the work.
    }
  }

  /** Tests only. */
  reset(): void {
    for (const g of this.groups.values()) clearTimeout(g.timer)
    this.members.clear()
    this.groups.clear()
    this.waiters.clear()
    this.usage.clear()
    this.counted.clear()
    this.failures.clear()
    this.notes.length = 0
    this.main.texts.length = 0
    this.main.steps.length = 0
    this.mainStreaming = false
    this.host = {}
  }
}

function workText(name: string, head: string, steps: CrewStep[], texts: string[]): string {
  const recent = steps.slice(-30).map(s => `- ${s.label}${s.ok === false ? ' (failed)' : s.ok === undefined ? ' (running)' : ''}`)
  const said = texts.slice(-6).map(t => clip(t, 3_000))
  return [
    head,
    recent.length ? `Latest steps:\n${recent.join('\n')}` : 'No steps yet.',
    said.length ? `What ${name} has written:\n${said.join('\n---\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Input is cumulative per response, so the latest counts; output adds up. */
function totalTokens(responses: Map<string, { usage?: UsageLike }>): number {
  let input = 0
  let output = 0
  for (const { usage: u = {} } of responses.values()) {
    input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) || input
    output += u.output_tokens ?? 0
  }
  return input + output
}

export function crewMessage(from: string, text: string): string {
  const safe = text.replace(/<(\/?)(crew-message|task-notification|system-reminder)(?=[\s>/]|$)/gi, '&lt;$1$2')
  return `<crew-message from="${from.replace(/["<>&]/g, '')}">\n${safe}\n</crew-message>`
}

/** Shared by everything in this process. */
export const crew = new Crew()
