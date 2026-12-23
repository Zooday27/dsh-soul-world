#!/usr/bin/env node
// Management CLI for the Soul World credential vault (SEC-032).
//
//   node credential-vault.mjs set <REF>      value read from stdin (never from argv)
//   node credential-vault.mjs unset <REF>
//   node credential-vault.mjs list           names and update times only
//   node credential-vault.mjs check <REF>    configured: yes/no
//
// Options: --vault <path>  (default: $DSH_HOME/soulworld/secrets/credentials.vault)
// This tool never prints a value, a prefix, a suffix or a length.
import { join } from 'node:path'
import { CredentialVault, VaultError } from '../src/security/vault.js'
import { platformProtector } from '../src/security/protector.js'

const args = process.argv.slice(2)
const vi = args.indexOf('--vault')
let vaultPath
if (vi >= 0) { vaultPath = args[vi + 1]; args.splice(vi, 2) }
if (!vaultPath) {
  if (!process.env.DSH_HOME) { console.error('DSH_HOME is not set; pass --vault <path>'); process.exit(2) }
  vaultPath = join(process.env.DSH_HOME, 'soulworld', 'secrets', 'credentials.vault')
}
const [cmd, ref] = args
const vault = new CredentialVault({ path: vaultPath, protector: platformProtector('credential-vault') })

async function readStdin() {
  const chunks = []
  for await (const c of process.stdin) chunks.push(c)
  const buf = Buffer.concat(chunks)
  const value = buf.toString('utf8').replace(/\r?\n$/, '')
  buf.fill(0)
  return value
}

try {
  switch (cmd) {
    case 'set': {
      if (process.stdin.isTTY) { console.error('Pipe the value on stdin; it is never accepted as an argument.'); process.exit(2) }
      const existed = (await vault.describe(ref)).configured
      await vault.set(ref, await readStdin())
      console.log(`${existed ? 'Rotated' : 'Stored'} ${ref} in the encrypted vault.`)
      break
    }
    case 'unset':
      console.log((await vault.unset(ref)) ? `Removed ${ref}.` : `${ref} was not stored.`)
      break
    case 'list':
      for (const { ref: r, updatedAt } of await vault.listRefs()) console.log(`${r}\tupdated ${updatedAt}`)
      for (const { key, kind } of await vault.listRecords()) console.log(`${key}\t(${kind} record)`)
      break
    case 'check':
      console.log(`${ref}: ${(await vault.describe(ref)).configured ? 'configured' : 'not configured'}`)
      break
    default:
      console.error('usage: credential-vault.mjs set|unset|check <REF> | list  [--vault <path>]')
      process.exit(2)
  }
} catch (e) {
  console.error(e instanceof VaultError ? `vault: ${e.code}: ${e.message}` : `vault: ${/** @type {Error} */ (e).message}`)
  process.exit(1)
}
