import { queryModelWithoutStreaming } from '../../services/api/maximo.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { createAbortController } from '../abortController.js'
import { getCwd } from '../cwd.js'
import { toError } from '../errors.js'
import { logError } from '../log.js'
import {
  createUserMessage,
  extractTag,
  extractTextContent,
} from '../messages.js'
import { getSmallFastModel } from '../model/model.js'
import { asSystemPrompt } from '../systemPromptType.js'
import { getSkillDiscoveryLocations } from '../../skills/skillCompatibility.js'

const TURN_BATCH_SIZE = 5

export type SkillUpdate = {
  section: string
  change: string
  reason: string
}

export function initSkillImprovement(): void {
}

/**
 * Apply skill improvements by calling a side-channel LLM to rewrite the skill file.
 * Fire-and-forget — does not block the main conversation.
 */
export async function applySkillImprovement(
  skillName: string,
  updates: SkillUpdate[],
): Promise<void> {
  if (!skillName) return

  const { join } = await import('path')
  const fs = await import('fs/promises')

  // A command name can contain colon namespaces for nested skill folders.
  // Resolve it against every supported project/user root without allowing a
  // skill name to escape those roots.
  const skillPathParts = skillName.split(':')
  if (
    skillPathParts.length === 0 ||
    skillPathParts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))
  ) {
    logError(new Error(`Invalid skill name for improvement: ${skillName}`))
    return
  }

  const candidatePaths = getSkillDiscoveryLocations(getCwd())
    .filter(location => location.scope === 'user' || location.scope === 'project')
    .map(location => join(location.path, ...skillPathParts, 'SKILL.md'))

  let filePath: string | undefined
  let currentContent: string | undefined
  for (const candidatePath of candidatePaths) {
    try {
      currentContent = await fs.readFile(candidatePath, 'utf-8')
      filePath = candidatePath
      break
    } catch {
      // Try the next supported root in precedence order.
    }
  }

  if (!filePath || currentContent === undefined) {
    logError(
      new Error(
        `Failed to read skill file for improvement: ${skillName} (checked ${candidatePaths.join(', ')})`,
      ),
    )
    return
  }

  const updateList = updates.map(u => `- ${u.section}: ${u.change}`).join('\n')

  const response = await queryModelWithoutStreaming({
    messages: [
      createUserMessage({
        content: `You are editing a skill definition file. Apply the following improvements to the skill.

<current_skill_file>
${currentContent}
</current_skill_file>

<improvements>
${updateList}
</improvements>

Rules:
- Integrate the improvements naturally into the existing structure
- Preserve frontmatter (--- block) exactly as-is
- Preserve the overall format and style
- Do not remove existing content unless an improvement explicitly replaces it
- Output the complete updated file inside <updated_file> tags`,
      }),
    ],
    systemPrompt: asSystemPrompt([
      'You edit skill definition files to incorporate user preferences. Output only the updated file content.',
    ]),
    thinkingConfig: { type: 'disabled' as const },
    tools: [],
    signal: createAbortController().signal,
    options: {
      getToolPermissionContext: async () => getEmptyToolPermissionContext(),
      model: getSmallFastModel(),
      toolChoice: undefined,
      isNonInteractiveSession: false,
      hasAppendSystemPrompt: false,
      temperatureOverride: 0,
      agents: [],
      querySource: 'skill_improvement_apply',
      mcpTools: [],
    },
  })

  const responseText = extractTextContent(response.message.content).trim()

  const updatedContent = extractTag(responseText, 'updated_file')
  if (!updatedContent) {
    logError(
      new Error('Skill improvement apply: no updated_file tag in response'),
    )
    return
  }

  try {
    await fs.writeFile(filePath, updatedContent, 'utf-8')
  } catch (e) {
    logError(toError(e))
  }
}
