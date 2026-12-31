import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

import { getDistImportSpecifier } from './import-specifier.mjs'

test(
  'builds a file URL import specifier for dist/cli.mjs on Windows',
  { skip: process.platform !== 'win32' },
  () => {
    assert.equal(
      getDistImportSpecifier('C:\\repo\\bin'),
      'file:///C:/repo/dist/cli.mjs',
    )
  },
)

test('builds a file URL import specifier for dist/cli.mjs', () => {
  const base = join('/', 'repo', 'bin')
  assert.equal(
    getDistImportSpecifier(base),
    pathToFileURL(join(base, '..', 'dist', 'cli.mjs')).href,
  )
})
