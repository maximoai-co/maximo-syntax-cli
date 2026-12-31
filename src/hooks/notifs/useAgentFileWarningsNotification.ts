import type { Notification } from '../../context/notifications.js'
import {
  takeUnshownAgentFileWarnings,
} from '../../tools/AgentTool/agentFileWarnings.js'
import { useStartupNotification } from './useStartupNotification.js'

/** A11: the notice for agent file problems found while loading agents. */
export function agentFileWarningsNotification(): Notification | null {
  const list = takeUnshownAgentFileWarnings()
  if (list.length === 0) return null
  const first = list[0]!
  const name = first.filePath.split(/[\\/]/).pop() ?? first.filePath
  const text =
    list.length === 1
      ? `Agent file ${name}: ${first.messages[0]}${first.messages.length > 1 ? ` (+${first.messages.length - 1} more)` : ''} · run maximo agents doctor`
      : `${list.length} agent files have problems · run maximo agents doctor`
  return {
    key: 'agent-file-warnings',
    text,
    color: 'warning',
    priority: 'medium',
    timeoutMs: 10000,
  }
}

export function useAgentFileWarningsNotification(): void {
  useStartupNotification(agentFileWarningsNotification)
}
