/** One model response's tool calls, with their answers, for StuckCheck. */
import { findToolByName, type Tools } from '../../Tool.js'
import type { StuckCall } from './stuckCheck.js'

type ToolUse = { id: string; name: string; input: unknown }
type Block = { type?: string; tool_use_id?: string; content?: unknown }

export function stuckCallsOf(uses: readonly ToolUse[], results: readonly unknown[], tools: Tools): StuckCall[] {
  const answers = new Map<string, unknown>()
  for (const message of results) {
    const content = (message as { message?: { content?: unknown } }).message?.content
    if (!Array.isArray(content)) continue
    for (const block of content as Block[]) {
      if (block.type === 'tool_result' && block.tool_use_id) answers.set(block.tool_use_id, block.content)
    }
  }
  const calls: StuckCall[] = []
  for (const use of uses) {
    // Without an answer there is nothing to compare.
    if (!answers.has(use.id)) continue
    const input = use.input && typeof use.input === 'object' ? (use.input as Record<string, unknown>) : undefined
    let readOnly = false
    try {
      readOnly = findToolByName(tools, use.name)?.isReadOnly((input ?? {}) as never) ?? false
    } catch {
      // Input the tool itself refused: judged by its answer alone.
    }
    calls.push({ id: use.id, name: use.name, input, readOnly, result: answers.get(use.id) })
  }
  return calls
}
