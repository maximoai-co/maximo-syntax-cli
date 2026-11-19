import React from 'react'
import { MessageResponse } from '../../components/MessageResponse.js'
import { Text } from '../../ink.js'
import type { Output } from './CodeTool.js'

export function userFacingName(): string {
  return 'Code'
}

export function renderToolUseMessage(
  input: Partial<{ code: string; description: string }>,
  { verbose }: { verbose: boolean },
): React.ReactNode {
  const code = input.code ?? ''
  const lines = code.split('\n').filter(l => l.trim())
  if (verbose) return code
  if (input.description) return `${input.description} (${lines.length} line${lines.length === 1 ? '' : 's'})`
  const first = (lines[0] ?? '').trim()
  return lines.length > 1 ? `${first.slice(0, 90)} … (${lines.length} lines)` : first.slice(0, 120)
}

export function renderToolResultMessage(
  output: Output,
  _progress: unknown[],
  { verbose }: { verbose: boolean },
): React.ReactNode {
  const summary = `${output.calls} tool call${output.calls === 1 ? '' : 's'} in ${(output.durationMs / 1000).toFixed(1)}s`
  if (output.error) {
    return (
      <MessageResponse>
        <Text color="error">{verbose ? output.error : output.error.split('\n')[0]}</Text>
        <Text dimColor> · {summary}</Text>
      </MessageResponse>
    )
  }
  const value = output.value ?? ''
  const preview = verbose ? `${output.logs ? `${output.logs}\n` : ''}${value}` : value.split('\n').slice(0, 3).join(' ').slice(0, 160)
  return (
    <MessageResponse>
      <Text>
        {preview ? `${preview} ` : ''}
        <Text dimColor>· {summary}</Text>
      </Text>
    </MessageResponse>
  )
}
