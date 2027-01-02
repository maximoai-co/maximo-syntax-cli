/**
 * A code block that is still being written.
 *
 * Colouring all of it again for every new line made a long file cost more
 * with each line, until the interface could not keep up. Lines far enough
 * from the end are coloured once and kept. A cut is only made where the lines
 * after it get the same colours on their own as they have in the whole block,
 * so never inside a comment or a string that runs over several lines.
 */
const CUT_AT_LINES = 48
const KEEP_LINES = 12

export class GrowingCode {
  /** Finished lines, already coloured. Drawn one under the other. */
  readonly parts: string[] = []
  private kept = ''
  private cutAt = CUT_AT_LINES
  private format: ((code: string) => string) | undefined
  private formatKey: unknown[] = []

  /**
   * Takes the whole code so far and returns the coloured lines that come
   * after `parts`. `key` is what the colours depend on besides the code.
   */
  update(
    code: string,
    format: (code: string) => string,
    key: unknown[],
  ): string {
    const sameColours = key.length === this.formatKey.length && key.every((k, i) => k === this.formatKey[i])
    if (!sameColours || !code.startsWith(this.kept)) {
      this.parts.length = 0
      this.kept = ''
      this.cutAt = CUT_AT_LINES
      this.formatKey = key
    }
    this.format = format
    const rest = code.slice(this.kept.length)
    const coloured = format(rest)
    return this.cut(rest, coloured) ?? coloured
  }

  /** Moves the older lines into `parts`, or returns null when it can't yet. */
  private cut(rest: string, coloured: string): string | null {
    const lines = rest.split('\n')
    if (lines.length < this.cutAt) return null
    const at = lines.length - KEEP_LINES
    const colouredLines = coloured.split('\n')
    const tail = this.format!(lines.slice(at).join('\n'))
    if (
      colouredLines.length !== lines.length ||
      tail !== colouredLines.slice(at).join('\n')
    ) {
      // Inside something long. Look again when there is half as much more.
      this.cutAt = Math.ceil(lines.length * 1.5)
      return null
    }
    this.parts.push(colouredLines.slice(0, at).join('\n'))
    this.kept += lines.slice(0, at).join('\n') + '\n'
    this.cutAt = CUT_AT_LINES
    return tail
  }
}
