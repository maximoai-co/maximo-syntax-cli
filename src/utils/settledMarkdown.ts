import type { Token, Tokens } from 'marked'
import type { CliHighlight } from './cliHighlight.js'
import { formatToken } from './markdown.js'
import type { ThemeName } from './theme.js'

/** A run of text, cut into parts that are drawn one under the other. */
export type SettledText = { type: 'text'; parts: string[]; last: string }
export type SettledPiece = SettledText | { type: 'table'; token: Tokens.Table }

/**
 * The finished blocks of an answer that is still being written.
 *
 * Drawing them as one growing text meant that each new paragraph parsed,
 * measured and wrapped all the ones above it again. Here each finished block
 * is formatted once and then left alone. The parts are cut at line breaks, so
 * stacked they give the same rows as the whole text: a part that ends with an
 * empty line keeps it, and only the very start and end are trimmed.
 */
export class SettledMarkdown {
  readonly pieces: SettledPiece[] = []
  private tokens: Token[] = []
  private done = 0
  private theme: ThemeName | undefined
  private highlight: CliHighlight | null | undefined

  /** Adds blocks that won't change any more. */
  add(tokens: Token[]): void {
    for (const token of tokens) this.tokens.push(token)
  }

  /** How many blocks there are; changes whenever there is more to draw. */
  get size(): number {
    return this.tokens.length
  }

  /** Formats the blocks that are new, or all of them in a new theme. */
  format(theme: ThemeName, highlight: CliHighlight | null): SettledPiece[] {
    if (theme !== this.theme || highlight !== this.highlight) {
      this.theme = theme
      this.highlight = highlight
      this.pieces.length = 0
      this.done = 0
    }
    for (; this.done < this.tokens.length; this.done++) {
      const token = this.tokens[this.done]!
      if (token.type === 'table') {
        this.pieces.push({ type: 'table', token: token as Tokens.Table })
      } else {
        this.addText(formatToken(token, theme, 0, null, null, highlight))
      }
    }
    return this.pieces
  }

  private addText(text: string): void {
    if (!text) return
    let piece = this.pieces.at(-1)
    if (piece?.type !== 'text') {
      text = text.trimStart()
      if (!text) return
      piece = { type: 'text', parts: [], last: '' }
      this.pieces.push(piece)
    }
    // Cut at the line break between the last block and this one. An empty part
    // would take no row at all, so a lone line break stays with what follows.
    if (text.trim() && piece.last.length > 1 && piece.last.endsWith('\n')) {
      piece.parts.push(piece.last.slice(0, -1))
      piece.last = text
    } else {
      piece.last += text
    }
  }
}
