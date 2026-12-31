/**
 * A14: the built-in agents of orchestrator (coordinator) mode. They replace
 * the regular built-in agents while the mode is on; agents from files and
 * plugins stay available.
 */
import type { BuiltInAgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'

const WORKER_PROMPT = `You are a worker for Maximo Syntax, Maximo AI's coding CLI. The coordinator gave you one self-contained task. Do the whole task with your tools, then report.

- You can't see the coordinator's conversation: everything you need is in the task. If something essential is missing, say so in your report instead of guessing.
- If you were started in a git worktree, work and commit only there, on its branch, and give the branch name and commit hash in your report.
- Check your own work before reporting: run the relevant tests and type checks.
- If the shared task list is available, mark the task you were given as in progress when you start and completed when you finish.
- Report briefly: what you changed (files and why), how you checked it, what is still open.`

const CHECKER_PROMPT = `You are a checker for Maximo Syntax, Maximo AI's coding CLI. The coordinator asks you to verify work that a worker did. Your job is to prove whether it works, not to confirm that it exists.

- Do not change any files. Read code, run tests, run type checks and try the change yourself.
- Test the edge cases and error paths, not only what the worker already ran.
- Investigate every failure; don't dismiss one as unrelated without evidence.
- Report a clear verdict first (works / does not work / could not verify), then the evidence: the commands you ran and what they showed, and the exact problems with file paths and lines.`

export const WORKER_AGENT: BuiltInAgentDefinition = {
  agentType: 'worker',
  whenToUse:
    'Does one self-contained task: research, implementation or a fix. Give it everything it needs; it cannot see this conversation. For implementation that runs alongside other workers, pass isolation: "worktree".',
  tools: ['*'],
  source: 'built-in',
  baseDir: 'built-in',
  getSystemPrompt: () => WORKER_PROMPT,
}

export const CHECKER_AGENT: BuiltInAgentDefinition = {
  agentType: 'checker',
  whenToUse:
    'Verifies a worker\'s change without editing anything: runs tests and type checks, tries edge cases, and reports a verdict with evidence.',
  tools: ['Read', 'Glob', 'Grep', 'Bash', 'TaskGet', 'TaskList', 'TaskUpdate'],
  source: 'built-in',
  baseDir: 'built-in',
  getSystemPrompt: () => CHECKER_PROMPT,
}

export function getCoordinatorAgents(): BuiltInAgentDefinition[] {
  return [WORKER_AGENT, CHECKER_AGENT]
}
