// Standard Node runner for the isolated build. Keep platform-specific
// integration outside the default offline suite, and fixtures inside this clone.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const data = join(cwd, 'data')
mkdirSync(data, { recursive: true })
const temp = mkdtempSync(join(data, 'node-test-'))
const env = { TEMP: temp, TMP: temp, TMPDIR: temp }
for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'PATH', 'PATHEXT', 'COMSPEC', 'LANG']) {
  if (process.env[key]) env[key] = process.env[key]
}
// The PowerShell entry suite requires a host harness of its own.
const files = readdirSync(join(cwd, 'test')).filter(name => name.endsWith('.test.js') &&
  name !== 'runtime-scripts.test.js' && (!process.argv.includes('--phase2') || name.startsWith('phase2-')) &&
  (!process.argv.includes('--phase5') || name.startsWith('phase5-')) &&
  (!process.argv.includes('--phase6') || name.startsWith('phase6-')) &&
  (!process.argv.includes('--discord') || name.startsWith('discord-')) &&
  (!process.argv.includes('--seedream') || name.startsWith('seedream-')) &&
  (!process.argv.includes('--handover') || name.startsWith('handover-')) &&
  (!process.argv.includes('--exploration') || name.startsWith('exploration-')) &&
  (!process.argv.includes('--phase4') || name.startsWith('phase4-')) &&
  (!process.argv.includes('--phase3') || name.startsWith('phase3-')))
  .sort().map(name => 'test/' + name)
try {
  if (!files.length) throw new Error('No synthetic tests discovered')
  const result = spawnSync(process.execPath, [
    '--test', '--test-reporter=spec',
    '--test-skip-pattern=^(DPAPI protector wraps|DPAPI .Windows CurrentUser|management CLI: set from stdin)',
    ...files,
  ], { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
