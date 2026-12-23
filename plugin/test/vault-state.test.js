import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CredentialVault } from '../src/security/vault.js'

// A21-b1 (publish order and flush failures) and A17 (error states, backoff, exact change stamp)
// for the Soul World credential vault and its DSH provider. Synthetic vaults and test values only:
// an AES test protector here, and a fake DPAPI child (no real PowerShell or DPAPI) for the provider tests.

const fakeSecret = () => `test-${randomBytes(18).toString('hex')}`
function aesProtector(k = randomBytes(32)) {
  return {
    kind: 'test-aes',
    protect: async data => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', k, iv); const b = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]) },
    unprotect: async blob => { const d = createDecipheriv('aes-256-gcm', k, blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); return Buffer.concat([d.update(blob.subarray(28)), d.final()]) },
  }
}
function setup(t, protector = aesProtector()) {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-vault-state-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'secrets', 'credentials.vault')
  return { dir, path, protector, vault: new CredentialVault({ path, protector }) }
}
const tmpFiles = path => readdirSync(join(path, '..')).filter(n => n.startsWith('.vault-'))

/** Record (and optionally fail) the fs calls vault.js makes on its temp file, for one test. */
function spyFs(t, { failFsync = () => false } = {}) {
  const names = ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'writeFileSync']
  const original = Object.fromEntries(names.map(n => [n, fs[n]]))
  const fdPath = new Map()
  const calls = []
  const isTmp = p => typeof p === 'string' && /[\\/]\.vault-[^\\/]+\.tmp$/.test(p)
  fs.openSync = (p, ...rest) => { const fd = original.openSync(p, ...rest); if (isTmp(p)) { fdPath.set(fd, p); calls.push(['openSync', p]) } return fd }
  fs.writeSync = (fd, ...rest) => { if (fdPath.has(fd)) calls.push(['writeSync', fdPath.get(fd)]); return original.writeSync(fd, ...rest) }
  fs.fsyncSync = fd => {
    if (fdPath.has(fd)) {
      calls.push(['fsyncSync', fdPath.get(fd)])
      if (failFsync()) throw Object.assign(new Error('EIO: i/o error, fsync (synthetic)'), { code: 'EIO' })
    }
    return original.fsyncSync(fd)
  }
  fs.closeSync = fd => { if (fdPath.has(fd)) calls.push(['closeSync', fdPath.get(fd)]); return original.closeSync(fd) }
  fs.renameSync = (a, b) => { if (isTmp(a)) calls.push(['renameSync', a, b]); return original.renameSync(a, b) }
  fs.writeFileSync = (p, ...rest) => { if (isTmp(p)) calls.push(['writeFileSync', p]); return original.writeFileSync(p, ...rest) }
  syncBuiltinESMExports()
  t.after(() => { Object.assign(fs, original); syncBuiltinESMExports() })
  return calls
}

test('A21-b1: a vault write is opened, written, flushed (fsync) and closed before the rename replaces the old file', async t => {
  const { vault, path } = setup(t)
  await vault.set('SOULWORLD_TEST_KEY', fakeSecret())
  const calls = spyFs(t)
  await vault.set('SOULWORLD_TEST_KEY', fakeSecret())
  const seq = calls.map(c => c[0]).filter((n, i, a) => !(n === 'writeSync' && a[i - 1] === 'writeSync'))
  assert.deepEqual(seq, ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync'])
  assert.ok(calls.every(c => c[1] === calls[0][1]), 'one temp file throughout')
  assert.equal(calls.at(-1)[2], path)
  assert.deepEqual(tmpFiles(path), [])
})

test('A21-b1: a failed flush leaves the vault and the service state unchanged, and a failed revocation is reported as not done', async t => {
  const { vault, path, protector } = setup(t)
  const v1 = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', v1)
  const notified = []
  vault.onChange(refs => notified.push(...refs))
  const before = readFileSync(path)
  let fail = true
  spyFs(t, { failFsync: () => fail })
  await assert.rejects(vault.set('SOULWORLD_TEST_KEY', fakeSecret()), e => e.code === 'write-failed' && !e.message.includes(v1))
  assert.deepEqual(readFileSync(path), before, 'old file untouched')
  assert.deepEqual(tmpFiles(path), [], 'temp file removed')
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), v1, 'service still answers the committed value')
  await assert.rejects(vault.unset('SOULWORLD_TEST_KEY'), e => e.code === 'write-failed')
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), v1, 'the revocation did not happen and is not reported as done')
  assert.equal(await new CredentialVault({ path, protector }).resolve('SOULWORLD_TEST_KEY'), v1)
  assert.deepEqual(notified, [], 'no change notification for a failed write')
  fail = false
  assert.equal(await vault.unset('SOULWORLD_TEST_KEY'), true)
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), undefined)
  assert.deepEqual(notified, ['SOULWORLD_TEST_KEY'])
})

test('A21-b1: after a completed revocation the writer and every other instance answer undefined (regression)', async t => {
  const { vault, path, protector } = setup(t)
  const other = new CredentialVault({ path, protector })
  await vault.set('SOULWORLD_TEST_KEY', fakeSecret())
  assert.ok(await other.resolve('SOULWORLD_TEST_KEY'))
  await vault.unset('SOULWORLD_TEST_KEY')
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), undefined)
  assert.equal(await other.resolve('SOULWORLD_TEST_KEY'), undefined)
})

// ---- A17 ----
import cp from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { dpapiProtector } from '../src/security/dpapi.js'

/** Fake DPAPI child (same model as dpapi-launch.test.js): reversible transform; blobs without the marker fail. `gate.hold` keeps one unprotect pending. */
function fakeDpapiChild(gate) {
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
  const answer = () => {
    const hold = input.startsWith('unprotect ') ? gate.hold : undefined
    if (hold === undefined) { respond(); return }
    gate.hold = undefined
    hold.released.then(respond)
    hold.reach()
  }
  child.stdin = new Writable({ write(c, _e, cb) { input += c; cb() }, final(cb) { cb(); setImmediate(answer) } })
  return child
}
/** A gate for one pending unprotect: `reached` settles once it is pending, `release()` lets it answer. */
function makeHold() {
  const hold = {}
  hold.reached = new Promise(resolve => { hold.reach = resolve })
  hold.released = new Promise(resolve => { hold.release = resolve })
  return hold
}
/** Fake DPAPI for one test: mocked spawn plus a synthetic SystemRoot holding an empty powershell.exe. Returns the gate. */
function fakeDpapi(t) {
  const gate = { hold: undefined, holdNext() { gate.hold = makeHold(); return gate.hold } }
  const original = cp.spawn
  const root = mkdtempSync(join(tmpdir(), 'sysroot-'))
  mkdirSync(join(root, 'System32', 'WindowsPowerShell', 'v1.0'), { recursive: true })
  writeFileSync(join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), '')
  const before = process.env.SystemRoot
  process.env.SystemRoot = root
  cp.spawn = () => fakeDpapiChild(gate)
  syncBuiltinESMExports()
  t.after(() => { cp.spawn = original; syncBuiltinESMExports(); process.env.SystemRoot = before })
  return gate
}

// Synthetic host seam (assumption, not DSH's class): Service with an init symbol, notify hooks, parseCredentialKey.
const HOST = mkdtempSync(join(tmpdir(), 'dsh-host-'))
const HOST_PKG = join(HOST, 'node_modules', '@deepseek-ai', 'dsh-credentials')
mkdirSync(HOST_PKG, { recursive: true })
writeFileSync(join(HOST_PKG, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-credentials', version: '0.0.0-synthetic', main: 'index.mjs' }))
writeFileSync(join(HOST_PKG, 'index.mjs'), [
  "export class Service { static init = Symbol('Service.init'); constructor(ctx) { this.ctx = ctx } }",
  'export class CredentialProvider extends Service {',
  "  notifyUpdated(ref) { this.ctx.events.push(['updated', ref]) }",
  "  notifyRecordUpdated(key) { this.ctx.events.push(['record', key]) }",
  '}',
  'export function parseCredentialKey(key) { return key }',
].join('\n'))
writeFileSync(join(HOST, 'entry.js'), '')
process.env.SOULWORLD_DSH_ENTRY = join(HOST, 'entry.js')
const { default: Provider } = await import('../src/security/dsh-credential-provider.js')
const host = await import(pathToFileURL(join(HOST_PKG, 'index.mjs')).href)
const REF = 'SOULWORLD_DEEPSEEK_API_KEY'

/** Start a provider over a vault path; returns the provider, its context records and a stop function. */
async function startProvider(t, vaultPath, pollMs = 2000) {
  const ctx = { events: [], warns: [], logger: { warn: (...a) => ctx.warns.push(a.map(String).join(' ')) } }
  const provider = new Provider(ctx, { vaultPath, pollMs })
  const it = provider[host.Service.init]()
  const stop = (await it.next()).value
  await it.next()
  t.after(() => stop())
  return { provider, ctx }
}
const turns = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)) }

test('A17: a damaged vault is reported by the provider as an error state, never as "not configured"', async t => {
  fakeDpapi(t)
  const { path } = setup(t)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'damaged synthetic vault bytes')
  const { provider, ctx } = await startProvider(t, path)
  await assert.rejects(provider.describe(REF), e => e.code === 'unreadable')
  await assert.rejects(provider.resolve(REF), e => e.code === 'unreadable')
  assert.equal(provider.status().state, 'error')
  assert.equal(provider.status().code, 'unreadable')
  assert.ok(ctx.warns.some(w => /unreadable/.test(w)), 'the failure class is logged')
})

test('the provider works through the tracing proxy a DSH host puts around every service', async t => {
  fakeDpapi(t)
  const { path } = setup(t)
  const { provider } = await startProvider(t, path)
  // As in cordis: a method runs with a proxy as `this`, not with the instance itself.
  const traced = new Proxy(provider, {})
  assert.deepEqual(await traced.describe(REF), { configured: false, writable: true })
  assert.equal(await traced.resolve(REF), undefined)
  const value = fakeSecret()
  await traced.set(REF, value)
  assert.deepEqual(await traced.resolve(REF), { value, source: 'vault' })
  await traced.unset(REF)
  assert.equal(await traced.resolve(REF), undefined)
})

test('A17: a missing vault still answers "not configured" (regression), and its status is "missing"', async t => {
  fakeDpapi(t)
  const { path } = setup(t)
  const { provider, ctx } = await startProvider(t, path)
  assert.deepEqual(await provider.describe(REF), { configured: false, writable: true })
  assert.equal(await provider.resolve(REF), undefined)
  assert.equal(provider.status().state, 'missing')
  assert.deepEqual(ctx.warns, [], 'a missing vault at start is not an error')
})

test('A17: persistent decryption errors back off by time and count; a changed file is retried at once', async t => {
  const { path, protector } = setup(t)
  let n = 0
  let now = 0
  const counting = { kind: 'count', protect: protector.protect, unprotect: async b => { n++; return protector.unprotect(b) } }
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'damaged synthetic vault bytes')
  const vault = new CredentialVault({ path, protector: counting, clock: () => new Date(now) })
  const attemptsAt = []
  for (now = 0; now <= 10000; now += 100) {
    const before = n
    await assert.rejects(vault.resolve(REF), e => e.code === 'unreadable')
    if (n > before) attemptsAt.push(now)
  }
  assert.deepEqual(attemptsAt, [0, 1000, 3000, 7000], 'attempts only at the backoff boundaries (1 s, doubling)')
  assert.equal(vault.status().state, 'error')
  assert.equal(vault.status().code, 'unreadable')
  assert.equal(vault.status().failures, 4)
  assert.equal(vault.status().lastAttemptAt, new Date(7000).toISOString())
  assert.equal(vault.status().nextAttemptAt, new Date(15000).toISOString(), 'next delay 8 s after the fourth failure')
  const value = fakeSecret()
  await new CredentialVault({ path: `${path}.new`, protector }).set(REF, value)
  fs.renameSync(`${path}.new`, path)
  assert.equal(await vault.resolve(REF), value, 'a changed file is read at the next call, without waiting for the backoff')
  assert.equal(vault.status().state, 'ok')
})

test('A17: the change stamp is exact (64-bit file id), so a rotation is never hidden by number rounding', async t => {
  const { path, protector } = setup(t)
  const writer = new CredentialVault({ path, protector })
  const reader = new CredentialVault({ path, protector })
  const v1 = fakeSecret()
  await writer.set(REF, v1)
  let version = 1n
  const original = fs.statSync
  fs.statSync = (p, opts) => {
    if (p !== path) return original(p, opts)
    const ino = 2n ** 53n + (version - 1n) // 2^53 and 2^53+1 are equal as Numbers
    return opts?.bigint ? { mtimeNs: 1700000000000000000n, size: 512n, ino, mtimeMs: 1700000000000 } : { mtimeMs: 1700000000000, size: 512, ino: Number(ino) }
  }
  syncBuiltinESMExports()
  t.after(() => { fs.statSync = original; syncBuiltinESMExports() })
  assert.equal(await reader.resolve(REF), v1)
  const v2 = fakeSecret()
  await writer.set(REF, v2)
  version = 2n
  assert.equal(await reader.resolve(REF), v2, 'the rotated value, not the cached one')
})

test('A17: after a revocation the caller gets undefined at once, the host is notified by the next poll, and a damaged file never yields the old value', async t => {
  fakeDpapi(t)
  const { path } = setup(t)
  const other = new CredentialVault({ path, protector: dpapiProtector('credential-vault') })
  const value = fakeSecret()
  await other.set(REF, value)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { provider, ctx } = await startProvider(t, path, 2000)
  assert.deepEqual(await provider.resolve(REF), { value, source: 'vault' })
  await other.unset(REF)
  t.mock.timers.tick(2000)
  await turns()
  assert.deepEqual(ctx.events, [['updated', REF]], 'notified by the poll')
  assert.equal(await provider.resolve(REF), undefined, 'revoked value not returned')
  writeFileSync(path, 'damaged synthetic vault bytes')
  await assert.rejects(provider.resolve(REF), e => e.code === 'unreadable', 'an error, not the old value and not "not configured"')
  assert.ok(ctx.warns.every(w => !w.includes(value)), 'no secret in warnings')
})

// ---- a call made after another instance's commit never gets what was read before it ----
const OTHER = 'SOULWORLD_OTHER_REF'
/**
 * Reader A (a running provider) is inside unprotect with the old bytes when instance B commits `change`. Then a new
 * provider call is made, before any poll (timers are mocked and never advanced) and before A's unprotect answers.
 */
async function overlap(t, change) {
  const gate = fakeDpapi(t)
  const { path } = setup(t)
  const b = new CredentialVault({ path, protector: dpapiProtector('credential-vault') })
  const old = fakeSecret()
  await b.set(REF, old)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { provider, ctx } = await startProvider(t, path)
  assert.deepEqual(await provider.resolve(REF), { value: old, source: 'vault' }, 'the provider has loaded the old value')
  await b.set(OTHER, fakeSecret()) // the file changed, so A's next call reloads it
  const hold = gate.holdNext()
  const settle = p => p.then(value => ({ value }), error => ({ error }))
  const outstanding = settle(provider.resolve(REF))
  await hold.reached
  await change({ b, path })
  const next = settle(provider.resolve(REF))
  await turns()
  hold.release()
  return { provider, ctx, old, next: await next, outstanding: await outstanding }
}

test('a resolve made after another instance removed the key gets undefined although an older read is still being decrypted', async t => {
  const r = await overlap(t, ({ b }) => b.unset(REF))
  assert.deepEqual(r.next, { value: undefined }, 'not the revoked value')
  assert.deepEqual(r.outstanding, { value: undefined }, 'the call that was outstanding at the commit re-checks as well')
})

test('after a rotation during an older read, a new resolve gets the new value, never the old one', async t => {
  const v2 = fakeSecret()
  const r = await overlap(t, ({ b }) => b.set(REF, v2))
  assert.deepEqual(r.next, { value: { value: v2, source: 'vault' } })
})

test('after a replacement by a damaged file during an older read, a new resolve rejects as unreadable, never the old value', async t => {
  const r = await overlap(t, async ({ path }) => writeFileSync(path, 'damaged synthetic vault bytes'))
  assert.equal(r.next.error?.code, 'unreadable')
  assert.equal(r.provider.status().state, 'error')
})

test('the change is notified once, by the call that saw it; the next poll adds nothing', async t => {
  const r = await overlap(t, ({ b }) => b.unset(REF))
  assert.equal(r.ctx.events.filter(([kind, ref]) => kind === 'updated' && ref === REF).length, 1, JSON.stringify(r.ctx.events))
  const seen = r.ctx.events.length
  t.mock.timers.tick(2000)
  await turns()
  assert.equal(r.ctx.events.length, seen, 'no further event from the poll')
})

/** A vault whose reader counts unprotect calls and runs `during(n)` inside the nth one; writers use their own instance. */
function countedReader(t, during) {
  const { path, protector } = setup(t)
  const count = { n: 0 }
  const reader = new CredentialVault({ path, protector: { kind: 'count', protect: protector.protect, unprotect: async b => { await during(++count.n); return protector.unprotect(b) } } })
  return { path, reader, writer: new CredentialVault({ path, protector }), count }
}

test('concurrent calls still share their reads: one for the superseded file, one for the current file', async t => {
  const hold = makeHold()
  const { reader, writer, count } = countedReader(t, async n => { if (n === 1) { hold.reach(); await hold.released } })
  await writer.set(REF, fakeSecret())
  const first = reader.resolve(REF)
  await hold.reached
  const v2 = fakeSecret()
  await writer.set(REF, v2)
  const calls = Array.from({ length: 5 }, () => reader.resolve(REF))
  hold.release()
  assert.deepEqual(await Promise.all(calls), Array(5).fill(v2))
  assert.equal(await first, v2)
  assert.equal(count.n, 2, 'two decryptions for six calls')
})

test('a failure of bytes that were replaced meanwhile is neither reported nor kept as the error state', async t => {
  const hold = makeHold()
  const { path, reader, writer } = countedReader(t, async n => { if (n === 1) { hold.reach(); await hold.released } })
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'damaged synthetic vault bytes')
  const first = reader.resolve(REF).catch(e => e)
  await hold.reached
  rmSync(path)
  const v = fakeSecret()
  await writer.set(REF, v)
  const next = reader.resolve(REF)
  hold.release()
  assert.equal(await next, v)
  assert.equal(await first, v)
  assert.equal(reader.status().state, 'ok')
})

test('a file that changes during every read makes the call reject as superseded after a bounded number of reads', async t => {
  const { path, reader, writer, count } = countedReader(t, async () => { appendFileSync(path, 'x') })
  await writer.set(REF, fakeSecret())
  await assert.rejects(reader.resolve(REF), e => e.code === 'superseded')
  assert.equal(count.n, 5, 'bounded')
})
