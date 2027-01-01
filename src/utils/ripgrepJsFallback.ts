/**
 * Pure-JS stand-in for ripgrep, used only when no `rg` binary can be found.
 *
 * It understands the arguments this CLI passes to ripgrep:
 *   --files, -l, -c, -n, -i, -F, -e/--regexp, -m, -A/-B/-C,
 *   --glob/-g (gitignore-style, `!` to exclude, later globs win),
 *   --hidden, --no-ignore, --no-ignore-vcs, --follow/-L, --max-depth,
 *   --sort=modified|path, --max-columns, --type, -U/--multiline(-dotall).
 * Unknown flags are ignored. Like ripgrep it respects .gitignore (inside a
 * git repository), .ignore and .rgignore files, skips hidden files unless
 * --hidden, skips binary files when searching contents, and prints paths
 * joined to the search target.
 *
 * It is slower than ripgrep and its regexes are JavaScript regexes, so a few
 * Rust-only constructs behave differently. The CLI ships ripgrep through the
 * @vscode/ripgrep optional dependency; this exists so search still works
 * when that package could not be installed.
 */
import type { Dirent, Stats } from 'fs'
import { readdir, readFile, realpath, stat } from 'fs/promises'
import ignore, { type Ignore } from 'ignore'
import * as path from 'path'
import picomatch from 'picomatch'

export type ParsedRgArgs = {
  listFiles: boolean
  filesWithMatches: boolean
  count: boolean
  lineNumbers: boolean
  caseInsensitive: boolean
  fixedStrings: boolean
  multiline: boolean
  multilineDotall: boolean
  patterns: string[]
  globs: string[]
  types: string[]
  hidden: boolean
  noIgnore: boolean
  noIgnoreVcs: boolean
  follow: boolean
  maxDepth: number | undefined
  maxCount: number | undefined
  maxColumns: number | undefined
  before: number
  after: number
  sort: 'modified' | 'path' | undefined
}

// Value-taking flags we don't implement; their value must be skipped.
const IGNORED_VALUE_FLAGS = new Set([
  '--max-filesize',
  '--threads',
  '-j',
  '--encoding',
  '-E',
  '--type-not',
  '-T',
  '--color',
  '--colors',
  '--path-separator',
  '--context-separator',
  '--field-match-separator',
  '--iglob',
])

/** Parses ripgrep-style arguments. Exported for tests. */
export function parseRgArgs(args: string[]): ParsedRgArgs {
  const p: ParsedRgArgs = {
    listFiles: false,
    filesWithMatches: false,
    count: false,
    lineNumbers: false,
    caseInsensitive: false,
    fixedStrings: false,
    multiline: false,
    multilineDotall: false,
    patterns: [],
    globs: [],
    types: [],
    hidden: false,
    noIgnore: false,
    noIgnoreVcs: false,
    follow: false,
    maxDepth: undefined,
    maxCount: undefined,
    maxColumns: undefined,
    before: 0,
    after: 0,
    sort: undefined,
  }
  let positionalPattern: string | undefined
  const num = (v: string | undefined) => {
    const n = Number.parseInt(v ?? '', 10)
    return Number.isFinite(n) && n >= 0 ? n : undefined
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    const eq = a.startsWith('--') ? a.indexOf('=') : -1
    const flag = eq > 0 ? a.slice(0, eq) : a
    const inline = eq > 0 ? a.slice(eq + 1) : undefined
    const value = () => (inline !== undefined ? inline : args[++i])
    switch (flag) {
      case '--files':
        p.listFiles = true
        break
      case '-l':
      case '--files-with-matches':
        p.filesWithMatches = true
        break
      case '-c':
      case '--count':
        p.count = true
        break
      case '-n':
      case '--line-number':
        p.lineNumbers = true
        break
      case '-i':
      case '--ignore-case':
        p.caseInsensitive = true
        break
      case '-F':
      case '--fixed-strings':
        p.fixedStrings = true
        break
      case '-U':
      case '--multiline':
        p.multiline = true
        break
      case '--multiline-dotall':
        p.multilineDotall = true
        break
      case '-e':
      case '--regexp':
        p.patterns.push(value() ?? '')
        break
      case '-g':
      case '--glob':
        p.globs.push(value() ?? '')
        break
      case '-t':
      case '--type':
        p.types.push(value() ?? '')
        break
      case '--hidden':
      case '-.':
        p.hidden = true
        break
      case '--no-ignore':
        p.noIgnore = true
        break
      case '--no-ignore-vcs':
        p.noIgnoreVcs = true
        break
      case '-L':
      case '--follow':
        p.follow = true
        break
      case '-d':
      case '--max-depth':
        p.maxDepth = num(value())
        break
      case '-m':
      case '--max-count':
        p.maxCount = num(value())
        break
      case '-M':
      case '--max-columns':
        p.maxColumns = num(value())
        break
      case '-A':
      case '--after-context':
        p.after = num(value()) ?? 0
        break
      case '-B':
      case '--before-context':
        p.before = num(value()) ?? 0
        break
      case '-C':
      case '--context': {
        const n = num(value()) ?? 0
        p.before = n
        p.after = n
        break
      }
      case '--sort': {
        const v = value()
        p.sort = v === 'modified' ? 'modified' : v === 'path' ? 'path' : undefined
        break
      }
      default:
        if (IGNORED_VALUE_FLAGS.has(flag)) {
          if (inline === undefined) i++
        } else if (!a.startsWith('-') && positionalPattern === undefined && !p.patterns.length) {
          positionalPattern = a
        }
      // Other flags (--no-config, --no-heading, -H, ...) need no handling.
    }
  }
  if (!p.patterns.length && positionalPattern !== undefined) p.patterns.push(positionalPattern)
  return p
}

// A subset of ripgrep's built-in file types.
const FILE_TYPES: Record<string, string[]> = {
  c: ['*.c', '*.h'],
  cpp: ['*.cpp', '*.cc', '*.cxx', '*.c++', '*.hpp', '*.hh', '*.hxx', '*.h', '*.inl'],
  cs: ['*.cs'],
  css: ['*.css', '*.scss', '*.sass', '*.less'],
  go: ['*.go'],
  html: ['*.html', '*.htm', '*.xhtml'],
  java: ['*.java', '*.jsp'],
  js: ['*.js', '*.jsx', '*.mjs', '*.cjs', '*.vue'],
  json: ['*.json', '*.jsonl'],
  kotlin: ['*.kt', '*.kts'],
  lua: ['*.lua'],
  markdown: ['*.md', '*.markdown', '*.mdx', '*.mkd'],
  md: ['*.md', '*.markdown', '*.mdx', '*.mkd'],
  php: ['*.php', '*.php3', '*.php4', '*.php5', '*.phtml'],
  py: ['*.py', '*.pyi'],
  rb: ['*.rb', '*.gemspec', 'Gemfile', 'Rakefile'],
  ruby: ['*.rb', '*.gemspec', 'Gemfile', 'Rakefile'],
  rust: ['*.rs'],
  scala: ['*.scala', '*.sbt'],
  sh: ['*.sh', '*.bash', '*.zsh', '*.ksh', '.bashrc', '.zshrc', '.profile'],
  sql: ['*.sql'],
  swift: ['*.swift'],
  toml: ['*.toml', 'Cargo.lock'],
  ts: ['*.ts', '*.tsx', '*.mts', '*.cts'],
  typescript: ['*.ts', '*.tsx', '*.mts', '*.cts'],
  xml: ['*.xml', '*.xsd', '*.xsl', '*.svg'],
  yaml: ['*.yaml', '*.yml'],
}

type GlobRule = { exclude: boolean; dirOnly: boolean; test: (rel: string, base: string) => boolean }

function compileGlob(raw: string): GlobRule | null {
  let g = raw
  const exclude = g.startsWith('!')
  if (exclude) g = g.slice(1)
  if (!g) return null
  const dirOnly = g.endsWith('/')
  if (dirOnly) g = g.replace(/\/+$/, '')
  // gitignore semantics: a pattern with no slash (other than a trailing one)
  // matches a name at any depth; otherwise it is anchored to the search root.
  const anchored = g.includes('/')
  if (g.startsWith('/')) g = g.slice(1)
  const isMatch = picomatch(g, { dot: true })
  return {
    exclude,
    dirOnly,
    test: anchored ? (rel) => isMatch(rel) : (_rel, base) => isMatch(base),
  }
}

/** Last matching rule wins, as with ripgrep's --glob overrides. */
function lastGlobMatch(rules: GlobRule[], rel: string, isDir: boolean): GlobRule | undefined {
  const base = rel.slice(rel.lastIndexOf('/') + 1)
  let hit: GlobRule | undefined
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue
    if (r.test(rel, base)) hit = r
  }
  return hit
}

type IgnoreScope = { dir: string; ig: Ignore }

async function readIgnoreFile(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

async function findGitRoot(start: string): Promise<string | null> {
  let dir = start
  for (;;) {
    if (await exists(path.join(dir, '.git'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

async function scopeFor(dir: string, opts: ParsedRgArgs, inGitRepo: boolean): Promise<IgnoreScope | null> {
  if (opts.noIgnore) return null
  const files = ['.ignore', '.rgignore']
  if (inGitRepo && !opts.noIgnoreVcs) files.unshift('.gitignore')
  let ig: Ignore | null = null
  for (const name of files) {
    const text = await readIgnoreFile(path.join(dir, name))
    if (text === null) continue
    ig ??= ignore({ ignorecase: false })
    ig.add(text)
  }
  return ig ? { dir, ig } : null
}

function isIgnored(scopes: IgnoreScope[], absPath: string, isDir: boolean): boolean {
  let ignored = false
  for (const { dir, ig } of scopes) {
    let rel = path.relative(dir, absPath)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
    rel = rel.split(path.sep).join('/')
    if (isDir) rel += '/'
    const r = ig.test(rel)
    if (r.ignored) ignored = true
    else if (r.unignored) ignored = false
  }
  return ignored
}

export type WalkedFile = { path: string; mtimeMs: number }

/**
 * Lists the files ripgrep would search under `target`, honoring the parsed
 * filters. Paths are joined to `target` as given (absolute in, absolute out).
 */
export async function listFilesJs(
  opts: ParsedRgArgs,
  target: string,
  abortSignal: AbortSignal,
): Promise<WalkedFile[]> {
  const root = path.resolve(target)
  const rootStat = await stat(root) // throws for a missing target, like rg
  const out: WalkedFile[] = []
  if (rootStat.isFile()) {
    return [{ path: target, mtimeMs: rootStat.mtimeMs }]
  }

  const rules = opts.globs.map(compileGlob).filter((r): r is GlobRule => r !== null)
  for (const t of opts.types) {
    const patterns = FILE_TYPES[t]
    if (!patterns) throw new Error(`unrecognized file type: ${t}`)
    // Types act as include globs, checked before the user's globs.
    rules.unshift(...patterns.map((g) => compileGlob(g)!))
  }
  const hasIncludes = rules.some((r) => !r.exclude)

  const gitRoot = opts.noIgnore || opts.noIgnoreVcs ? null : await findGitRoot(root)
  const inGitRepo = gitRoot !== null

  // Ignore files in parent directories apply too (ripgrep's default).
  const baseScopes: IgnoreScope[] = []
  if (!opts.noIgnore) {
    const ancestors: string[] = []
    for (let dir = path.dirname(root); ; dir = path.dirname(dir)) {
      ancestors.unshift(dir)
      if (path.dirname(dir) === dir) break
    }
    for (const dir of ancestors) {
      const s = await scopeFor(dir, opts, inGitRepo && gitRoot !== null && dir.startsWith(gitRoot))
      if (s) baseScopes.push(s)
    }
    if (gitRoot && !opts.noIgnoreVcs) {
      const exclude = await readIgnoreFile(path.join(gitRoot, '.git', 'info', 'exclude'))
      if (exclude) baseScopes.unshift({ dir: gitRoot, ig: ignore({ ignorecase: false }).add(exclude) })
    }
  }

  const seenDirs = new Set<string>()
  const toRel = (abs: string) => path.relative(root, abs).split(path.sep).join('/')
  const display = (abs: string) => path.join(target, path.relative(root, abs))

  async function walk(dir: string, depth: number, scopes: IgnoreScope[]): Promise<void> {
    if (abortSignal.aborted) return
    if (opts.follow) {
      let real: string
      try {
        real = await realpath(dir)
      } catch {
        return
      }
      if (seenDirs.has(real)) return // symlink loop
      seenDirs.add(real)
    }
    const own = await scopeFor(dir, opts, inGitRepo)
    const here = own ? [...scopes, own] : scopes
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const ent of entries) {
      if (abortSignal.aborted) return
      if (ent.name === '.git') continue
      if (!opts.hidden && ent.name.startsWith('.')) continue
      const abs = path.join(dir, ent.name)
      let isDir = ent.isDirectory()
      let isFile = ent.isFile()
      let st: Stats | undefined
      if (ent.isSymbolicLink()) {
        if (!opts.follow) {
          // ripgrep lists symlinked files only when following links.
          continue
        }
        try {
          st = await stat(abs)
        } catch {
          continue
        }
        isDir = st.isDirectory()
        isFile = st.isFile()
      }
      const rel = toRel(abs)
      // --glob overrides take precedence over ignore files, as in ripgrep.
      if (isDir) {
        const hit = lastGlobMatch(rules, rel, true)
        if (hit ? hit.exclude : isIgnored(here, abs, true)) continue
        if (opts.maxDepth !== undefined && depth + 1 > opts.maxDepth) continue
        await walk(abs, depth + 1, here)
      } else if (isFile) {
        if (opts.maxDepth !== undefined && depth + 1 > opts.maxDepth) continue
        const hit = lastGlobMatch(rules, rel, false)
        if (hit) {
          if (hit.exclude) continue
        } else if (isIgnored(here, abs, false) || (hasIncludes && !ancestorIncluded(rules, rel))) {
          continue
        }
        let mtimeMs = 0
        if (opts.sort === 'modified') {
          try {
            mtimeMs = (st ?? (await stat(abs))).mtimeMs
          } catch {
            continue
          }
        }
        out.push({ path: display(abs), mtimeMs })
      }
    }
  }

  await walk(root, 0, baseScopes)
  if (opts.sort === 'modified') out.sort((a, b) => a.mtimeMs - b.mtimeMs)
  return out
}

/** An include glob that names a parent directory includes its files. */
function ancestorIncluded(rules: GlobRule[], rel: string): boolean {
  const parts = rel.split('/')
  for (let i = parts.length - 1; i > 0; i--) {
    const hit = lastGlobMatch(rules, parts.slice(0, i).join('/'), true)
    if (hit) return !hit.exclude
  }
  return false
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildRegex(opts: ParsedRgArgs): RegExp {
  const flags = (opts.caseInsensitive ? 'i' : '') + (opts.multiline ? 'gm' + (opts.multilineDotall ? 's' : '') : '')
  const sources = opts.patterns.map((p) => (opts.fixedStrings ? escapeRegExp(p) : p))
  const source = sources.length === 1 ? sources[0]! : sources.map((s) => `(?:${s})`).join('|')
  try {
    return new RegExp(source, flags)
  } catch {
    // Rust-only syntax: fall back to a literal search rather than failing.
    return new RegExp(sources.map(escapeRegExp).join('|'), flags)
  }
}

const MAX_FILE_BYTES = 20_000_000

function looksBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8192).includes(0)
}

/**
 * Runs a ripgrep-style search in JavaScript. Returns ripgrep's output lines.
 */
export async function ripGrepJsFallback(
  args: string[],
  target: string,
  abortSignal: AbortSignal,
): Promise<string[]> {
  const opts = parseRgArgs(args)
  let files: WalkedFile[]
  try {
    files = await listFilesJs(opts, target, abortSignal)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code
    // ripgrep reports an inaccessible target as an error; keep that shape for
    // callers that check for ENOENT/EACCES.
    if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') throw e
    return []
  }
  if (opts.listFiles) return files.map((f) => f.path)
  if (!opts.patterns.length) return []

  const regex = buildRegex(opts)
  // ripgrep omits the file name when searching a single file.
  let singleFile = false
  try {
    singleFile = (await stat(path.resolve(target))).isFile()
  } catch {}

  const results: string[] = []
  for (const { path: file } of files) {
    if (abortSignal.aborted) break
    let buf: Buffer
    try {
      const st = await stat(file)
      if (st.size > MAX_FILE_BYTES) continue
      buf = await readFile(file)
    } catch {
      continue
    }
    if (looksBinary(buf)) continue
    const lines = buf.toString('utf8').split(/\r?\n/)
    if (lines.length && lines[lines.length - 1] === '') lines.pop()

    const matched = opts.multiline ? multilineMatches(buf.toString('utf8'), regex) : null
    const isMatch = (i: number) => (matched ? matched.has(i) : regex.test(lines[i]!))

    let hits = 0
    const matchLines: number[] = []
    for (let i = 0; i < lines.length; i++) {
      if (opts.maxCount !== undefined && hits >= opts.maxCount) break
      if (!isMatch(i)) continue
      hits++
      matchLines.push(i)
      if (opts.filesWithMatches) break
    }
    if (!hits) continue
    if (opts.filesWithMatches) {
      results.push(file)
      continue
    }
    if (opts.count) {
      results.push(singleFile ? String(hits) : `${file}:${hits}`)
      continue
    }
    // With context, ripgrep separates groups (also across files) with "--".
    if ((opts.before || opts.after) && results.length) results.push('--')
    formatMatches(results, singleFile ? null : file, lines, matchLines, opts)
  }
  return results
}

/** Line indexes covered by any match of a multiline regex. */
function multilineMatches(text: string, regex: RegExp): Set<number> {
  const covered = new Set<number>()
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1)
  const lineAt = (offset: number) => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  regex.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = regex.exec(text))) {
    const start = lineAt(m.index)
    const end = lineAt(m.index + Math.max(0, m[0].length - 1))
    for (let l = start; l <= end; l++) covered.add(l)
    if (m[0].length === 0) regex.lastIndex++
  }
  return covered
}

function formatMatches(
  out: string[],
  file: string | null,
  lines: string[],
  matchLines: number[],
  opts: ParsedRgArgs,
): void {
  const matchSet = new Set(matchLines)
  const clip = (text: string, isMatch: boolean) =>
    opts.maxColumns && text.length > opts.maxColumns
      ? isMatch
        ? '[Omitted long matching line]'
        : '[Omitted long context line]'
      : text
  const line = (i: number, isMatch: boolean) => {
    const sep = isMatch ? ':' : '-'
    const prefix = (file !== null ? file + sep : '') + (opts.lineNumbers ? `${i + 1}${sep}` : '')
    return prefix + clip(lines[i]!, isMatch)
  }
  if (!opts.before && !opts.after) {
    for (const i of matchLines) out.push(line(i, true))
    return
  }
  let lastPrinted = -1
  for (const m of matchLines) {
    const from = Math.max(0, m - opts.before, lastPrinted + 1)
    if (lastPrinted >= 0 && from > lastPrinted + 1) out.push('--')
    const to = Math.min(lines.length - 1, m + opts.after)
    for (let i = from; i <= to; i++) {
      if (i <= lastPrinted) continue
      out.push(line(i, matchSet.has(i)))
      lastPrinted = i
    }
  }
}
