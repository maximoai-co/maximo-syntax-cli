/**
 * Detects if the current runtime is Bun.
 * Returns true when:
 * - Running a JS file via the `bun` command
 * - Running a Bun-compiled standalone executable
 */
export function isRunningWithBun(): boolean {
  // https://bun.com/guides/util/detect-bun
  return process.versions.bun !== undefined
}

/**
 * Detects if running as a Bun-compiled standalone executable.
 * This checks for embedded files which are present in compiled binaries.
 */
export function isInBundledMode(): boolean {
  return (
    typeof Bun !== 'undefined' &&
    Array.isArray(Bun.embeddedFiles) &&
    Bun.embeddedFiles.length > 0
  )
}

/**
 * True when this process is a single-file build made with `bun build
 * --compile` (scripts/build-native.mjs). Those builds carry no embedded files,
 * so isInBundledMode() is false for them; the entry point instead lives in
 * Bun's virtual file system ("/$bunfs/…", or "B:/~BUN/…" on Windows).
 * Such a build can't update itself through npm.
 */
export function isCompiledBinary(): boolean {
  if (typeof Bun === 'undefined') return false
  const main = String(Bun.main ?? '')
  return main.startsWith('/$bunfs/') || /^[a-z]:[\\/]~BUN[\\/]/i.test(main)
}
