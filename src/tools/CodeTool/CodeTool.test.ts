import { expect, mock, test } from 'bun:test'

const picture = Buffer.from('a design, not really a png').toString('base64')
const image = (data = picture) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data } })

// A nested call answers the way an MCP tool such as Kydanet's designs_look does: a line of text, then the picture.
mock.module('../../services/tools/toolExecution.js', () => ({
  runToolUse: async function* (toolUse: { id: string }) {
    const content = [{ type: 'text', text: 'Design d1: 2 layers' }, image()]
    yield { message: { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUse.id, content }] }, toolUseResult: content } }
  },
}))

const { CodeTool, reportedStepContent } = await import('./CodeTool.js')
const { createAssistantMessage, createProgressMessage } = await import('../../utils/messages.js')
const { normalizeMessage } = await import('../../utils/queryHelpers.js')

test('a script step that looked at a picture reports the picture, and the script still gets text', async () => {
  const progress: Array<{ toolUseID: string; data: unknown }> = []
  const tool = { name: 'mcp__kydanet-social__designs_look', isMcp: true }
  const ctx = { options: { tools: [tool] }, toolUseId: 'toolu_code', abortController: new AbortController(), readFileState: new Map() }
  const result = await CodeTool.call(
    { code: "await tools.mcp__kydanet_social__designs_look({ id: 'd1' })" },
    ctx as never,
    (async () => ({ behavior: 'allow' })) as never,
    createAssistantMessage({ content: [] }),
    p => progress.push(p as never),
  )

  // What the script got back is what it got before: the flattened text.
  expect(result.data.error).toBeUndefined()
  expect(result.data.value).toBe('Design d1: 2 layers\n[image]')

  // The step as headless stream-json prints it (tool execution wraps each report, normalizeMessage writes it).
  const lines = progress.flatMap(p =>
    [...normalizeMessage(createProgressMessage({ toolUseID: p.toolUseID, parentToolUseID: 'toolu_code', data: p.data as never }))].map(m => JSON.parse(JSON.stringify(m))),
  )
  expect(lines.map(l => l.type)).toEqual(['assistant', 'user'])
  expect(lines[0].parent_tool_use_id).toBe('toolu_code')
  expect(lines[0].message.content[0]).toMatchObject({ type: 'tool_use', id: 'toolu_code_c1', name: 'mcp__kydanet-social__designs_look' })
  expect(lines[1].parent_tool_use_id).toBe('toolu_code')
  expect(lines[1].message.content).toEqual([
    { type: 'tool_result', tool_use_id: 'toolu_code_c1', content: [{ type: 'text', text: 'Design d1: 2 layers' }, image()] },
  ])
})

test('a reported step keeps two pictures at most and none too large to carry', () => {
  const huge = 'A'.repeat(12 * 1024 * 1024 + 1)
  const content = [{ type: 'text', text: 'three looks' }, image(huge), image('b1'), image('b2'), image('b3')]
  expect(reportedStepContent(content)).toEqual([
    // A picture left out keeps its marker, so the text still says one was there.
    { type: 'text', text: 'three looks\n[image]\n[image]' },
    image('b1'),
    image('b2'),
  ])
})

test('a reported step without pictures stays clipped text, and a picture alone brings no empty text', () => {
  expect(reportedStepContent('ok')).toBe('ok')
  expect(reportedStepContent([{ type: 'text', text: 'x'.repeat(5_000) }])).toContain('chars cut')
  expect(reportedStepContent([image()])).toEqual([image()])
  // Only base64 pictures in the API's shape go along.
  expect(reportedStepContent([{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }])).toBe('[image]')
})
