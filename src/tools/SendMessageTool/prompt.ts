
export const DESCRIPTION = "Send a message to another agent";

/** A7: with agent teams off, the tool only continues sub-agents. */
export function getContinuationOnlyPrompt(): string {
  return `
# SendMessage

Continue a sub-agent you started with the Agent tool. It keeps its full context.

\`\`\`json
{"to": "<agentId from the Agent result>", "message": "now also check the tests"}
\`\`\`

If the agent is still running, the message reaches it at its next step. If it has finished, it resumes in the background with your message and you're told when it's done. Agent teams are off, so there are no teammates to message and no broadcast.
`.trim();
}

export function getPrompt(): string {
  const udsRow = "";
  const udsSection = "";
  return `
# SendMessage

Send a message to another agent.

\`\`\`json
{"to": "researcher", "summary": "assign task 1", "message": "start on task #1"}
\`\`\`

| \`to\` | |
|---|---|
| \`"researcher"\` | Teammate by name |
| \`"*"\` | Broadcast to all teammates — expensive (linear in team size), use only when everyone genuinely needs it |${udsRow}

Your plain text output is NOT visible to other agents — to communicate, you MUST call this tool. Messages from teammates are delivered automatically; you don't check an inbox. Refer to teammates by name, never by UUID. When relaying, don't quote the original — it's already rendered to the user.${udsSection}

## Protocol responses (legacy)

If you receive a JSON message with \`type: "shutdown_request"\` or \`type: "plan_approval_request"\`, respond with the matching \`_response\` type — echo the \`request_id\`, set \`approve\` true/false:

\`\`\`json
{"to": "team-lead", "message": {"type": "shutdown_response", "request_id": "...", "approve": true}}
{"to": "researcher", "message": {"type": "plan_approval_response", "request_id": "...", "approve": false, "feedback": "add error handling"}}
\`\`\`

Approving shutdown terminates your process. Rejecting plan sends the teammate back to revise. Don't originate \`shutdown_request\` unless asked. Don't send structured JSON status messages — use TaskUpdate.
`.trim();
}
