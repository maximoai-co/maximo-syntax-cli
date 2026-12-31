/**
 * C11: `maximo config doctor` — shows where each effective setting comes
 * from, which environment variables are set that Maximo Syntax reads, and
 * notices for older or unknown names. It only reads; nothing is changed.
 */
import {
  displayEnvValue,
  ENV_DESCRIPTIONS,
  ENV_GROUP_ORDER,
  ENV_NAMES,
  GENERAL_ENV,
  getEnvGroup,
  getLegacyEnvNotices,
  getUnknownMaximoEnv,
  isSecretName,
  type LegacyNotice,
} from '../../utils/settings/envCatalog.js'
import { writeToStdoutAndFlush } from '../../utils/process.js'

export type SettingRow = { key: string; value: string; source: string }
export type SourceRow = { source: string; path: string | null; exists: boolean; keys: number }
export type EnvRow = { name: string; value: string; group: string; description?: string }
export type ConfigReport = {
  sources: SourceRow[]
  settings: SettingRow[]
  errors: Array<{ file?: string; path: string; message: string }>
  env: EnvRow[]
  legacy: LegacyNotice[]
  unknown: string[]
}

const SOURCE_LABEL: Record<string, string> = {
  userSettings: 'user',
  projectSettings: 'project',
  localSettings: 'local',
  flagSettings: '--settings',
  policySettings: 'managed policy',
}

function shortJson(key: string, value: unknown): string {
  if (key === 'env' && value && typeof value === 'object') {
    const names = Object.keys(value as Record<string, unknown>)
    return `{${names.map(n => (isSecretName(n) ? `${n}: (hidden)` : `${n}: ${JSON.stringify((value as Record<string, unknown>)[n])}`)).join(', ')}}`.slice(0, 120)
  }
  if (isSecretName(key) && typeof value === 'string') return '(set, hidden)'
  const s = JSON.stringify(value) ?? String(value)
  return s.length > 80 ? `${s.slice(0, 77)}...` : s
}

/** Build the report. Separate from printing so it can be tested and used for --json. */
export async function buildConfigReport(env: NodeJS.ProcessEnv = process.env): Promise<ConfigReport> {
  const { getSettingsWithSources, getSettingsWithErrors, getSettingsFilePathForSource } = await import(
    '../../utils/settings/settings.js'
  )
  const { getEnabledSettingSources } = await import('../../utils/settings/constants.js')
  const { existsSync } = await import('node:fs')

  const { effective, sources } = getSettingsWithSources()
  const sourceRows: SourceRow[] = getEnabledSettingSources().map(source => {
    let path: string | null = null
    try {
      path = getSettingsFilePathForSource(source) ?? null
    } catch {
      path = null
    }
    const found = sources.find(s => s.source === source)
    return {
      source: SOURCE_LABEL[source] ?? source,
      path,
      exists: path ? existsSync(path) : found !== undefined,
      keys: found ? Object.keys(found.settings).length : 0,
    }
  })

  const settings: SettingRow[] = Object.keys(effective ?? {})
    .filter(k => k !== '$schema')
    .sort()
    .map(key => {
      // Sources are in merge order, so the last one that has the key wins.
      const winner = [...sources].reverse().find(s => key in (s.settings as Record<string, unknown>))
      return {
        key,
        value: shortJson(key, (effective as Record<string, unknown>)[key]),
        source: winner ? (SOURCE_LABEL[winner.source] ?? winner.source) : 'default',
      }
    })

  const { errors } = getSettingsWithErrors()

  const known = new Set(ENV_NAMES)
  const envRows: EnvRow[] = ENV_NAMES.filter(n => env[n] !== undefined && !GENERAL_ENV.has(n)).map(name => ({
    name,
    value: displayEnvValue(name, env[name] ?? ''),
    group: getEnvGroup(name),
    description: ENV_DESCRIPTIONS[name],
  }))

  return {
    sources: sourceRows,
    settings,
    errors: errors.map(e => ({ file: e.file, path: String(e.path ?? ''), message: e.message })),
    env: envRows,
    legacy: getLegacyEnvNotices(env, known),
    unknown: getUnknownMaximoEnv(env, known),
  }
}

export function formatConfigReport(r: ConfigReport): string {
  const out: string[] = []
  out.push('Settings files (later ones win):')
  for (const s of r.sources) {
    const where = s.path ?? '(not a file)'
    out.push(`  ${s.source.padEnd(15)} ${where}${s.exists ? (s.keys ? ` · ${s.keys} setting${s.keys === 1 ? '' : 's'}` : '') : ' · not found'}`)
  }
  out.push('')
  if (r.errors.length) {
    out.push('Problems in settings files (these settings are ignored):')
    for (const e of r.errors) out.push(`  ${e.file ? `${e.file}: ` : ''}${e.path ? `${e.path}: ` : ''}${e.message}`)
    out.push('')
  }
  out.push(r.settings.length ? 'Effective settings:' : 'Effective settings: none set, defaults apply.')
  for (const s of r.settings) out.push(`  ${s.key} = ${s.value}  (${s.source})`)
  out.push('')
  if (r.env.length) {
    out.push('Environment variables Maximo Syntax reads that are set:')
    for (const g of ENV_GROUP_ORDER) {
      const rows = r.env.filter(e => e.group === g)
      if (!rows.length) continue
      out.push(`  ${g}:`)
      for (const e of rows) out.push(`    ${e.name}=${e.value}${e.description ? `  · ${e.description}` : ''}`)
    }
  } else {
    out.push('Environment variables: none of the ones Maximo Syntax reads are set.')
  }
  const notices: string[] = []
  const unread: string[] = []
  for (const l of r.legacy) {
    if (l.replacement && l.stillRead) notices.push(`${l.name} is an older name. It still works; ${l.replacement} is the current one.`)
    else if (l.replacement) notices.push(`${l.name} is an older name that this version doesn't read. Use ${l.replacement}.`)
    else if (l.stillRead) notices.push(`${l.name} is an older name. It still works.`)
    else unread.push(l.name)
  }
  if (unread.length) {
    const shown = unread.slice(0, 8).join(', ')
    notices.push(
      `${unread.length} other CLAUDE_* or OPENCLAUDE_* variable${unread.length === 1 ? ' is' : 's are'} set that Maximo Syntax doesn't read, often left over from other tools: ${shown}${unread.length > 8 ? ', ...' : ''}.`,
    )
  }
  for (const u of r.unknown) notices.push(`${u} isn't read by this version (check the spelling).`)
  if (notices.length) {
    out.push('')
    out.push('Notices:')
    for (const n of notices) out.push(`  - ${n}`)
  }
  out.push('')
  out.push('All variables: docs/environment.md · settings schema: maximo config schema')
  return out.join('\n') + '\n'
}

export async function configDoctorHandler(options: { json?: boolean } = {}): Promise<void> {
  const report = await buildConfigReport()
  await writeToStdoutAndFlush(options.json ? JSON.stringify(report, null, 2) + '\n' : formatConfigReport(report))
}

export async function configSchemaHandler(): Promise<void> {
  const { generateSettingsJSONSchema } = await import('../../utils/settings/schemaOutput.js')
  await writeToStdoutAndFlush(generateSettingsJSONSchema() + '\n')
}
