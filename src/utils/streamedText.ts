/**
 * The answer being written, for the screen.
 *
 * Only finished lines are shown while an answer streams in, so most pieces of
 * text that arrive change nothing anyone can see. This keeps the whole text
 * and reports the finished lines when there is a new one, at most once per
 * `interval`. The first line, and the clearing at the end, are reported at
 * once: the clearing has to land in the same render as the finished message,
 * or the answer would blink or show twice.
 */
export class StreamedText {
  private written: string | null = null
  private shown = false
  private shownAt = Number.NEGATIVE_INFINITY
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly show: (lines: string | null) => void,
    private readonly interval = 33,
  ) {}

  /** Everything written so far, with the line in progress. */
  get text(): string | null {
    return this.written
  }

  append(piece: string): void {
    this.written = (this.written ?? '') + piece
    if (this.timer !== undefined || !piece.includes('\n')) return
    const wait = this.shownAt + this.interval - performance.now()
    if (wait <= 0) this.flush()
    else this.timer = setTimeout(() => this.flush(), wait)
  }

  clear(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.written = null
    this.shownAt = Number.NEGATIVE_INFINITY
    if (!this.shown) return
    this.shown = false
    this.show(null)
  }

  private flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.written === null) return
    this.shown = true
    this.shownAt = performance.now()
    this.show(this.written.slice(0, this.written.lastIndexOf('\n') + 1))
  }
}
