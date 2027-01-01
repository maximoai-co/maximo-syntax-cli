import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'child_process'
import { createRequire } from 'module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseRgArgs, ripGrepJsFallback } from './ripgrepJsFallback.js'

// A real ripgrep to compare against: the @vscode/ripgrep package if it
// installed, else rg on PATH. Parity tests are skipped when neither exists.
function findRg(): string | null {
  try {
    const require = createRequire(import.meta.url)
    const bin = process.platform === 'win32' ? 'rg.exe' : 'rg'
    return require.resolve(
      `@vscode/ripgrep-${process.platform}-${process.arch}/bin/${bin}`,
    )
  } catch {}
  try {
    execFileSync('rg', ['--version'], { stdio: 'ignore' })
    return 'rg'
  } catch {
    return null
  }
}
const rg = findRg()

let root: string
let previousCwd: string
const write = (rel: string, text: string) => {
  const full = join(root, ...rel.split('/'))
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, text)
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'rg-fallback-'))
  // A git repo, so .gitignore applies (ripgrep ignores it outside repos).
  mkdirSync(join(root, '.git'))
  write('.gitignore', 'ignored.txt\nbuild/\n*.log\n')
  write('a.txt', 'alpha needle\nsecond line\nNEEDLE upper\n')
  write('ignored.txt', 'needle in ignored file\n')
  write('debug.log', 'needle in log\n')
  write('build/out.js', 'needle in build\n')
  write('.hidden/secret.md', 'needle hidden\n')
  write('.env', 'needle dotfile\n')
  write('src/main.ts', 'const x = 1\n// needle here\nfunction f() {}\n')
  write('src/util.js', 'export const needle = 2\n')
  write('src/deep/nested/file.md', '# title\nneedle deep\n')
  write('docs/readme.md', 'line one\nline two\nneedle three\nline four\nline five\nneedle six\n')
  write('docs/.rgignore', 'skip-me.md\n')
  write('docs/skip-me.md', 'needle skipped by rgignore\n')
  write('bin.dat', 'needle\u0000binary\n')
  write('multi.txt', 'start\nfoo\nbar\nend\n')
  write('long.txt', `${'x'.repeat(600)} needle\nshort needle\n`)
  // Relative targets resolve against the working directory, as with rg.
  previousCwd = process.cwd()
  process.chdir(root)
})

afterAll(() => {
  process.chdir(previousCwd)
  rmSync(root, { recursive: true, force: true })
})

const signal = () => new AbortController().signal

function realRg(args: string[], target: string): string[] {
  try {
    const out = execFileSync(rg!, ['--no-config', ...args, target], {
      cwd: root,
      encoding: 'utf8',
    })
    return out.split('\n').filter(Boolean)
  } catch (e: any) {
    if (e.status === 1) return [] // no matches
    throw e
  }
}

// ripgrep prints "./x" for a "." target where path.join gives "x".
const norm = (lines: string[]) =>
  lines.map(l => l.replaceAll('\\', '/').replace(/^\.\//, '')).sort()

// Each case runs the same arguments through ripgrep and the fallback.
const PARITY_CASES: Array<[string, string[]]> = [
  ['--files respects .gitignore, .rgignore and hidden', ['--files']],
  ['--files --hidden', ['--files', '--hidden']],
  ['--files --no-ignore --hidden', ['--files', '--no-ignore', '--hidden']],
  ['--files --no-ignore-vcs', ['--files', '--no-ignore-vcs']],
  ['--files with an include glob', ['--files', '--glob', '*.md']],
  ['--files with an anchored glob', ['--files', '--glob', 'src/**']],
  ['--files with brace glob', ['--files', '--glob', '**/*.{ts,js}']],
  ['--files with an exclude glob', ['--files', '--glob', '!src/']],
  [
    '--files where a later glob wins',
    ['--files', '--glob', '*.md', '--glob', '!docs/**'],
  ],
  ['--files --max-depth 1', ['--files', '--max-depth', '1']],
  ['--files --type ts', ['--files', '--type', 'ts']],
  ['content with line numbers', ['-n', 'needle']],
  ['files with matches', ['-l', 'needle']],
  ['counts', ['-c', 'needle']],
  ['case-insensitive', ['-i', '-n', 'needle']],
  ['fixed strings', ['-F', '-n', 'x = 1']],
  ['pattern given with -e', ['-n', '-e', 'needle']],
  ['context lines', ['-n', '-C', '1', 'needle', '--glob', 'docs/**']],
  ['before/after context', ['-n', '-B', '1', '-A', '2', 'three']],
  ['max count per file', ['-n', '-m', '1', 'needle']],
  ['max columns', ['-n', '--max-columns', '500', 'needle', '--glob', 'long.txt']],
  ['multiline', ['-n', '-U', '--multiline-dotall', 'foo.bar']],
  ['hidden content search', ['--hidden', '-l', 'needle']],
  ['no matches', ['-l', 'definitely-not-here']],
]

describe.skipIf(!rg)('JS fallback matches ripgrep', () => {
  for (const [name, args] of PARITY_CASES) {
    test(name, async () => {
      const expected = norm(realRg(args, '.'))
      const actual = norm(await ripGrepJsFallback(args, '.', signal()))
      // Compare as sets of lines: ripgrep's order is not defined.
      expect(actual).toEqual(expected)
      // Guard against vacuous passes for cases meant to find something.
      if (name !== 'no matches') expect(actual.length).toBeGreaterThan(0)
    })
  }

  test('absolute targets produce absolute paths', async () => {
    const expected = norm(realRg(['--files', '--glob', '*.md'], root))
    const actual = norm(
      await ripGrepJsFallback(['--files', '--glob', '*.md'], root, signal()),
    )
    expect(actual).toEqual(expected)
  })

  test('a single file target omits the file name', async () => {
    const target = join(root, 'a.txt')
    expect(norm(await ripGrepJsFallback(['-n', 'needle'], target, signal()))).toEqual(
      norm(realRg(['-n', 'needle'], target)),
    )
  })
})

describe('JS fallback without ripgrep', () => {
  // These run everywhere, including machines with no ripgrep at all.
  test('--files works (it returned nothing before)', async () => {
    const files = norm(await ripGrepJsFallback(['--files'], root, signal()))
    expect(files).toContain(join(root, 'a.txt').replaceAll('\\', '/'))
    expect(files).toContain(join(root, 'src/deep/nested/file.md').replaceAll('\\', '/'))
    expect(files.some(f => f.endsWith('ignored.txt'))).toBe(false)
    expect(files.some(f => f.includes('/build/'))).toBe(false)
    expect(files.some(f => f.includes('/.hidden/'))).toBe(false)
  })

  test('markdown discovery as the agent and skill loaders call it', async () => {
    const files = norm(
      await ripGrepJsFallback(
        ['--files', '--hidden', '--follow', '--no-ignore', '--glob', '*.md'],
        root,
        signal(),
      ),
    )
    expect(files.map(f => f.slice(root.length + 1)).sort()).toEqual(
      [
        '.hidden/secret.md',
        'docs/readme.md',
        'docs/skip-me.md',
        'src/deep/nested/file.md',
      ].sort(),
    )
  })

  test('--sort=modified orders oldest first', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rg-sort-'))
    try {
      const { utimesSync } = await import('fs')
      writeFileSync(join(dir, 'new.txt'), 'x')
      writeFileSync(join(dir, 'old.txt'), 'x')
      utimesSync(join(dir, 'old.txt'), 1_000, 1_000)
      utimesSync(join(dir, 'new.txt'), 2_000, 2_000)
      const files = await ripGrepJsFallback(['--files', '--sort=modified'], dir, signal())
      expect(files.map(f => f.slice(dir.length + 1))).toEqual(['old.txt', 'new.txt'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('skips binary files when searching contents', async () => {
    const hits = await ripGrepJsFallback(['-l', 'needle'], root, signal())
    expect(hits.some(f => f.endsWith('bin.dat'))).toBe(false)
  })

  test('a missing target rejects like ripgrep does', async () => {
    await expect(
      ripGrepJsFallback(['--files'], join(root, 'nope'), signal()),
    ).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('an aborted signal stops the walk', async () => {
    const ac = new AbortController()
    ac.abort()
    expect(await ripGrepJsFallback(['--files'], root, ac.signal)).toEqual([])
  })

  test('parses the Grep tool arguments', () => {
    const p = parseRgArgs([
      '--hidden',
      '--glob',
      '!.git',
      '--max-columns',
      '500',
      '-i',
      '-n',
      '-C',
      '2',
      '-e',
      '-dash',
      '--type',
      'ts',
    ])
    expect(p).toMatchObject({
      hidden: true,
      globs: ['!.git'],
      maxColumns: 500,
      caseInsensitive: true,
      lineNumbers: true,
      before: 2,
      after: 2,
      patterns: ['-dash'],
      types: ['ts'],
    })
  })
})
