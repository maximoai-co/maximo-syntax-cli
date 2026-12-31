/**
 * Escape XML/HTML special characters for safe interpolation into element
 * text content (between tags). Use when untrusted strings (process stdout,
 * user input, external data) go inside `<tag>${here}</tag>`.
 */
export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Escape for interpolation into a double- or single-quoted attribute value:
 * `<tag attr="${here}">`. Escapes quotes in addition to `& < >`.
 */
export function escapeXmlAttr(s: string): string {
  return escapeXml(s).replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

const NOTIFICATION_TAGS =
  'task-notification|task-id|tool-use-id|task-type|output-file|status|outcome|summary|reason|result|usage|worktree|worktreePath|worktreeBranch'
const NOTIFICATION_TAG_RE = new RegExp(`<(/?)(${NOTIFICATION_TAGS})(?=[\\s>/]|$)`, 'gi')

/**
 * A6: make text safe to place inside a task notification. Only the
 * notification's own tags are escaped (`</result>` becomes `&lt;/result>`), so
 * a report can't end its block early or fake another field, while code and
 * other markup in it stay readable.
 */
export function escapeNotificationText(s: string): string {
  return s.replace(NOTIFICATION_TAG_RE, '&lt;$1$2')
}
