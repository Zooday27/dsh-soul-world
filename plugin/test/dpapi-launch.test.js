import { test } from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dpapiProtect, dpapiUnprotect, dpapiProtector } from '../src/security/dpapi.js'

// A10: the DPAPI helper must launch Windows PowerShell by its trusted absolute path, never by the bare name.
// No real PowerShell or DPAPI runs here: child_process.spawn is replaced by a fake DPAPI child for each test,
// and SystemRoot points at a synthetic folder holding an empty powershell.exe.

/** A fake DPAPI child: reversible transform of the stdin payload; a blob without the marker fails like DPAPI. */
export function fakeDpapiChild() {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  let input = ''
  const respond = () => {
    const [mode, ent, data] = input.trim().split(' ')
    const key = Buffer.from(ent, 'base64')
    const xor = b => Buffer.from(b.map((x, i) => x ^ key[i % key.length] ^ 0x5a))
    const buf = Buffer.from(data, 'base64')
    let out
    if (mode === 'protect') out = Buffer.concat([Buffer.from('FDP1'), xor(buf)])
    else if (buf.subarray(0, 4).toString() === 'FDP1') out = xor(buf.subarray(4))
    if (out === undefined) { child.stdout.end(); child.stderr.end('Exception calling "Unprotect": the data is invalid\n'); setImmediate(() => child.emit('close', 1)); return }
    child.stdout.end(out.toString('base64'))
    child.stderr.end()
    setImmediate(() => child.emit('close', 0))
  }
  child.stdin = new Writable({ write(c, _e, cb) { input += c; cb() }, final(cb) { cb(); setImmediate(respond) } })
  return child
}

/** Replace child_process.spawn (and the ESM binding dpapi.js imported) for one test; returns the recorded calls. */
export function mockSpawn(t, impl = () => fakeDpapiChild()) {
  const original = cp.spawn
  const calls = []
  cp.spawn = (file, args, opts) => { calls.push({ file, args, opts }); return impl(file, args, opts) }
  syncBuiltinESMExports()
  t.after(() => { cp.spawn = original; syncBuiltinESMExports() })
  return calls
}

/** A synthetic SystemRoot with an empty powershell.exe (or without it). */
export function syntheticSystemRoot({ withExe = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sysroot-'))
  const dir = join(root, 'System32', 'WindowsPowerShell', 'v1.0')
  mkdirSync(dir, { recursive: true })
  if (withExe) writeFileSync(join(dir, 'powershell.exe'), '')
  return root
}
export function setSystemRoot(t, value) {
  const before = process.env.SystemRoot
  if (value === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = value
  t.after(() => { if (before === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = before })
}

test('A10: protect and unprotect launch Windows PowerShell by its absolute path, with unchanged arguments and options', async t => {
  const root = syntheticSystemRoot()
  setSystemRoot(t, root)
  const calls = mockSpawn(t)
  const data = Buffer.from('synthetic payload, not a credential')
  const entropy = Buffer.from('DSH-SoulWorld:test:v1')
  const blob = await dpapiProtect(data, entropy)
  assert.deepEqual(await dpapiUnprotect(blob, entropy), data)
  const p = dpapiProtector('credential-vault-test')
  assert.deepEqual(await p.unprotect(await p.protect(data)), data)
  const exe = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  assert.equal(calls.length, 4)
  for (const c of calls) {
    assert.equal(c.file, exe, 'absolute System32 path, never the bare name')
    assert.deepEqual(c.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'])
    assert.equal(c.args.length, 6)
    assert.match(c.args[5], /\[System\.Security\.Cryptography\.ProtectedData\]::Unprotect/)
    assert.deepEqual(c.opts, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  }
})

test('A10: an unresolvable launcher is a distinct error, nothing is spawned and there is no fallback to the bare name', async t => {
  const calls = mockSpawn(t)
  const cases = [['SystemRoot unset', undefined], ['SystemRoot relative', 'Windows'], ['SystemRoot drive-relative', 'C:Windows'], ['powershell.exe missing', syntheticSystemRoot({ withExe: false })]]
  for (const [name, value] of cases) {
    setSystemRoot(t, value)
    await assert.rejects(dpapiProtect(Buffer.from('payload'), Buffer.from('entropy')), e => e.code === 'DPAPI_LAUNCHER_UNRESOLVED', name)
    await assert.rejects(dpapiProtector('credential-vault-test').unprotect(Buffer.from('blob')), e => e.code === 'DPAPI_LAUNCHER_UNRESOLVED', name)
  }
  assert.deepEqual(calls.map(c => c.file), [], 'no spawn at all, in particular never "powershell.exe"')
})
