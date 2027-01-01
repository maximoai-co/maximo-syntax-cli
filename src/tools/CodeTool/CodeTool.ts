/**
 * Code Mode (Maximo Syntax 0.2.0): programmatic tool calling.
 *
 * The model writes a JavaScript snippet; every tool it calls runs through
 * `runToolUse`, the same path as a direct tool call (input validation,
 * PreToolUse/PostToolUse hooks, permission rules, the auto-mode classifier).
 * Only the script's printed output and final value return to the model, so
 * chains of reads, edits, searches and commands cost one round trip and none
 * of their intermediate output enters the context.
 *
 * Same idea as Codex's `exec` code mode, Claude Code's Code Mode, Prime
 * Agent's RLM REPL and Cloudflare's Code Mode.
 */
import { createChildAbortController } from '../../utils/abortController.js'
import { readFile, stat } from 'fs/promises'
import { z } from 'zod/v4'
import type { Base64ImageSource, ImageBlockParam, TextBlockParam, ToolUseBlock } from '@anthropic-ai/sdk/resources/index.mjs'
import { getSessionId } from '../../bootstrap/state.js'
import { buildTool, findToolByName, type Tool, type ToolDef, type ToolUseContext } from '../../Tool.js'
import type { CanUseToolFn } from '../../hooks/useCanUseTool.js'
import type { AssistantMessage, UserMessage } from '../../types/message.js'
import { lazySchema } from '../../utils/lazySchema.js'
import { createAssistantMessage, createUserMessage, normalizeMessages } from '../../utils/messages.js'
import { expandPath } from '../../utils/path.js'
import { zodToJsonSchema } from '../../utils/zodToJsonSchema.js'
import { FILE_READ_TOOL_NAME } from '../FileReadTool/prompt.js'
import {
  CODE_TOOL_NAME,
  CODE_TOOL_PROMPT,
  DEFAULT_CODE_TIMEOUT_MS,
  MAX_CODE_TIMEOUT_MS,
} from './prompt.js'
import { runScript } from './sandbox.js'
import { renderToolResultMessage, renderToolUseMessage, userFacingName } from './UI.js'

const inputSchema = lazySchema(() =>
  z.strictObject({
    code: z.string().describe('JavaScript to run. Top-level await works; the last expression is returned.'),
    description: z.string().optional().describe('Short title for this script, shown to the user (3-8 words).'),
    timeout_ms: z
      .number()
      .optional()
      .describe(`Max run time in ms (default ${DEFAULT_CODE_TIMEOUT_MS}, max ${MAX_CODE_TIMEOUT_MS}).`),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>

const outputSchema = lazySchema(() =>
  z.object({
    ok: z.boolean(),
    value: z.string().optional(),
    logs: z.string(),
    error: z.string().optional(),
    calls: z.number(),
    durationMs: z.number(),
    code: z.string(),
  }),
)
type OutputSchema = ReturnType<typeof outputSchema>
export type Output = z.infer<OutputSchema>

const MAX_VALUE_CHARS = 24_000
const MAX_LOG_CHARS = 12_000
/** What a script step's result keeps when it is reported as progress. The script still gets all of it. */
const MAX_STEP_RESULT_CHARS = 4_000
/** Pictures a reported step carries, and the largest one (base64 characters, about 9 MB). Kydanet keeps the same. */
const MAX_STEP_IMAGES = 2
const MAX_STEP_IMAGE_CHARS = 12 * 1024 * 1024

/**
 * A script step reported upward, the way a sub-agent's steps are: headless
 * stream-json prints it as an assistant tool_use, then a user tool_result,
 * each with `parent_tool_use_id` set to this Code call. Without it a host that
 * reads the stream (Kydanet's live browser view, file-change cards, step line)
 * saw one opaque `Code` call however much the script did.
 */
type StepProgress = (progress: { toolUseID: string; data: { type: 'agent_progress'; message: unknown; prompt: string } }) => void

/** How a tool name reads after `tools.` in JavaScript: a hyphen there would be a minus sign. */
export const scriptToolName = (name: string) => name.replace(/[^A-Za-z0-9_$]/g, '_')

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, Math.floor(max * 0.7))
  const tail = text.slice(-Math.floor(max * 0.25))
  return `${head}\n… [${text.length - head.length - tail.length} chars cut: return less, or filter inside the script] …\n${tail}`
}

function flattenToolResult(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content)
  const parts: string[] = []
  for (const b of content as Array<Record<string, unknown>>) {
    if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text)
    else if (b?.type === 'image') parts.push('[image]')
    else if (b?.type === 'tool_reference' && typeof b.tool_name === 'string') parts.push(`[loaded tool ${b.tool_name}]`)
  }
  return parts.join('\n')
}

/**
 * The reported copy of a step's result. A host only sees a picture the script
 * looked at (a screenshot, a design) if the picture itself is in the report, so
 * up to two of them go along as image blocks next to the clipped text, which
 * then drops their `[image]` markers. A result without pictures stays a string.
 */
export function reportedStepContent(content: unknown): string | Array<TextBlockParam | ImageBlockParam> {
  const blocks = Array.isArray(content) ? (content as Array<Record<string, unknown>>) : []
  const images: ImageBlockParam[] = []
  const kept = new Set<unknown>()
  for (const b of blocks) {
    if (images.length >= MAX_STEP_IMAGES) break
    const source = b?.type === 'image' ? (b.source as Record<string, unknown> | undefined) : undefined
    if (source?.type !== 'base64' || typeof source.media_type !== 'string' || typeof source.data !== 'string') continue
    if (!source.data || source.data.length > MAX_STEP_IMAGE_CHARS) continue
    images.push({ type: 'image', source: { type: 'base64', media_type: source.media_type as Base64ImageSource['media_type'], data: source.data } })
    kept.add(b)
  }
  if (!images.length) return clip(flattenToolResult(content), MAX_STEP_RESULT_CHARS)
  const text = clip(flattenToolResult(blocks.filter(b => !kept.has(b))), MAX_STEP_RESULT_CHARS)
  return [...(text ? [{ type: 'text' as const, text }] : []), ...images]
}

const stripToolUseError = (text: string) =>
  text.replace(/^<tool_use_error>/, '').replace(/<\/tool_use_error>$/, '').trim()

/** One nested tool call through the standard execution path. */
type Nested = { text: string; data: unknown; isError: boolean }

class ScriptHost {
  private seq = 0
  private progressSeq = 0
  constructor(
    private ctx: ToolUseContext,
    private readonly canUseTool: CanUseToolFn,
    private readonly parent: AssistantMessage,
    private readonly parentId: string,
    private readonly onProgress?: StepProgress,
  ) {}

  private report(message: AssistantMessage | UserMessage) {
    if (!this.onProgress) return
    for (const m of normalizeMessages([message])) {
      this.onProgress({ toolUseID: `${this.parentId}_p${++this.progressSeq}`, data: { type: 'agent_progress', message: m, prompt: '' } })
    }
  }

  private findTool(name: string): Tool {
    const tools = this.ctx.options.tools
    // `tools.mcp__my_server__x` stands for `mcp__my-server__x`, but only when that is the one tool it can mean.
    const byScriptName = () => {
      const matches = tools.filter(t => scriptToolName(t.name) === name)
      return matches.length === 1 ? matches[0] : undefined
    }
    const tool = findToolByName(tools, name) ?? byScriptName()
    if (!tool) {
      throw new Error(`No tool named "${name}". Use findTools(query) to list the tools you have.`)
    }
    if (tool.name === CODE_TOOL_NAME) throw new Error('Code cannot call itself')
    return tool
  }

  async call(name: string, input: Record<string, unknown>): Promise<Nested> {
    const tool = this.findTool(name)
    const id = `${this.parentId}_c${++this.seq}`
    const toolUse = { type: 'tool_use', id, name: tool.name, input } as ToolUseBlock
    this.report(createAssistantMessage({ content: [toolUse] }))
    const { runToolUse } = await import('../../services/tools/toolExecution.js')
    let out: Nested = { text: '', data: undefined, isError: false }
    let resultContent: unknown = ''
    const ctx = { ...this.ctx, preserveToolUseResults: true }
    for await (const update of runToolUse(toolUse, this.parent, this.canUseTool, ctx)) {
      if (update.contextModifier) {
        this.ctx = update.contextModifier.modifyContext(this.ctx)
      }
      const m = update.message as { type?: string; message?: { content?: unknown }; toolUseResult?: unknown }
      if (m?.type !== 'user' || !Array.isArray(m.message?.content)) continue
      for (const b of m.message!.content as Array<Record<string, unknown>>) {
        if (b?.type === 'tool_result' && b.tool_use_id === id) {
          out = { text: flattenToolResult(b.content), data: m.toolUseResult, isError: b.is_error === true }
          resultContent = b.content
        }
      }
    }
    this.report(
      createUserMessage({
        content: [
          {
            type: 'tool_result',
            tool_use_id: id,
            content: reportedStepContent(resultContent),
            ...(out.isError ? { is_error: true } : {}),
          },
        ],
      }),
    )
    return out
  }

  private async callOrThrow(name: string, input: Record<string, unknown>): Promise<Nested> {
    const r = await this.call(name, input)
    if (r.isError) throw new Error(stripToolUseError(r.text) || `${name} failed`)
    return r
  }

  /** Permission check for reading a path, then a direct read (scripts need whole files). */
  private async readPath(path: string): Promise<{ abs: string; text: string; mtimeMs: number }> {
    const abs = expandPath(path)
    const readTool = this.findTool(FILE_READ_TOOL_NAME)
    const decision = await this.canUseTool(readTool, { file_path: abs }, this.ctx, this.parent, `${this.parentId}_r${++this.seq}`)
    if (decision.behavior !== 'allow') {
      throw new Error(`Permission to read ${path} was denied${'message' in decision && decision.message ? `: ${decision.message}` : ''}`)
    }
    const info = await stat(abs)
    if (info.isDirectory()) throw new Error(`${path} is a directory; use glob() to list it`)
    if (info.size > 25 * 1024 * 1024) throw new Error(`${path} is ${Math.round(info.size / 1e6)} MB; read it in parts with $\`head\`/$\`sed\``)
    const text = (await readFile(abs, 'utf8')).replace(/\r\n/g, '\n')
    // Mark the file as read so edit()/write() and a later Edit are allowed.
    // offset -1 never matches a model Read range, so a later Read by the
    // model still returns the content (the model never saw it here).
    this.ctx.readFileState.set(abs, { content: text, timestamp: Math.floor(info.mtimeMs), offset: -1, limit: undefined })
    return { abs, text, mtimeMs: info.mtimeMs }
  }

  private async ensureRead(path: string): Promise<string> {
    const abs = expandPath(path)
    const known = this.ctx.readFileState.get(abs)
    try {
      const info = await stat(abs)
      if (!known || Math.floor(info.mtimeMs) > known.timestamp) await this.readPath(path)
    } catch {
      // new file: nothing to read
    }
    return abs
  }

  async handle(op: string, args: unknown[]): Promise<unknown> {
    const a = args as any[]
    switch (op) {
      case 'read': {
        const { text } = await this.readPath(a[0])
        const opts = (a[1] ?? {}) as { offset?: number; limit?: number }
        if (opts.offset === undefined && opts.limit === undefined) return text
        const lines = text.split('\n')
        const start = Math.max(0, (opts.offset ?? 1) - 1)
        return lines.slice(start, opts.limit ? start + opts.limit : undefined).join('\n')
      }
      case 'exists': {
        try {
          await stat(expandPath(a[0]))
          return true
        } catch {
          return false
        }
      }
      case 'write': {
        const abs = await this.ensureRead(a[0])
        await this.callOrThrow('Write', { file_path: abs, content: a[1] })
        return { path: a[0] }
      }
      case 'edit': {
        const abs = await this.ensureRead(a[0])
        const opts = (a[3] ?? {}) as { all?: boolean; replace_all?: boolean; replaceAll?: boolean; regex?: { source: string; flags: string } }
        if (opts.regex) {
          // Regex edits: apply in full, then save through Write (same permissions and hooks).
          const re = new RegExp(opts.regex.source, opts.regex.flags)
          const { text } = await this.readPath(a[0])
          const hits = text.match(new RegExp(opts.regex.source, opts.regex.flags.includes('g') ? opts.regex.flags : `${opts.regex.flags}g`))?.length ?? 0
          if (!hits) throw new Error(`/${opts.regex.source}/${opts.regex.flags} matched nothing in ${a[0]}`)
          await this.callOrThrow('Write', { file_path: abs, content: text.replace(re, a[2]) })
          return { path: a[0], replaced: re.global ? hits : 1 }
        }
        const all = (opts.all ?? opts.replace_all ?? opts.replaceAll) === true
        await this.callOrThrow('Edit', { file_path: abs, old_string: a[1], new_string: a[2], replace_all: all })
        return { path: a[0] }
      }
      case 'grep': {
        const o = (a[1] ?? {}) as Record<string, any>
        const input: Record<string, unknown> = {
          pattern: a[0],
          output_mode: o.files ? 'files_with_matches' : o.count ? 'count' : 'content',
          head_limit: o.limit ?? 0,
        }
        if (o.path) input.path = o.path
        if (o.glob) input.glob = o.glob
        if (o.type) input.type = o.type
        if (o.ignoreCase) input['-i'] = true
        if (o.context) input['-C'] = o.context
        if (!o.files && !o.count) input['-n'] = o.lineNumbers !== false
        if (o.multiline) input.multiline = true
        const r = await this.call('Grep', input)
        if (r.isError) throw new Error(stripToolUseError(r.text))
        const data = r.data as { filenames?: string[]; content?: string } | undefined
        if (o.files) return data?.filenames ?? r.text.split('\n').filter(l => l && !/^Found \d+ file/.test(l) && !/^No files found/.test(l))
        return data?.content ?? r.text
      }
      case 'glob': {
        const o = (a[1] ?? {}) as { path?: string }
        const r = await this.callOrThrow('Glob', { pattern: a[0], ...(o.path ? { path: o.path } : {}) })
        const data = r.data as { filenames?: string[] } | undefined
        return data?.filenames ?? r.text.split('\n').filter(l => l && !/^No files found/.test(l))
      }
      case 'bash': {
        const o = (a[1] ?? {}) as { timeout?: number; cwd?: string }
        const command = o.cwd ? `cd ${JSON.stringify(o.cwd)} && ${a[0]}` : String(a[0])
        const r = await this.call('Bash', {
          command,
          description: 'Code Mode script step',
          ...(o.timeout ? { timeout: Math.min(o.timeout, MAX_CODE_TIMEOUT_MS) } : {}),
        })
        const data = r.data as { stdout?: string; stderr?: string } | undefined
        if (!r.isError && data && typeof data === 'object') {
          return { stdout: data.stdout ?? '', stderr: data.stderr ?? '', exitCode: 0 }
        }
        const text = stripToolUseError(r.text).replace(/^Error: /, '')
        if (/permission|denied|rejected/i.test(text) && !/Exit code \d+/.test(text)) throw new Error(text)
        const code = Number(/Exit code (\d+)/.exec(text)?.[1] ?? (r.isError ? 1 : 0))
        // A failed command reads "Exit code N" then its output (stderr and
        // stdout share one stream); keep just the output.
        return { stdout: text.replace(/^Exit code \d+\n?/, '').replace(/\n?Exit code \d+\s*$/, ''), stderr: '', exitCode: code }
      }
      case 'tool': {
        const r = await this.call(String(a[0]), (a[1] ?? {}) as Record<string, unknown>)
        if (r.isError) throw new Error(stripToolUseError(r.text) || `${a[0]} failed`)
        const t = r.text.trim()
        if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
          try {
            return JSON.parse(t)
          } catch {
            // plain text
          }
        }
        return r.text
      }
      case 'describe': {
        const tool = this.findTool(String(a[0]))
        const schema = tool.inputJSONSchema ?? zodToJsonSchema(tool.inputSchema)
        let description = ''
        try {
          description = await tool.prompt({
            getToolPermissionContext: async () => this.ctx.getAppState().toolPermissionContext,
            tools: this.ctx.options.tools,
            agents: [],
          } as never)
        } catch {
          description = tool.searchHint ?? ''
        }
        return { name: tool.name, description: clip(description, 3_000), input_schema: schema }
      }
      case 'findTools': {
        const q = String(a[0] ?? '').toLocaleLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean)
        const limit = Number(a[1] ?? 8)
        const scored: Array<{ name: string; description: string; score: number }> = []
        for (const t of this.ctx.options.tools) {
          if (t.name === CODE_TOOL_NAME) continue
          const hint = `${t.name} ${t.searchHint ?? ''} ${t.mcpInfo?.serverName ?? ''}`.toLowerCase()
          let desc = ''
          if (t.isMcp) {
            try {
              desc = String(await t.prompt({ tools: this.ctx.options.tools, agents: [] } as never)).slice(0, 400)
            } catch {}
          }
          const hay = `${hint} ${desc.toLowerCase()}`
          const score = q.length ? q.reduce((s, w) => s + (t.name.toLowerCase().includes(w) ? 3 : 0) + (hay.includes(w) ? 1 : 0), 0) : 1
          if (score > 0) scored.push({ name: t.name, description: (t.searchHint ?? desc).slice(0, 160), score })
        }
        return scored.sort((x, y) => y.score - x.score).slice(0, limit).map(({ name, description }) => ({ name, description }))
      }
      case 'agent': {
        const o = (a[1] ?? {}) as { type?: string; model?: string; description?: string }
        const r = await this.callOrThrow('Agent', {
          description: o.description ?? 'Code Mode sub-agent',
          prompt: a[0],
          ...(o.type ? { subagent_type: o.type } : {}),
          ...(o.model ? { model: o.model } : {}),
        })
        return r.text
      }
      case 'webFetch': {
        const r = await this.callOrThrow('WebFetch', {
          url: a[0],
          prompt: a[1] || 'Return the main content of this page as plain text, keeping facts, numbers and links.',
        })
        return r.text
      }
      case 'webSearch': {
        const r = await this.callOrThrow('WebSearch', { query: a[0] })
        return r.text
      }
      case 'browser': {
        const tools = this.ctx.options.tools
        if (findToolByName(tools, 'Browser')) {
          const r = await this.callOrThrow('Browser', { action: a[0], ...((a[1] ?? {}) as object) })
          return r.text
        }
        // No Browser tool (a host such as Kydanet brings its own browser): its MCP `browser_<action>` tool, if it has exactly one.
        const suffix = `__browser_${String(a[0])}`
        const hosted = tools.filter(t => t.name.endsWith(suffix))
        if (hosted.length !== 1) throw new Error(`No browser action "${a[0]}". Use findTools("browser") to list the browser tools you have.`)
        const r = await this.callOrThrow(hosted[0]!.name, (a[1] ?? {}) as Record<string, unknown>)
        return r.text
      }
      case 'learn': {
        const r = await this.callOrThrow('Learn', { lesson: a[0], ...((a[1] ?? {}) as object) })
        return r.text
      }
      case 'sleep': {
        const ms = Math.max(0, Math.min(Number(a[0]) || 0, 60_000))
        await new Promise(resolve => setTimeout(resolve, ms))
        return null
      }
      default:
        throw new Error(`Unknown Code Mode operation: ${op}`)
    }
  }
}

export const CodeTool = buildTool({
  name: CODE_TOOL_NAME,
  searchHint: 'run a script that chains many tool calls (programmatic tool calling)',
  maxResultSizeChars: 40_000,
  strict: true,
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  get outputSchema(): OutputSchema {
    return outputSchema()
  },
  isConcurrencySafe() {
    return false
  },
  isReadOnly() {
    return false
  },
  toAutoClassifierInput(input) {
    return input.code
  },
  userFacingName,
  getToolUseSummary(input) {
    return input?.description ?? input?.code?.split('\n')[0]?.slice(0, 80) ?? null
  },
  async description() {
    return 'Run JavaScript that calls tools as async functions'
  },
  async prompt() {
    return CODE_TOOL_PROMPT
  },
  async validateInput({ code, timeout_ms }) {
    if (!code || !code.trim()) return { result: false, message: 'code is empty', errorCode: 1 }
    if (timeout_ms !== undefined && (timeout_ms <= 0 || timeout_ms > MAX_CODE_TIMEOUT_MS)) {
      return { result: false, message: `timeout_ms must be between 1 and ${MAX_CODE_TIMEOUT_MS}`, errorCode: 2 }
    }
    return { result: true }
  },
  mapToolResultToToolResultBlockParam(output, toolUseID) {
    const parts: string[] = []
    if (output.logs) parts.push(clip(output.logs, MAX_LOG_CHARS))
    if (output.error) parts.push(/^\w*Error\b/.test(output.error) ? output.error : `Error: ${output.error}`)
    else if (output.value !== undefined) parts.push(`→ ${clip(output.value, MAX_VALUE_CHARS)}`)
    else if (!output.logs) parts.push('(no output: return a value or end with an expression)')
    parts.push(`[${output.calls} tool call${output.calls === 1 ? '' : 's'}, ${(output.durationMs / 1000).toFixed(1)}s]`)
    return {
      tool_use_id: toolUseID,
      type: 'tool_result',
      content: parts.join('\n'),
      ...(output.ok ? {} : { is_error: true }),
    }
  },
  renderToolUseMessage,
  renderToolResultMessage,
  async call({ code, timeout_ms }, toolUseContext, canUseTool, parentMessage, onProgress) {
    const started = Date.now()
    const parentId = (toolUseContext.toolUseId ?? `code_${started.toString(36)}`).replace(/[^A-Za-z0-9_-]/g, '')
    // A2: nested calls run under a child of the turn's abort signal. When the
    // script ends (a timeout above all), calls it left running, such as a
    // sub-agent it never awaited, are stopped instead of running on unseen.
    // Background agents keep their own signal and are not affected.
    const scriptAbort = createChildAbortController(toolUseContext.abortController)
    const host = new ScriptHost(
      { ...toolUseContext, abortController: scriptAbort },
      canUseTool,
      parentMessage,
      parentId,
      onProgress as StepProgress | undefined,
    )
    const sessionKey = `${getSessionId()}:${toolUseContext.agentId ?? 'main'}`
    let result: Awaited<ReturnType<typeof runScript>>
    try {
      result = await runScript({
        sessionKey,
        code,
        timeoutMs: Math.min(timeout_ms ?? DEFAULT_CODE_TIMEOUT_MS, MAX_CODE_TIMEOUT_MS),
        signal: toolUseContext.abortController.signal,
        bridge: (op, args) => host.handle(op, args),
      })
    } finally {
      if (!scriptAbort.signal.aborted) scriptAbort.abort()
    }
    return {
      data: {
        ok: !result.error,
        value: result.hasValue ? String(result.value) : undefined,
        logs: result.logs.join('\n'),
        error: result.error,
        calls: result.calls,
        durationMs: Date.now() - started,
        code,
      },
    }
  },
} satisfies ToolDef<InputSchema, Output>)

export function isCodeModeEnabled(): boolean {
  const v = (process.env.MAXIMO_SYNTAX_CODE_MODE ?? '').trim().toLowerCase()
  return !(v === '0' || v === 'false' || v === 'off' || v === 'no')
}
