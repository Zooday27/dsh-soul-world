import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CredentialVault, VaultError, MASK } from '../src/security/vault.js'
import { dpapiAvailable, dpapiProtector } from '../src/security/dpapi.js'

// Test values only: generated per run, never a real credential.
const fakeSecret = () => `test-${randomBytes(18).toString('hex')}`

function aesProtector(k = randomBytes(32)) {
  return {
    kind: 'test-aes', key: k,
    protect: async data => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', k, iv); const b = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]) },
    unprotect: async blob => { const d = createDecipheriv('aes-256-gcm', k, blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); return Buffer.concat([d.update(blob.subarray(28)), d.final()]) },
  }
}

function setup(t, protector = aesProtector()) {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-vault-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'secrets', 'credentials.vault')
  return { dir, path, protector, vault: new CredentialVault({ path, protector }) }
}

test('read, update (rotation) and removal of a reference', async t => {
  const { vault } = setup(t)
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), undefined)
  const v1 = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', v1)
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), v1)
  const v2 = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', v2)
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), v2)
  assert.equal(await vault.unset('SOULWORLD_TEST_KEY'), true)
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), undefined)
  assert.equal(await vault.unset('SOULWORLD_TEST_KEY'), false)
})

test('the file on disk never contains the value, and rotation leaves no trace of the old value', async t => {
  const { vault, path, protector } = setup(t)
  const old = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', old)
  assert.ok(!readFileSync(path).includes(Buffer.from(old)), 'ciphertext only')
  const next = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', next)
  const plain = (await protector.unprotect(readFileSync(path))).toString('utf8')
  assert.ok(!plain.includes(old), 'old value not retained after rotation')
  assert.ok(plain.includes(next))
})

test('describe and list never reveal the value', async t => {
  const { vault } = setup(t)
  const v = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', v)
  const d = await vault.describe('SOULWORLD_TEST_KEY')
  assert.equal(d.configured, true)
  assert.equal(d.masked, MASK)
  const text = JSON.stringify([d, await vault.listRefs()])
  assert.ok(!text.includes(v))
  for (let i = 4; i <= v.length; i++) assert.ok(!text.includes(v.slice(-i)) && !text.includes(v.slice(0, i)), 'no prefix/suffix')
})

test('invalidation: a running instance sees updates and removals written by another process', async t => {
  const { path, protector } = setup(t)
  const writer = new CredentialVault({ path, protector })
  const reader = new CredentialVault({ path, protector })
  /** @type {string[]} */
  const notified = []
  reader.onChange(refs => notified.push(...refs))
  const v1 = fakeSecret()
  await writer.set('SOULWORLD_TEST_KEY', v1)
  assert.equal(await reader.resolve('SOULWORLD_TEST_KEY'), v1)
  const v2 = fakeSecret()
  await writer.set('SOULWORLD_TEST_KEY', v2)
  assert.equal(await reader.resolve('SOULWORLD_TEST_KEY'), v2, 'cached value invalidated on file change')
  await writer.unset('SOULWORLD_TEST_KEY')
  assert.equal(await reader.resolve('SOULWORLD_TEST_KEY'), undefined)
  assert.deepEqual(notified, ['SOULWORLD_TEST_KEY', 'SOULWORLD_TEST_KEY'])
})

test('concurrent writers through separate instances lose no update (cross-process lock)', async t => {
  const { path, protector } = setup(t)
  const a = new CredentialVault({ path, protector })
  const b = new CredentialVault({ path, protector })
  await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).set(`REF_${i}`, fakeSecret())))
  assert.equal((await new CredentialVault({ path, protector }).listRefs()).length, 10)
  assert.equal(existsSync(`${path}.lock`), false)
})

test('records: serialized modify, list, delete (grant and api-key kinds)', async t => {
  const { vault } = setup(t)
  await vault.modifyRecord('authorization/browser-session', async cur => { assert.equal(cur, undefined); return { kind: 'grant', payload: { token: fakeSecret() } } })
  await vault.modifyRecord('llm-pi-ai/route-a', async () => ({ kind: 'api-key', key: fakeSecret() }))
  assert.deepEqual((await vault.listRecords()).map(r => r.kind).sort(), ['api-key', 'grant'])
  const kept = await vault.modifyRecord('authorization/browser-session', async () => undefined)
  assert.equal(kept.kind, 'grant')
  await assert.rejects(vault.modifyRecord('authorization/browser-session', async () => ({ kind: 'other' })), e => e.code === 'bad-record')
  await vault.deleteRecord('authorization/browser-session')
  assert.equal(await vault.readRecord('authorization/browser-session'), undefined)
})

test('invalid input is refused without echoing values', async t => {
  const { vault } = setup(t)
  await assert.rejects(vault.set('bad ref', 'x'), e => e instanceof VaultError && e.code === 'bad-ref')
  await assert.rejects(vault.set('SOULWORLD_TEST_KEY', ''), e => e.code === 'empty-value')
  const v = `${fakeSecret()}\n`
  await assert.rejects(vault.set('SOULWORLD_TEST_KEY', v), e => e.code === 'bad-value' && !e.message.includes(v.trim()))
  await assert.rejects(vault.readRecord('NotAKey'), e => e.code === 'bad-key')
})

test('a vault encrypted for another key/user cannot be read (invalidates a copied file)', async t => {
  const { path, vault } = setup(t)
  await vault.set('SOULWORLD_TEST_KEY', fakeSecret())
  const stranger = new CredentialVault({ path, protector: aesProtector() })
  await assert.rejects(stranger.resolve('SOULWORLD_TEST_KEY'), e => e.code === 'unreadable')
  writeFileSync(path, 'garbage')
  await assert.rejects(new CredentialVault({ path, protector: aesProtector() }).resolve('X'), e => e.code === 'unreadable')
})

test('DPAPI (Windows CurrentUser) round trip with a test value, including rotation', { skip: !dpapiAvailable() && 'Windows only' }, async t => {
  const { vault, path } = setup(t, dpapiProtector('credential-vault-test'))
  const v1 = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', v1)
  assert.ok(!readFileSync(path).includes(Buffer.from(v1)))
  assert.equal(await new CredentialVault({ path, protector: dpapiProtector('credential-vault-test') }).resolve('SOULWORLD_TEST_KEY'), v1)
  await assert.rejects(new CredentialVault({ path, protector: dpapiProtector('other-purpose') }).resolve('SOULWORLD_TEST_KEY'), e => e.code === 'unreadable', 'entropy separates purposes')
  const v2 = fakeSecret()
  await vault.set('SOULWORLD_TEST_KEY', v2)
  assert.equal(await vault.resolve('SOULWORLD_TEST_KEY'), v2)
})

test('management CLI: set from stdin, check, list, unset — output never contains the value', { skip: !dpapiAvailable() && 'Windows only' }, async t => {
  const { dir } = setup(t)
  const vaultPath = join(dir, 'cli', 'credentials.vault')
  const script = fileURLToPath(new URL('../scripts/credential-vault.mjs', import.meta.url))
  const run = (args, input) => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [script, ...args, '--vault', vaultPath], { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    c.stdout.on('data', d => { out += d })
    c.stderr.on('data', d => { out += d })
    c.on('error', reject)
    c.on('close', code => resolve({ code, out }))
    c.stdin.end(input ?? '')
  })
  const v = fakeSecret()
  const set = await run(['set', 'SOULWORLD_TEST_KEY'], `${v}\n`)
  assert.equal(set.code, 0, set.out)
  assert.match(set.out, /Stored SOULWORLD_TEST_KEY/)
  const v2 = fakeSecret()
  assert.match((await run(['set', 'SOULWORLD_TEST_KEY'], v2)).out, /Rotated/)
  assert.match((await run(['check', 'SOULWORLD_TEST_KEY'])).out, /configured/)
  const list = await run(['list'])
  assert.match(list.out, /SOULWORLD_TEST_KEY/)
  assert.equal((await new CredentialVault({ path: vaultPath, protector: dpapiProtector('credential-vault') }).resolve('SOULWORLD_TEST_KEY')), v2)
  assert.match((await run(['unset', 'SOULWORLD_TEST_KEY'])).out, /Removed/)
  assert.match((await run(['check', 'SOULWORLD_TEST_KEY'])).out, /not configured/)
  for (const o of [set.out, list.out]) { assert.ok(!o.includes(v) && !o.includes(v2)) }
})
