import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync, closeSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate, openDatabase, schemaVersion } from '../src/storage/database.js'
import { BackupService, BackupError } from '../src/storage/backup.js'
import { PersonaStore } from '../src/persona/store.js'
import { LAYERS } from '../src/persona/catalog.js'
import { dpapiAvailable, dpapiProtector } from '../src/security/dpapi.js'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../src/storage/migrations.js'

/** In-memory test protector (AES-GCM under a per-test random key); never used outside tests. */
function testProtector() {
  const k = randomBytes(32)
  return {
    kind: 'test-aes',
    protect: async data => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', k, iv); const b = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]) },
    unprotect: async blob => { const d = createDecipheriv('aes-256-gcm', k, blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); return Buffer.concat([d.update(blob.subarray(28)), d.final()]) },
  }
}

function setup(t, protector = testProtector()) {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-backup-'))
  const db = openDatabase(join(dir, 'data', 'soulworld.db'))
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const store = new PersonaStore(db)
  store.initialize()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', { reason: 'r', source: 's' })
  const backups = new BackupService({ db, dataDir: join(dir, 'data'), protector })
  return { dir, db, store, backups }
}

test('backup -> verify -> restore round trip reproduces the data (SEC-004, SEC-005)', async t => {
  const { dir, backups } = setup(t)
  const b = await backups.create()
  assert.deepEqual(await backups.verify(b.id), { ok: true, failures: [] })
  const raw = readFileSync(b.location)
  assert.ok(!raw.includes(Buffer.from('Test Name')), 'backup file holds no plaintext')
  assert.ok(!raw.includes(Buffer.from('SQLite format 3')))
  const target = join(dir, 'restored.db')
  await backups.restoreTo(b.id, target)
  const restored = openDatabase(target)
  assert.equal(new PersonaStore(restored).read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name')
  restored.close()
  await assert.rejects(backups.restoreTo(b.id, target), e => e instanceof BackupError && e.code === 'target-exists')
  assert.deepEqual(readdirSync(join(dir, 'data', 'backup-tmp')), [], 'no plaintext temp files remain')
})

test('integrity verification detects tampering, truncation and a missing file', async t => {
  const { backups } = setup(t)
  const a = await backups.create()
  const fd = openSync(a.location, 'r+')
  writeSync(fd, Buffer.from([0xff]), 0, 1, 200)
  closeSync(fd)
  const va = await backups.verify(a.id)
  assert.equal(va.ok, false)
  assert.ok(va.failures.includes('cipher-hash-mismatch'))
  assert.ok(va.failures.includes('auth-failed'))
  const b = await backups.create()
  writeFileSync(b.location, readFileSync(b.location).subarray(0, 40))
  assert.equal((await backups.verify(b.id)).ok, false)
  const c = await backups.create()
  rmSync(c.location)
  assert.deepEqual(await backups.verify(c.id), { ok: false, failures: ['file-missing'] })
  await assert.rejects(backups.restoreTo(a.id, a.location + '.out'), e => e.code === 'verify-failed')
})

test('a backup file is bound to its own key: swapping files between backups fails authentication', async t => {
  const { backups } = setup(t)
  const a = await backups.create()
  const b = await backups.create()
  writeFileSync(a.location, readFileSync(b.location))
  const v = await backups.verify(a.id)
  assert.ok(v.failures.includes('auth-failed'))
})

test('destroying a key makes that backup unreadable, others unaffected (SEC-027)', async t => {
  const { backups } = setup(t)
  const a = await backups.create()
  const b = await backups.create()
  backups.destroyKey(a.id)
  assert.deepEqual(await backups.verify(a.id), { ok: false, failures: ['key-destroyed'] })
  assert.equal((await backups.verify(b.id)).ok, true)
})

test('deletion purge: managed backups deleted, offline copies crypto-shredded and listed; status stays partial (D-38, SEC-026)', async t => {
  const { dir, backups } = setup(t)
  const a = await backups.create()
  const offlineDir = join(dir, 'usb')
  mkdirSync(offlineDir)
  const copy = await backups.exportCopy(a.id, join(offlineDir, 'copy.swbk'))
  assert.equal((await backups.verify(copy.id)).ok, true)
  assert.ok(backups.checkConsistency().ok)
  const report = backups.purgeForDeletion()
  assert.equal(report.status, 'partial')
  assert.deepEqual(report.deleted, [a.id])
  assert.deepEqual(report.pendingUserDeletion, [{ id: copy.id, location: copy.location }])
  assert.equal(existsSync(a.location), false)
  assert.equal(existsSync(copy.location), true, 'the system does not reach into user storage')
  assert.deepEqual(await backups.verify(copy.id), { ok: false, failures: ['key-destroyed'] }, 'offline copy unreadable')
  assert.ok(backups.checkConsistency().ok, JSON.stringify(backups.checkConsistency().issues))
  assert.throws(() => backups.confirmUserDeleted(copy.id), e => e.code === 'still-present')
  rmSync(copy.location)
  backups.confirmUserDeleted(copy.id)
  assert.deepEqual(backups.pendingUserDeletion(), [])
  assert.equal(backups.purgeForDeletion().status, 'complete')
})

test('consistency check reports catalogue, file and key disagreements', async t => {
  const { dir, db, backups } = setup(t)
  const a = await backups.create()
  const b = await backups.create()
  rmSync(join(dir, 'data', 'backup-keys', `${a.id}.key`))
  db.prepare("UPDATE backups SET status = 'deleted', key_state = 'destroyed' WHERE id = ?").run(b.id)
  writeFileSync(join(dir, 'data', 'backups', 'stray.swbk'), 'x')
  const problems = backups.checkConsistency().issues.map(i => i.problem).sort()
  assert.deepEqual(problems, ['active-key-missing', 'deleted-file-still-present', 'destroyed-key-still-present', 'uncatalogued-backup-file'])
})

test('leftover plaintext temp files from an abnormal exit are removed on start', t => {
  const { dir, db } = setup(t)
  const tmpFile = join(dir, 'data', 'backup-tmp', 'left.db')
  writeFileSync(tmpFile, 'plaintext leftover')
  new BackupService({ db, dataDir: join(dir, 'data'), protector: testProtector() })
  assert.equal(existsSync(tmpFile), false)
})

test('DPAPI protector wraps backup keys on Windows (CurrentUser scope)', { skip: !dpapiAvailable() && 'DPAPI is Windows-only' }, async t => {
  const { backups } = setup(t, dpapiProtector('backup-key-test'))
  const b = await backups.create()
  assert.equal((await backups.verify(b.id)).ok, true)
})

// ---- A12-c, A13, A14-a, A21-b2, A21-c. Synthetic stores and the test protector only.

const sha = b => createHash('sha256').update(b).digest('hex')
/** Every entry under `dir`, relative with '/', sorted: the whole directory, not only backup-tmp. */
const tree = dir => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(p => String(p).replaceAll('\\', '/')).sort() : null)
const once = fn => { let used = false; return () => { if (!used) { used = true; return fn() } } }
const V6 = [...MIGRATIONS, db => db.exec('CREATE TABLE fixture_v6 (x INTEGER) STRICT')]
const PUBLISH = ['open:wx', 'write', 'fsync', 'close', 'rename']

/** The test protector with hooks run inside protect and unprotect before they complete (controllable await points). */
function hookedProtector(hooks) {
  const base = testProtector()
  return {
    kind: 'test-aes-hooked',
    protect: async data => { const r = await base.protect(data); await hooks.protect?.(); return r },
    unprotect: async blob => { const r = await base.unprotect(blob); await hooks.unprotect?.(); return r },
  }
}

/** A store built with `migrations` (legacy v3, fixture v6) and its backup service. */
function setupWith(t, migrations, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-backup-'))
  const data = join(dir, 'data')
  const db = openDatabase(join(data, 'soulworld.db'), { migrations })
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const protector = testProtector()
  return { dir, data, db, protector, backups: new BackupService({ db, dataDir: data, protector, ...options }) }
}

/** The size of a VACUUM INTO copy of `db` now (page_count x page_size), measured in memory. */
function snapshotBytes(db) {
  const uri = `file:/w12-size-${randomBytes(6).toString('hex')}?vfs=memdb`
  const holder = new DatabaseSync(uri)
  try {
    db.exec(`VACUUM INTO '${uri}'`)
    return holder.prepare('PRAGMA page_count').get().page_count * holder.prepare('PRAGMA page_size').get().page_size
  } finally { holder.close() }
}

/** A backup file and key in the service's layout without a catalogue row (the .swbk envelope, AAD = id). */
async function sealFixture(dataDir, protector, id, plain) {
  const key = randomBytes(32)
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from(id, 'utf8'))
  const body = Buffer.concat([c.update(plain), c.final()])
  writeFileSync(join(dataDir, 'backups', `${id}.swbk`), Buffer.concat([Buffer.from('SWBK\u0001', 'latin1'), iv, c.getAuthTag(), body]))
  writeFileSync(join(dataDir, 'backup-keys', `${id}.key`), await protector.protect(key))
}

/** A sealed fixture with a catalogue row whose hashes match it (managed, active, present): verify reaches its checks. */
async function catalogueFixture(db, dataDir, protector, id, plain, schemaVersion = MIGRATIONS.length) {
  await sealFixture(dataDir, protector, id, plain)
  const location = join(dataDir, 'backups', `${id}.swbk`)
  db.prepare(`INSERT INTO backups (id, created_at, location, managed, schema_version, plain_sha256, cipher_sha256, key_state, status)
    VALUES (?, 't', ?, 1, ?, ?, ?, 'active', 'present')`).run(id, location, schemaVersion, sha(plain), sha(readFileSync(location)))
}

/**
 * Run `fn` with the file writes it makes recorded through the ESM bindings (syncBuiltinESMExports): [operation, path] for
 * opens for writing, writes, flushes and closes on those descriptors, renames and links (destination) and writeFileSync.
 * `fail(operation, path)` may throw to simulate a failure at that call. With `{ rm: true }` (AB-06) removals
 * (rmSync) are recorded as 'rm' and may fail too.
 */
async function recordWrites(fn, fail = () => {}, { rm = false } = {}) {
  const names = ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'linkSync', 'writeFileSync', ...(rm ? ['rmSync'] : [])]
  const saved = Object.fromEntries(names.map(n => [n, fs[n]]))
  const open = new Map()
  const calls = []
  const at = (op, p) => { calls.push([op, String(p)]); fail(op, String(p)) }
  const forWriting = flags => (typeof flags === 'string' ? /[wa+]/.test(flags) : typeof flags === 'number' && (flags & 3) !== 0)
  fs.openSync = (p, flags, ...a) => {
    if (forWriting(flags)) at(`open:${flags}`, p)
    const fd = saved.openSync(p, flags, ...a)
    if (forWriting(flags)) open.set(fd, String(p))
    return fd
  }
  fs.writeSync = (fd, ...a) => { if (open.has(fd)) at('write', open.get(fd)); return saved.writeSync(fd, ...a) }
  fs.fsyncSync = fd => { if (open.has(fd)) at('fsync', open.get(fd)); return saved.fsyncSync(fd) }
  fs.closeSync = fd => { const p = open.get(fd); open.delete(fd); if (p !== undefined) calls.push(['close', p]); return saved.closeSync(fd) }
  fs.renameSync = (a, b) => { at('rename', b); return saved.renameSync(a, b) }
  fs.linkSync = (a, b) => { at('link', b); return saved.linkSync(a, b) }
  fs.writeFileSync = (p, ...a) => { at('writeFile', p); return saved.writeFileSync(p, ...a) }
  if (rm) fs.rmSync = (p, ...a) => { at('rm', p); return saved.rmSync(p, ...a) }
  syncBuiltinESMExports()
  try {
    return { result: await fn(), calls }
  } catch (error) {
    return { error, calls }
  } finally {
    Object.assign(fs, saved)
    syncBuiltinESMExports()
  }
}
const opsOn = (calls, part) => calls.filter(([, p]) => p.includes(part)).map(([op]) => op)

/** AB-02: the paths node:fs is asked to look at or read (exists, stat, open, read, readdir) while `fn` runs. */
async function recordLookups(fn) {
  const names = ['existsSync', 'statSync', 'lstatSync', 'openSync', 'readFileSync', 'readdirSync', 'accessSync']
  const saved = Object.fromEntries(names.map(n => [n, fs[n]]))
  const calls = []
  for (const n of names) fs[n] = (p, ...a) => { calls.push([n, String(p)]); return saved[n](p, ...a) }
  syncBuiltinESMExports()
  try { return { result: await fn(), calls } } catch (error) { return { error, calls } } finally { Object.assign(fs, saved); syncBuiltinESMExports() }
}
/** A protector that counts its calls (AB-02: diagnose must not call it). */
function countingProtector() {
  const base = testProtector()
  const counts = { protect: 0, unprotect: 0 }
  return { counts, kind: 'test-aes-counting', protect: async d => { counts.protect += 1; return base.protect(d) }, unprotect: async b => { counts.unprotect += 1; return base.unprotect(b) } }
}

test('A21-b2, A21-c: create writes only the key and backup files, each via an exclusive flushed sibling renamed into place; create and verify write no plaintext file', async t => {
  const { dir, backups } = setup(t)
  const data = join(dir, 'data')
  const made = await recordWrites(() => backups.create())
  assert.equal(made.error, undefined)
  const { id } = made.result
  assert.deepEqual([opsOn(made.calls, `${id}.key`), opsOn(made.calls, `${id}.swbk`)], [PUBLISH, PUBLISH])
  assert.equal(made.calls.length, 2 * PUBLISH.length, 'nothing else is written')
  assert.deepEqual([tree(join(data, 'backups')), tree(join(data, 'backup-keys')), tree(join(data, 'backup-tmp'))], [[`${id}.swbk`], [`${id}.key`], []])
  const checked = await recordWrites(() => backups.verify(id))
  assert.deepEqual([checked.result, checked.calls], [{ ok: true, failures: [] }, []])
})

test('A21-b2, A21-c: an interrupted create or verify leaves no row, no sibling, no orphan key and no plaintext file', async t => {
  const hooks = {}
  const { dir, backups } = setup(t, hookedProtector(hooks))
  const data = join(dir, 'data')
  for (const part of ['.swbk', '.key']) {
    const before = tree(data)
    const r = await recordWrites(() => backups.create(), (op, p) => { if (op === 'rename' && p.endsWith(part)) throw Object.assign(new Error('simulated rename failure'), { code: 'EIO' }) })
    assert.equal(r.error?.code, 'EIO', part)
    assert.deepEqual([tree(data), backups.list().length, backups.checkConsistency().ok], [before, 0, true], part)
  }
  const a = await backups.create()
  const before = tree(data)
  hooks.unprotect = once(() => { throw Object.assign(new Error('simulated protector failure'), { code: 'EPROTECTOR' }) })
  assert.deepEqual(await backups.verify(a.id), { ok: false, failures: ['EPROTECTOR'] })
  assert.deepEqual(tree(data), before)
})

test('A14-a: the snapshot size is checked before it is copied out; over budget/4 or the runtime limit is refused and discarded; near the limit warns', async t => {
  const protector = testProtector()
  const { dir, db } = setup(t, protector)
  const data = join(dir, 'data')
  const service = limits => new BackupService({ db, dataDir: data, protector, limits })
  const S = snapshotBytes(db)
  const before = tree(data)
  await assert.rejects(service({ budgetBytes: 4 * S - 1 }).create(), e => e instanceof BackupError && e.code === 'snapshot-over-budget' && e.bytes === S)
  await assert.rejects(service({ runtimeMaxBytes: S - 1 }).create(), e => e instanceof BackupError && e.code === 'snapshot-over-runtime-limit' && e.bytes === S)
  assert.deepEqual([tree(data), service().list().length], [before, 0], 'nothing written for a refused snapshot')
  assert.equal((await service({ budgetBytes: 4 * S }).create()).warning, 'snapshot-near-limit')
  assert.equal((await service().create()).warning, undefined)
  const S2 = snapshotBytes(db)
  assert.equal((await service({ budgetBytes: 4 * (Math.ceil(S2 / 0.8) + 1) }).create()).warning, undefined, 'below 80% of the limit')
})

test('A12-c: verify reports key-missing apart from key-destroyed, and hash mismatches against the row', async t => {
  const { dir, db, backups } = setup(t)
  const a = await backups.create()
  rmSync(join(dir, 'data', 'backup-keys', `${a.id}.key`))
  assert.deepEqual(await backups.verify(a.id), { ok: false, failures: ['key-missing'] })
  const b = await backups.create()
  backups.destroyKey(b.id)
  assert.deepEqual(await backups.verify(b.id), { ok: false, failures: ['key-destroyed'] })
  const c = await backups.create()
  db.prepare("UPDATE backups SET cipher_sha256 = 'x' WHERE id = ?").run(c.id)
  assert.deepEqual(await backups.verify(c.id), { ok: false, failures: ['cipher-hash-mismatch'] })
  const d = await backups.create()
  db.prepare("UPDATE backups SET plain_sha256 = 'x' WHERE id = ?").run(d.id)
  assert.deepEqual(await backups.verify(d.id), { ok: false, failures: ['plain-hash-mismatch'] })
  await assert.rejects(backups.exportCopy(b.id, join(dir, 'out.swbk')), e => e.code === 'key-destroyed')
  await assert.rejects(backups.exportCopy(a.id, join(dir, 'out.swbk')), e => e.code === 'key-missing')
})

test('A12-c: versions outside 1..supported are refused; a fixture v6 store verifies only with supportedVersion 6 (rebuild-good); legacy v3 still verifies and restores', async t => {
  const v6 = setupWith(t, V6)
  const six = await v6.backups.create()
  assert.deepEqual(await v6.backups.verify(six.id), { ok: false, failures: ['unsupported-version'] })
  const fixture = new BackupService({ db: v6.db, dataDir: v6.data, protector: v6.protector, supportedVersion: 6 })
  assert.deepEqual(await fixture.verify(six.id), { ok: true, failures: [] })
  await fixture.restoreTo(six.id, join(v6.dir, 'rebuild-good.db'))
  assert.equal(sha(readFileSync(join(v6.dir, 'rebuild-good.db'))), six.plainSha256)
  const v3 = setupWith(t, MIGRATIONS.slice(0, 3))
  const three = await v3.backups.create()
  assert.deepEqual(await v3.backups.verify(three.id), { ok: true, failures: [] })
  await v3.backups.restoreTo(three.id, join(v3.dir, 'legacy3.db'))
  assert.equal(sha(readFileSync(join(v3.dir, 'legacy3.db'))), three.plainSha256)
})

test('A12-c (AB-02, narrowed): diagnose classifies by the catalogue only: a managed row is catalogued, an export row out of scope, no row ambiguous-origin (also a once-valid original); no file, key or protector is touched and catalogue errors fail closed', async t => {
  const protector = countingProtector()
  const { dir, db, backups } = setup(t, protector)
  const data = join(dir, 'data')
  const file = id => join(data, 'backups', `${id}.swbk`)
  const result = async id => (await backups.diagnose(id)).result
  const a = await backups.create()
  mkdirSync(join(dir, 'usb'))
  const e = await backups.exportCopy(a.id, join(dir, 'usb', 'copy.swbk'))
  for (const id of ['', '../x', 'a/b', 'a.b', 'x y', 'a'.repeat(129), 7]) assert.deepEqual(await backups.diagnose(id), { id, result: 'invalid-id', restorable: false })
  // Known rows, on the original catalogue: the managed original and the export.
  assert.deepEqual([await backups.diagnose(a.id), await backups.diagnose(e.id)], [{ id: a.id, result: 'catalogued', restorable: false }, { id: e.id, result: 'out-of-scope', restorable: false }])
  // No row: a once-valid original, a detached export at the managed spelling, a renamed file, an unknown id.
  const b = await backups.create()
  db.prepare('DELETE FROM backups WHERE id = ?').run(b.id)
  fs.copyFileSync(e.location, file(e.id))
  db.prepare('DELETE FROM backups WHERE id = ?').run(e.id)
  fs.copyFileSync(file(a.id), file('renamed'))
  const before = { files: tree(data), rows: backups.list(), calls: { ...protector.counts } }
  const ids = [b.id, e.id, 'renamed', 'nobody']
  const looked = await recordLookups(async () => { const out = []; for (const id of ids) out.push(await result(id)); return out })
  assert.deepEqual(looked.result, ['ambiguous-origin', 'ambiguous-origin', 'ambiguous-origin', 'ambiguous-origin'])
  assert.deepEqual(looked.calls, [], 'no backup file, key or folder is looked up for a row-less id')
  const written = await recordWrites(async () => { for (const id of [...ids, a.id, '../x']) await backups.diagnose(id) })
  assert.deepEqual([written.error, written.calls, tree(data), backups.list(), protector.counts], [undefined, [], before.files, before.rows, before.calls], 'no write, no protector call')
  await assert.rejects(backups.restoreTo(b.id, join(dir, 'r.db')), err => err.code === 'unknown-backup')
  // The managed-row path is unchanged: verify, with no fallback.
  assert.deepEqual(await backups.verify(a.id), { ok: true, failures: [] })
  // A catalogue that cannot be read fails closed.
  db.exec('ALTER TABLE backups RENAME TO backups_unavailable')
  try {
    await assert.rejects(backups.diagnose(a.id), err => err instanceof BackupError && err.code === 'catalogue-unavailable')
  } finally { db.exec('ALTER TABLE backups_unavailable RENAME TO backups') }
})

test('A12-c, X2a baseline (AB-02): a restored snapshot lacks its own backup row and its export row, so both are ambiguous-origin there; the original catalogue still knows the export', async t => {
  const protector = testProtector()
  const { dir, backups } = setup(t, protector)
  const data = join(dir, 'data')
  const b = await backups.create()
  mkdirSync(join(dir, 'usb'))
  const e = await backups.exportCopy(b.id, join(dir, 'usb', 'copy.swbk'))
  await backups.restoreTo(b.id, join(dir, 'restored.db'))
  const restored = openDatabase(join(dir, 'restored.db'))
  try {
    const catalogue = new BackupService({ db: restored, dataDir: data, protector })
    assert.deepEqual(catalogue.list(), [], 'the snapshot was taken before its own row was written')
    assert.deepEqual(await catalogue.diagnose(b.id), { id: b.id, result: 'ambiguous-origin', restorable: false })
    assert.deepEqual(await catalogue.diagnose(e.id), { id: e.id, result: 'ambiguous-origin', restorable: false }, 'a row-less export in the restored catalogue')
    await assert.rejects(catalogue.verify(b.id), err => err.code === 'unknown-backup')
    assert.deepEqual(await backups.diagnose(e.id), { id: e.id, result: 'out-of-scope', restorable: false }, 'the original catalogue')
  } finally { restored.close() }
})

test('A13, A12-c (AB-02): foreign key violations, an unreadable plaintext and an unsupported version are reported by verify on catalogued backups; diagnose does not inspect row-less files', async t => {
  const protector = testProtector()
  const { dir, db, backups } = setup(t, protector)
  db.exec('PRAGMA foreign_keys = OFF')
  db.prepare("INSERT INTO formation_steps (id, run_id, round, attempt, created_at, request_json, outcome) VALUES ('orphan', 'no-such-run', 1, 1, 't', '{}', 'error')").run()
  db.exec('PRAGMA foreign_keys = ON')
  const f = await backups.create()
  assert.deepEqual(await backups.verify(f.id), { ok: false, failures: ['foreign-key-violations'] }, 'X2a orphan: integrity_check alone passes')
  await assert.rejects(backups.restoreTo(f.id, join(dir, 'orphan.db')), e => e.code === 'verify-failed' && /foreign-key-violations/.test(e.message))
  assert.equal(existsSync(join(dir, 'orphan.db')), false)
  const unreadable = Buffer.concat([Buffer.from('SQLite format 3\u0000', 'latin1'), Buffer.alloc(4080, 0x41)])
  await catalogueFixture(db, join(dir, 'data'), protector, 'crafted-unreadable', unreadable)
  assert.deepEqual(await backups.verify('crafted-unreadable'), { ok: false, failures: ['integrity-check-failed'] })
  db.prepare('DELETE FROM backups WHERE id = ?').run(f.id)
  assert.equal((await backups.diagnose(f.id)).result, 'ambiguous-origin')
  const v6 = setupWith(t, V6)
  const six = await v6.backups.create()
  assert.deepEqual(await v6.backups.verify(six.id), { ok: false, failures: ['unsupported-version'] })
  v6.db.prepare('DELETE FROM backups WHERE id = ?').run(six.id)
  assert.deepEqual(await v6.backups.diagnose(six.id), { id: six.id, result: 'ambiguous-origin', restorable: false })
})

test('A13, X2a rebuild-rollback: a migration that violates foreign keys is rejected (787) with schema and rows unchanged; the preserved v5 verifies and restores', async t => {
  const { dir, db, backups } = setup(t)
  db.prepare("INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version) VALUES ('r1', 't', 'completed', 'mock', 'm', 'p')").run()
  db.prepare("INSERT INTO formation_steps (id, run_id, round, attempt, created_at, request_json, outcome) VALUES ('s1', 'r1', 1, 1, 't', '{}', 'accepted')").run()
  const state = () => [schemaVersion(db), db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all(), db.prepare('SELECT * FROM formation_runs').all()]
  const before = state()
  assert.throws(() => migrate(db, [...MIGRATIONS, d => d.exec('DROP TABLE formation_runs')]), e => e.errcode === 787)
  assert.deepEqual(state(), before)
  const b = await backups.create()
  assert.deepEqual(await backups.verify(b.id), { ok: true, failures: [] })
  await backups.restoreTo(b.id, join(dir, 'preserved.db'))
  assert.equal(sha(readFileSync(join(dir, 'preserved.db'))), b.plainSha256)
})

test('A13 P1-P3: restore publishes exactly the verified bytes without replacing anything; a source replaced or a key destroyed before publication is refused', async t => {
  const hooks = {}
  const { dir, backups } = setup(t, hookedProtector(hooks))
  const out = join(dir, 'out')
  mkdirSync(out)
  const a = await backups.create()
  const b = await backups.create()
  const made = await recordWrites(() => backups.restoreTo(a.id, join(out, 'a.db')))
  assert.equal(made.error, undefined)
  assert.equal(sha(readFileSync(join(out, 'a.db'))), a.plainSha256)
  const role = p => (p.endsWith('a.db') ? 'target' : p.includes('a.db.') ? 'sibling' : p)
  assert.deepEqual(made.calls.map(([op, p]) => [op, role(p)]), [['open:wx', 'sibling'], ['write', 'sibling'], ['fsync', 'sibling'], ['close', 'sibling'], ['link', 'target']])
  assert.deepEqual(tree(out), ['a.db'])
  const replacement = readFileSync(b.location)
  hooks.unprotect = once(() => writeFileSync(a.location, replacement))
  await assert.rejects(backups.restoreTo(a.id, join(out, 'replaced.db')), e => e instanceof BackupError && e.code === 'source-replaced')
  assert.deepEqual([tree(out), readFileSync(a.location).equals(replacement)], [['a.db'], true], 'no target, no sibling; the replacement untouched')
  hooks.unprotect = once(() => writeFileSync(join(out, 'peer.db'), 'peer bytes'))
  await assert.rejects(backups.restoreTo(b.id, join(out, 'peer.db')), e => e instanceof BackupError && e.code === 'target-exists')
  assert.deepEqual([tree(out), readFileSync(join(out, 'peer.db'), 'utf8')], [['a.db', 'peer.db'], 'peer bytes'])
  hooks.unprotect = once(() => backups.destroyKey(b.id))
  await assert.rejects(backups.restoreTo(b.id, join(out, 'b.db')), e => e instanceof BackupError && e.code === 'key-destroyed')
  const c = await backups.create()
  const failed = await recordWrites(() => backups.restoreTo(c.id, join(out, 'c.db')), op => { if (op === 'link') throw Object.assign(new Error('simulated link failure'), { code: 'EPERM' }) })
  assert.deepEqual([failed.error?.code, tree(out)], ['publish-failed', ['a.db', 'peer.db']])
})

test('A21-c: a purge while create, exportCopy or restoreTo waits on the protector cancels the job, which leaves nothing; the purge reports as before', async t => {
  const hooks = {}
  const { dir, backups } = setup(t, hookedProtector(hooks))
  const data = join(dir, 'data')
  const out = join(dir, 'out')
  mkdirSync(out)
  const cancelled = e => e instanceof BackupError && e.code === 'cancelled-by-deletion'
  const stores = () => [tree(join(data, 'backups')), tree(join(data, 'backup-keys')), tree(join(data, 'backup-tmp')), tree(out)]
  const a = await backups.create()
  let report
  hooks.protect = once(() => { report = backups.purgeForDeletion() })
  await assert.rejects(backups.create(), cancelled)
  assert.deepEqual(report, { status: 'complete', deleted: [a.id], pendingUserDeletion: [] })
  assert.deepEqual([stores(), backups.list().map(r => [r.id, r.status])], [[[], [], [], []], [[a.id, 'deleted']]])
  const b = await backups.create()
  hooks.protect = once(() => backups.purgeForDeletion())
  await assert.rejects(backups.exportCopy(b.id, join(out, 'copy.swbk')), cancelled)
  assert.deepEqual(stores(), [[], [], [], []])
  const c = await backups.create()
  hooks.unprotect = once(() => backups.purgeForDeletion())
  await assert.rejects(backups.restoreTo(c.id, join(out, 'c.db')), cancelled)
  assert.deepEqual(stores(), [[], [], [], []])
  assert.ok(backups.checkConsistency().ok, JSON.stringify(backups.checkConsistency().issues))
})

const simulated = (what, code) => Object.assign(new Error(`simulated ${what} failure`), { code })
const failOnTmp = (want, code) => (op, p) => { if (op === want && p.includes('.tmp')) throw simulated(want, code) }

test('AB-06: before the link, a failed sibling write removes only the sibling this operation created and publishes nothing; if that removal fails too, both errors are kept', async t => {
  const { dir, backups } = setup(t)
  const out = join(dir, 'out')
  mkdirSync(out)
  const a = await backups.create()
  const w = await recordWrites(() => backups.restoreTo(a.id, join(out, 'w.db')), failOnTmp('write', 'EIO'), { rm: true })
  assert.deepEqual([w.error?.code, w.error?.cause?.code, w.error?.cause?.cleanupError, tree(out)], ['publish-failed', 'EIO', undefined, []])
  const both = await recordWrites(() => backups.restoreTo(a.id, join(out, 'both.db')), (op, p) => { failOnTmp('write', 'EIO')(op, p); failOnTmp('rm', 'EBUSY')(op, p) }, { rm: true })
  assert.deepEqual([both.error?.code, both.error?.cause?.code, both.error?.cause?.cleanupError?.code], ['publish-failed', 'EIO', 'EBUSY'])
  const left = tree(out)
  assert.deepEqual([left.length, /^both\.db\..+\.tmp$/.test(left[0])], [1, true], 'only the sibling whose removal failed remains')
})

test('AB-06: after the link the restore is published: a failed removal of the plaintext sibling is reported as published-cleanup-failed (with the sibling path), never as a failed restore', async t => {
  const { dir, backups } = setup(t)
  const out = join(dir, 'out')
  mkdirSync(out)
  const a = await backups.create()
  const after = await recordWrites(() => backups.restoreTo(a.id, join(out, 'after.db')), failOnTmp('rm', 'EBUSY'), { rm: true })
  assert.deepEqual([after.error?.code, after.error?.published, after.error?.cause?.code], ['published-cleanup-failed', true, 'EBUSY'])
  assert.equal(sha(readFileSync(join(out, 'after.db'))), a.plainSha256)
  assert.equal(existsSync(after.error.sibling), true)
})

test('AB-06: an existing file at the sibling name is not owned by this operation: the exclusive open fails (EEXIST), the file is neither removed nor changed and nothing is published', async t => {
  const { dir, backups } = setup(t)
  const out = join(dir, 'out')
  mkdirSync(out)
  const a = await backups.create()
  let squatted
  const ex = await recordWrites(() => backups.restoreTo(a.id, join(out, 'ex.db')), (op, p) => {
    if (op === 'open:wx' && p.includes('ex.db.') && squatted === undefined) { squatted = p; writeFileSync(p, 'a file this operation did not create') }
  }, { rm: true })
  assert.deepEqual([ex.error?.code, ex.error?.cause?.code, readFileSync(squatted, 'utf8'), existsSync(join(out, 'ex.db'))], ['publish-failed', 'EEXIST', 'a file this operation did not create', false])
  assert.equal(opsOn(ex.calls, 'ex.db.').includes('rm'), false, 'the existing file was never removed')
})

test('AB-06: create keeps both errors when the backup file cannot be renamed and the key it wrote cannot be removed; the key left behind is visible to the consistency check', async t => {
  const { backups } = setup(t)
  await backups.create()
  const c = await recordWrites(() => backups.create(), (op, p) => {
    if (op === 'rename' && p.endsWith('.swbk')) throw simulated('rename', 'EIO')
    if (op === 'rm' && p.endsWith('.key')) throw simulated('removal', 'EBUSY')
  }, { rm: true })
  assert.deepEqual([c.error?.code, c.error?.cleanupError?.code, backups.list().length], ['EIO', 'EBUSY', 1])
  assert.deepEqual(backups.checkConsistency().issues.map(i => i.problem), ['uncatalogued-key-file'])
})

/**
 * AB-01: the test protector with one-shot steering per wait: `on.protect` and `on.unprotect` run inside the wait (after
 * the real work) and may return a replacement result; `seen` keeps the keys given to protect and returned by unprotect.
 */
function steeredProtector() {
  const base = testProtector()
  const on = {}
  const seen = { protectInputs: [], unprotectOutputs: [] }
  const take = name => { const f = on[name]; on[name] = undefined; return f }
  return {
    on, seen, kind: 'test-aes-steered',
    protect: async data => { seen.protectInputs.push(data); const r = await base.protect(data); return (await take('protect')?.()) ?? r },
    unprotect: async blob => { const r = await base.unprotect(blob); seen.unprotectOutputs.push(r); return (await take('unprotect')?.(r)) ?? r },
  }
}
const isCancelled = e => e instanceof BackupError && e.code === 'cancelled-by-deletion'
/** Two services on one store (two handles, one database and one data folder) and the steered protector. */
function twoHandles(t) {
  const protector = steeredProtector()
  const { dir, db, backups: first } = setup(t, protector)
  const data = join(dir, 'data')
  return { protector, dir, db, data, first, second: new BackupService({ db, dataDir: data, protector }) }
}

test('AB-01: two services on one store share one fence: a purge through the first while the second wraps a new key cancels that create, the pending key is zeroed when the purge runs and nothing is written; without a purge they work together as before', async t => {
  const { protector, dir, data, first, second } = twoHandles(t)
  const a = await first.create()
  let zeroedAtPurge
  protector.on.protect = () => { first.purgeForDeletion(); zeroedAtPurge = protector.seen.protectInputs.at(-1).every(x => x === 0) }
  await assert.rejects(second.create(), isCancelled)
  assert.equal(zeroedAtPurge, true, 'the pending raw key was zeroed when the purge ran')
  assert.deepEqual([tree(join(data, 'backups')), tree(join(data, 'backup-keys'))], [[], []])
  assert.deepEqual(first.list().map(r => [r.id, r.status, r.key_state]), [[a.id, 'deleted', 'destroyed']])
  const b = await second.create()
  assert.deepEqual(await first.verify(b.id), { ok: true, failures: [] })
  await first.restoreTo(b.id, join(dir, 'b.db'))
  assert.equal(sha(readFileSync(join(dir, 'b.db'))), b.plainSha256)
})

test('AB-01: a purge through the other service cancels an export at either wait: when the source key comes back (a wrong key returned there is never used) and while the key of the copy is wrapped; nothing is written', async t => {
  const { protector, dir, data, first, second } = twoHandles(t)
  const out = join(dir, 'out')
  mkdirSync(out)
  const b = await first.create()
  protector.on.unprotect = () => { first.purgeForDeletion(); return Buffer.alloc(32, 9) }
  await assert.rejects(second.exportCopy(b.id, join(out, 'one.swbk')), isCancelled)
  const c = await first.create()
  protector.on.protect = () => { second.purgeForDeletion() }
  await assert.rejects(first.exportCopy(c.id, join(out, 'two.swbk')), isCancelled)
  assert.deepEqual([tree(out), tree(join(data, 'backup-keys')), first.list().filter(r => r.status === 'present')], [[], [], []])
  assert.ok(first.checkConsistency().ok, JSON.stringify(first.checkConsistency().issues))
})

test('AB-01: a purge through the other service while a restore waits for its key cancels the restore before the key is used (a wrong key returned there is never used); nothing is published', async t => {
  const { protector, dir, first, second } = twoHandles(t)
  const out = join(dir, 'out')
  mkdirSync(out)
  const d = await first.create()
  protector.on.unprotect = () => { first.purgeForDeletion(); return Buffer.alloc(32, 9) }
  await assert.rejects(second.restoreTo(d.id, join(out, 'd.db')), isCancelled)
  assert.deepEqual(tree(out), [])
})

test('AB-01: verify reports no stale success: a key destroyed during its wait is reported, and a purge through the same or the other service during its wait cancels it', async t => {
  const { protector, first, second } = twoHandles(t)
  const a = await first.create()
  protector.on.unprotect = () => { second.destroyKey(a.id) }
  assert.deepEqual(await first.verify(a.id), { ok: false, failures: ['key-destroyed'] })
  const b = await first.create()
  protector.on.unprotect = () => { first.purgeForDeletion() }
  await assert.rejects(first.verify(b.id), isCancelled)
  const c = await second.create()
  protector.on.unprotect = () => { second.purgeForDeletion() }
  await assert.rejects(first.verify(c.id), isCancelled)
})

test('AB-01: a second database on the same data folder is a detached reader: it lists, verifies and diagnoses, every write is refused before anything is written, its construction leaves the scratch folder alone, and the purge of the bound service cancels its pending verify', async t => {
  const protector = steeredProtector()
  const { dir, db, backups: owner } = setup(t, protector)
  const data = join(dir, 'data')
  const a = await owner.create()
  writeFileSync(join(data, 'backup-tmp', 'left.db'), 'left by earlier code')
  const copyPath = join(dir, 'reader.db')
  db.exec(`VACUUM INTO '${copyPath}'`)
  const other = openDatabase(copyPath)
  try {
    const reader = new BackupService({ db: other, dataDir: data, protector })
    assert.equal(existsSync(join(data, 'backup-tmp', 'left.db')), true, 'the reader did not empty the scratch folder')
    const before = tree(data)
    const refused = e => e instanceof BackupError && e.code === 'detached-reader'
    await assert.rejects(reader.create(), refused)
    await assert.rejects(reader.exportCopy(a.id, join(dir, 'x.swbk')), refused)
    await assert.rejects(reader.restoreTo(a.id, join(dir, 'x.db')), refused)
    assert.throws(() => reader.destroyKey(a.id), refused)
    assert.throws(() => reader.purgeForDeletion(), refused)
    assert.throws(() => reader.confirmUserDeleted(a.id), refused)
    assert.deepEqual([tree(data), existsSync(join(dir, 'x.swbk')), existsSync(join(dir, 'x.db'))], [before, false, false])
    assert.deepEqual(reader.list().map(r => r.id), [a.id])
    assert.deepEqual(await reader.verify(a.id), { ok: true, failures: [] })
    assert.equal((await reader.diagnose(a.id)).result, 'catalogued')
    protector.on.unprotect = () => { owner.purgeForDeletion() }
    await assert.rejects(reader.verify(a.id), isCancelled)
  } finally { other.close() }
})

test('G-AB02: verify applies the format gate of the admission: a catalogued backup whose plaintext header has format versions 0/0 is an integrity failure, never a success, and is not restored', async t => {
  const protector = testProtector()
  const { dir, db, backups } = setup(t, protector)
  const uri = `file:/gab02-${randomBytes(6).toString('hex')}?vfs=memdb`
  const holder = new DatabaseSync(uri)
  let image
  try {
    db.exec(`VACUUM INTO '${uri}'`)
    image = Buffer.from(holder.serialize())
  } finally { holder.close() }
  assert.deepEqual([image[18], image[19]], [1, 1])
  image[18] = 0
  image[19] = 0
  await catalogueFixture(db, join(dir, 'data'), protector, 'crafted-format', image)
  assert.deepEqual(await backups.verify('crafted-format'), { ok: false, failures: ['integrity-check-failed'] })
  await assert.rejects(backups.restoreTo('crafted-format', join(dir, 'x.db')), e => e instanceof BackupError && e.code === 'verify-failed')
  assert.equal(existsSync(join(dir, 'x.db')), false)
})

/** AB-03 (X2a-equivalent controls): the parent and child formation tables as a store holds them. */
const formationState = db => ({
  version: schemaVersion(db),
  violations: db.prepare('PRAGMA foreign_key_check').all().length,
  runs: db.prepare('SELECT * FROM formation_runs ORDER BY id').all(),
  steps: db.prepare('SELECT * FROM formation_steps ORDER BY id').all(),
})
/** The same, read from a restored file without opening it for writing (no migration). */
const restoredState = path => {
  const c = new DatabaseSync(path, { readOnly: true })
  try { return formationState(c) } finally { c.close() }
}
/** A run with two steps that reference it. */
function withFormationRows(db) {
  db.prepare("INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version) VALUES ('r1', 't', 'completed', 'mock', 'm', 'p')").run()
  const step = db.prepare("INSERT INTO formation_steps (id, run_id, round, attempt, created_at, request_json, outcome) VALUES (?, 'r1', ?, 1, 't', '{}', 'accepted')")
  step.run('s1', 1)
  step.run('s2', 2)
}
/** The X2a child-table rebuild as a fixture v6 migration: copy, drop, rename; `bad` then breaks every reference. */
const rebuildSteps = bad => db => {
  const sql = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'formation_steps'").get().sql
  assert.ok(sql.includes('CREATE TABLE formation_steps'))
  db.exec(sql.replace('CREATE TABLE formation_steps', 'CREATE TABLE temp_steps'))
  db.exec('INSERT INTO temp_steps SELECT * FROM formation_steps; DROP TABLE formation_steps; ALTER TABLE temp_steps RENAME TO formation_steps;')
  if (bad) db.exec("UPDATE formation_steps SET run_id = 'absent'")
}

test('AB-03 (X2a-equivalent): a valid child-table rebuild (fixture v6 only) keeps parent and child rows equal through backup and restore; a rebuild that breaks references is rejected with schema and rows unchanged and the preserved v5 restores; a legacy v3 restore stays v3 and upgrades to v5 only when opened', async t => {
  // rebuild-good: fixture v6
  const good = setupWith(t, MIGRATIONS)
  withFormationRows(good.db)
  const before = formationState(good.db)
  migrate(good.db, [...MIGRATIONS, rebuildSteps(false)])
  const rebuilt = formationState(good.db)
  assert.deepEqual([rebuilt.version, rebuilt.violations, rebuilt.runs, rebuilt.steps], [6, 0, before.runs, before.steps])
  const fixture = new BackupService({ db: good.db, dataDir: good.data, protector: good.protector, supportedVersion: 6 })
  const g = await fixture.create()
  assert.deepEqual(await fixture.verify(g.id), { ok: true, failures: [] })
  await fixture.restoreTo(g.id, join(good.dir, 'rebuild-good.db'))
  assert.equal(sha(readFileSync(join(good.dir, 'rebuild-good.db'))), g.plainSha256)
  assert.deepEqual(restoredState(join(good.dir, 'rebuild-good.db')), rebuilt)
  // rebuild-rollback: the breaking rebuild is rejected; DDL and rows unchanged; the preserved v5 restores
  const rb = setupWith(t, MIGRATIONS)
  withFormationRows(rb.db)
  const ddl = () => rb.db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name').all()
  const original = { state: formationState(rb.db), ddl: ddl() }
  assert.throws(() => migrate(rb.db, [...MIGRATIONS, rebuildSteps(true)]), e => /FOREIGN KEY/.test(e.message) && (e.errcode & 0xff) === 19)
  assert.deepEqual({ state: formationState(rb.db), ddl: ddl() }, original)
  const p = await rb.backups.create()
  assert.deepEqual(await rb.backups.verify(p.id), { ok: true, failures: [] })
  await rb.backups.restoreTo(p.id, join(rb.dir, 'preserved.db'))
  assert.deepEqual(restoredState(join(rb.dir, 'preserved.db')), original.state)
  // legacy3: the restore keeps v3; the upgrade is a separate, later open
  const l3 = setupWith(t, MIGRATIONS.slice(0, 3))
  withFormationRows(l3.db)
  const three = formationState(l3.db)
  assert.equal(three.version, 3)
  const r3 = await l3.backups.create()
  assert.deepEqual(await l3.backups.verify(r3.id), { ok: true, failures: [] })
  const legacy = join(l3.dir, 'legacy3.db')
  await l3.backups.restoreTo(r3.id, legacy)
  assert.deepEqual(restoredState(legacy), three, 'restored as it was: version 3, the same rows')
  const upgraded = openDatabase(legacy)
  try {
    const u = formationState(upgraded)
    assert.deepEqual([u.version, u.violations, u.steps.map(s => [s.id, s.run_id, s.round])], [MIGRATIONS.length, 0, three.steps.map(s => [s.id, s.run_id, s.round])])
  } finally { upgraded.close() }
})
