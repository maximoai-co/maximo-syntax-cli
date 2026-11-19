/**
 * Maximo Syntax 0.2.0 lean prompts: the same rules in fewer tokens for the
 * sections every request carries (auto memory, Agent).
 * MAXIMO_SYNTAX_LEAN_PROMPT=0 restores the long originals.
 */
export function isLeanPromptEnabled(): boolean {
  const v = process.env.MAXIMO_SYNTAX_LEAN_PROMPT
  return !(v !== undefined && ['0', 'false', 'no', 'off'].includes(v.trim().toLowerCase()))
}
