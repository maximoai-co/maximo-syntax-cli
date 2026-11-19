import React from 'react'
import { z } from 'zod/v4'
import { buildTool, type ToolDef } from '../../Tool.js'
import { MessageResponse } from '../../components/MessageResponse.js'
import { Text } from '../../ink.js'
import { learn, LESSON_MAX_CHARS, lessonsPath } from '../../services/lessons/lessons.js'
import { lazySchema } from '../../utils/lazySchema.js'

export const LEARN_TOOL_NAME = 'Learn'

const PROMPT = `Record a one-line lesson for future sessions; it appears under "# Lessons" in your prompt next time, ranked by use. Record one when you find what works after a failure (the right command, flag, path, API quirk), learn a non-obvious project convention, or the user corrects how you work here. Write it as an instruction with the concrete detail: "Run tests with \`bun test\` (no npm test script)". Not for facts about the user (memory) or one-off task details. Re-learning reinforces a lesson; if one proves wrong, call with \`wrong\` set to its id. scope: "project" (default) or "global".`

const inputSchema = lazySchema(() =>
  z.strictObject({
    lesson: z.string().describe(`The lesson, one actionable line (max ${LESSON_MAX_CHARS} chars).`),
    scope: z.enum(['project', 'global']).optional().describe('project (default) or global'),
    evidence: z.string().optional().describe('What happened that taught this (short).'),
    replaces: z.string().optional().describe('Id of a lesson this one corrects or supersedes.'),
    wrong: z.string().optional().describe('Id of a lesson that proved wrong (lesson can be empty).'),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>

const outputSchema = lazySchema(() =>
  z.object({
    action: z.string(),
    id: z.string(),
    lesson: z.string(),
    helpful: z.number(),
    file: z.string(),
  }),
)
type OutputSchema = ReturnType<typeof outputSchema>
type Output = z.infer<OutputSchema>

export const LearnTool = buildTool({
  name: LEARN_TOOL_NAME,
  searchHint: 'remember a lesson or fix for future sessions',
  maxResultSizeChars: 2_000,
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
    // Writes only to the agent's own lessons file under ~/.maximo.
    return true
  },
  toAutoClassifierInput(input) {
    return `Learn: ${input.lesson}`
  },
  userFacingName() {
    return 'Learn'
  },
  async description() {
    return 'Record a lesson for future sessions'
  },
  async prompt() {
    return PROMPT
  },
  async validateInput({ lesson, wrong }) {
    if (!wrong && !lesson?.trim()) return { result: false, message: 'lesson is empty', errorCode: 1 }
    return { result: true }
  },
  mapToolResultToToolResultBlockParam(output, toolUseID) {
    const verb =
      output.action === 'reinforced'
        ? `Reinforced lesson ${output.id} (×${output.helpful})`
        : output.action === 'retired'
          ? `Counted lesson ${output.id} as wrong`
          : output.action === 'updated'
            ? `Updated lesson ${output.id}`
            : `Learned ${output.id}`
    return { tool_use_id: toolUseID, type: 'tool_result', content: `${verb}: ${output.lesson}` }
  },
  renderToolUseMessage(input: Partial<{ lesson: string; wrong: string }>) {
    return input.wrong ? `wrong: ${input.wrong}` : (input.lesson ?? '').slice(0, 140)
  },
  renderToolResultMessage(output: Output) {
    return React.createElement(
      MessageResponse,
      null,
      React.createElement(Text, { dimColor: true }, `${output.action} · ${output.id}`),
    )
  },
  async call(input) {
    const res = await learn({
      lesson: input.lesson ?? '',
      scope: input.scope,
      evidence: input.evidence,
      replaces: input.replaces,
      wrong: input.wrong,
    })
    return {
      data: {
        action: res.action,
        id: res.lesson.id,
        lesson: res.lesson.lesson,
        helpful: res.lesson.helpful,
        file: lessonsPath(res.lesson.scope),
      },
    }
  },
} satisfies ToolDef<InputSchema, Output>)
