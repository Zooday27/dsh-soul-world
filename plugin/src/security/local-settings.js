import { readFileSync, lstatSync } from 'node:fs'
import { parseEnv } from 'node:util'

// A single fixed file outside src. Never install entries in process.env.
// The Desktop package lies elsewhere. There the owner's setting names the file.
const local = new URL('../../.env.local', import.meta.url)
export function localSettings(file = local) {
  try {
    const info = lstatSync(file)
    if (!info.isFile() || info.nlink !== 1 || info.size > 16384) throw new Error('ENV_FILE')
    return parseEnv(readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return {}
    throw new Error('ENV_FILE')
  }
}
