import { join } from 'path'
import { beforeEach, describe, expect, test } from 'bun:test'
import {
  agentFilePath,
  checkAgentToolNames,
  clearAgentFileWarnings,
  formatAgentFileWarnings,
  getAgentFileWarnings,
  takeUnshownAgentFileWarnings,
  warnAgentFile,
} from './agentFileWarnings.js'

describe('A11: agent file warnings', () => {
  beforeEach(() => clearAgentFileWarnings())

  test('the same problem is kept once per file', () => {
    warnAgentFile('/a/rev.md', "has invalid maxTurns 'zero'")
    warnAgentFile('/a/rev.md', "has invalid maxTurns 'zero'")
    warnAgentFile('/a/rev.md', "has invalid effort 'max+'")
    expect(getAgentFileWarnings()).toEqual([
      {
        filePath: '/a/rev.md',
        messages: ["has invalid maxTurns 'zero'", "has invalid effort 'max+'"],
      },
    ])
    expect(formatAgentFileWarnings(getAgentFileWarnings())).toEqual([
      "/a/rev.md: has invalid maxTurns 'zero'; has invalid effort 'max+'",
    ])
  })

  test('each file is shown once per session', () => {
    warnAgentFile('/a/one.md', 'problem')
    expect(takeUnshownAgentFileWarnings().map(w => w.filePath)).toEqual(['/a/one.md'])
    warnAgentFile('/a/one.md', 'another problem')
    warnAgentFile('/a/two.md', 'problem')
    expect(takeUnshownAgentFileWarnings().map(w => w.filePath)).toEqual(['/a/two.md'])
    expect(takeUnshownAgentFileWarnings()).toEqual([])
    // The doctor still sees everything.
    expect(getAgentFileWarnings()[0]!.messages).toEqual(['problem', 'another problem'])
  })

  test('unknown tools are reported; known names, aliases, patterns, * and MCP tools are not', () => {
    const agent = {
      agentType: 'rev',
      source: 'projectSettings',
      baseDir: '/p/.maximo/agents',
      filename: 'rev',
      tools: ['Read', 'Bashh', 'Bash(git *)', 'mcp__srv__tool', '*', 'Task'],
      disallowedTools: ['Writ'],
    }
    checkAgentToolNames([agent], ['Read', 'Bash', 'Agent', 'Write'])
    expect(getAgentFileWarnings()).toEqual([
      {
        filePath: join('/p/.maximo/agents', 'rev.md'),
        messages: [
          "names unknown tools 'Bashh' (ignored)",
          "names unknown disallowedTools 'Writ' (ignored)",
        ],
      },
    ])
  })

  test('agents without a file are skipped', () => {
    expect(agentFilePath({ agentType: 'x', source: 'built-in' })).toBeUndefined()
    checkAgentToolNames([{ agentType: 'x', source: 'flagSettings', tools: ['Nope'] }], [])
    expect(getAgentFileWarnings()).toEqual([])
  })
})
