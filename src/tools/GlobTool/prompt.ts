export const GLOB_TOOL_NAME = 'Glob'

import { isLeanPromptEnabled } from '../../utils/leanPrompt.js'

export const LEAN_DESCRIPTION = 'Find files by glob pattern ("**/*.ts", "src/**/*.js"), newest first. For open-ended searches over several rounds, use the Agent tool.'

export function getGlobDescription(): string {
  return isLeanPromptEnabled() ? LEAN_DESCRIPTION : DESCRIPTION
}

export const DESCRIPTION = `- Fast file pattern matching tool that works with any codebase size
- Supports glob patterns like "**/*.js" or "src/**/*.ts"
- Returns matching file paths sorted by modification time
- Use this tool when you need to find files by name patterns
- When you are doing an open ended search that may require multiple rounds of globbing and grepping, use the Agent tool instead`
