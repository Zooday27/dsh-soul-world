import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, writeSync, closeSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openDatabase, schemaVersion, DatabaseOpenError, admitDatabase, transaction } from '../src/storage/database.js'
import { apply, runtimes } from '../src/index.js'
import { MIGRATIONS } from '../src/storage/migrations.js'
import { PersonaStore } from '../src/persona/store.js'
import { MaintenanceModule } from '../src/maintenance/maintenance.js'
import { LAYERS } from '../src/persona/catalog.js'

const tempDir = () => mkdtempSync(join(tmpdir(), 'soulworld-test-'))
const fileHash = p => createHash('sha256').update(readFileSync(p)).digest('hex')
const ctx = { reason: 'test', source: 'test:run' }

test('restart persistence: data written in one process is read back by a fresh open', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  let db = openDatabase(path)
  const store = new PersonaStore(db)
  store.initialize()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['astronomy'], { ...ctx, relatedExperience: 'e1', confidence: 0.5 })
  new MaintenanceModule(db).snapshot('before restart')
  db.close()
  db = openDatabase(path)
  const again = new PersonaStore(db)
  again.initialize()
  assert.equal(again.read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name')
  assert.deepEqual(again.read()[LAYERS.EVOLVABLE_TRAITS].interests.value, ['astronomy'])
  assert.equal(again.listChanges().length, 2)
  const m = new MaintenanceModule(db)
  assert.ok(m.lastValidSnapshot())
  assert.deepEqual(m.runChecks(), [])
  db.close()
})

test('abnormal exit: a killed process keeps committed data and loses only the open transaction', async t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/crash-child.mjs', import.meta.url)), path], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', code => reject(new Error(`child exited early (${code})`)))
    child.stdout.on('data', d => { if (String(d).includes('in-transaction')) resolve(undefined) })
  })
  child.removeAllListeners('exit')
  const exited = new Promise(resolve => child.on('exit', resolve))
  child.kill('SIGKILL')
  await exited
  const db = openDatabase(path)
  const store = new PersonaStore(db)
  assert.equal(store.read()[LAYERS.CORE_IDENTITY].name.value, 'Committed Name')
  assert.equal(db.prepare("SELECT count(*) AS n FROM maintenance_records WHERE id = 'uncommitted'").get().n, 0)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  assert.deepEqual(new MaintenanceModule(db).runChecks(), [])
  db.close()
})

test('a database with a corrupted header is refused without modifying the file', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  const db = openDatabase(path)
  new PersonaStore(db).initialize()
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
  const fd = openSync(path, 'r+')
  writeSync(fd, Buffer.alloc(100, 0x5a), 0, 100, 0)
  closeSync(fd)
  const before = fileHash(path)
  assert.throws(() => openDatabase(path), e => e instanceof DatabaseOpenError && (e.code === 'unreadable' || e.code === 'corrupt'))
  assert.equal(fileHash(path), before, 'damaged file left untouched')
})

test('a database with corrupted pages fails quick_check and is refused without modification', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  const db = openDatabase(path)
  const store = new PersonaStore(db)
  store.initialize()
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  const pageSize = db.prepare('PRAGMA page_size').get().page_size
  db.close()
  const size = statSync(path).size
  assert.ok(size > pageSize * 2)
  const fd = openSync(path, 'r+')
  writeSync(fd, Buffer.alloc(size - pageSize, 0xa5), 0, size - pageSize, pageSize)
  closeSync(fd)
  const before = fileHash(path)
  assert.throws(() => openDatabase(path), e => e instanceof DatabaseOpenError)
  assert.equal(fileHash(path), before)
})

test('a failing migration on a file database rolls back; data and version are intact on reopen', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  let db = openDatabase(path)
  const store = new PersonaStore(db)
  store.initialize()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  db.close()
  const failing = [...MIGRATIONS, d => { d.exec('CREATE TABLE half_done (x INTEGER)'); d.exec("UPDATE persona_fields SET value_json = '\"BROKEN\"'"); throw new Error('simulated migration failure') }]
  assert.throws(() => openDatabase(path, { migrations: failing }), e => e instanceof DatabaseOpenError && e.code === 'migration-failed')
  db = openDatabase(path)
  assert.equal(schemaVersion(db), MIGRATIONS.length)
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'half_done'").get().n, 0)
  assert.equal(new PersonaStore(db).read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name')
  db.close()
})

test('an older schema is upgraded in place, keeping data (v1 -> current)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  let db = openDatabase(path, { migrations: MIGRATIONS.slice(0, 1) })
  db.prepare("INSERT INTO persona_snapshots (id, created_at, valid, reason, data_json) VALUES ('s1', 't', 1, 'r', '[]')").run()
  db.close()
  db = openDatabase(path)
  assert.equal(schemaVersion(db), MIGRATIONS.length)
  assert.equal(db.prepare("SELECT sha256 FROM persona_snapshots WHERE id = 's1'").get().sha256, null)
  db.close()
})

test('a database newer than this code is refused, not downgraded', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  const raw = new DatabaseSync(path)
  raw.exec(`PRAGMA user_version = ${MIGRATIONS.length + 5}`)
  raw.close()
  assert.throws(() => openDatabase(path), e => e instanceof DatabaseOpenError && e.code === 'too-new')
  const check = new DatabaseSync(path)
  assert.equal(schemaVersion(check), MIGRATIONS.length + 5)
  check.close()
})

// A16 synthetic damage: an index whose definition no longer matches its entries fails
// integrity_check while quick_check (which skips index contents) still passes.
const SWAPPED_INDEX = 'CREATE INDEX generation_attempts_task ON generation_attempts (attempt, task_id)'
function swapIndex(db) {
  db.exec('PRAGMA writable_schema = ON')
  db.prepare("UPDATE sqlite_schema SET sql = ? WHERE type = 'index' AND name = 'generation_attempts_task'").run(SWAPPED_INDEX)
  db.exec('PRAGMA writable_schema = OFF')
}
function healthy(path) {
  const db = openDatabase(path)
  new PersonaStore(db).initialize()
  const ins = db.prepare("INSERT INTO generation_attempts (id, created_at, task_id, purpose, channel, attempt, outcome) VALUES (?, 't', ?, 'formation', 'formation', ?, 'accepted')")
  for (let i = 0; i < 20; i++) ins.run(`a${i}`, `task-${i % 3}`, i)
  db.close()
}
/** (a) damage in the main file, no WAL. */
function corruptMainOnly(path) {
  healthy(path)
  const raw = new DatabaseSync(path, { defensive: false })
  swapIndex(raw)
  raw.close()
}
/** (b) damage in the main file, plus a non-empty WAL and its SHM (copied from a live connection). */
function corruptWithWal(path) {
  const src = `${path}.src`
  corruptMainOnly(src)
  const live = new DatabaseSync(src)
  live.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('w', 't', 'wal-frame')").run()
  for (const s of ['', '-wal', '-shm']) copyFileSync(src + s, path + s)
  live.close()
}
/** (c) a healthy main file; the damage exists only in unmerged WAL frames. */
function corruptOnlyInWal(path) {
  const src = `${path}.src`
  healthy(src)
  const live = new DatabaseSync(src, { defensive: false })
  swapIndex(live)
  for (const s of ['', '-wal', '-shm']) copyFileSync(src + s, path + s)
  live.close()
}
const files = path => Object.fromEntries(['', '-wal', '-shm'].map(s => [s || 'main', existsSync(path + s) ? fileHash(path + s) : null]))

test('A16 premise: the synthetic damage fails integrity_check and passes quick_check', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  corruptMainOnly(path)
  const scratch = join(dir, 'scratch.db')
  copyFileSync(path, scratch)
  const db = new DatabaseSync(scratch)
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
  assert.notEqual(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  db.close()
})

test('A16 admission: integrity_check over the WAL-inclusive view, reading only', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const p = name => join(dir, name)
  // O-04: the admission check makes no temporary copy, so it does not touch the temporary directory at all:
  // an old directory with the former copy prefix is left as it is (it was not created by this code).
  const stale = join(tmpdir(), 'soulworld-admission-left-by-crash')
  mkdirSync(stale, { recursive: true })
  t.after(() => rmSync(stale, { recursive: true, force: true }))
  const old = new Date(Date.now() - 20 * 60_000)
  utimesSync(stale, old, old)
  for (const [name, make] of [['a.db', corruptMainOnly], ['b.db', corruptWithWal], ['c.db', corruptOnlyInWal]]) {
    make(p(name))
    const before = files(p(name))
    const r = admitDatabase(p(name))
    assert.equal(r.admitted, false, name)
    assert.equal(r.state, 'corrupt', name)
    assert.ok(r.messages.length > 0)
    assert.deepEqual(files(p(name)), before, `${name}: no file created, changed or removed by the check`)
    assert.throws(() => openDatabase(p(name), { admission: r }), e => e.code === 'not-admitted')
    assert.deepEqual(files(p(name)), before)
  }
  assert.ok(files(p('b.db')).wal !== null && files(p('b.db')).shm !== null, 'case (b) has a WAL and an SHM')
  assert.equal(existsSync(stale), true, 'the temporary directory is not touched')
  // (c) The damage is only in the WAL: a main-file-only check would pass, which is why the WAL view is checked.
  const mainOnly = new DatabaseSync(new URL(`${pathToFileURL(p('c.db')).href}?immutable=1`), { readOnly: true })
  assert.equal(mainOnly.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  mainOnly.close()
  // Healthy, new, and a WAL without its main file.
  healthy(p('ok.db'))
  const okBefore = files(p('ok.db'))
  const ok = admitDatabase(p('ok.db'))
  assert.deepEqual([ok.admitted, ok.state], [true, 'ok'])
  assert.deepEqual(files(p('ok.db')), okBefore)
  const fresh = admitDatabase(p('new.db'))
  assert.deepEqual([fresh.admitted, fresh.state], [true, 'new'])
  assert.equal(existsSync(p('new.db')), false, 'admission does not create the database')
  const created = openDatabase(p('new.db'), { admission: fresh })
  assert.equal(schemaVersion(created), MIGRATIONS.length)
  created.close()
  writeFileSync(p('orphan.db-wal'), 'x')
  assert.deepEqual(admitDatabase(p('orphan.db')).state, 'wal-without-main')
  // No private copy is made or left behind.
  assert.deepEqual(readdirSync(tmpdir()).filter(n => n.startsWith('soulworld-admission-') && n !== 'soulworld-admission-left-by-crash'), [])
})

test('A16 admission: a database written after its check is not opened on the old check', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  healthy(path)
  const admission = admitDatabase(path)
  assert.equal(admission.state, 'ok')
  const w = openDatabase(path)
  w.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('late', 't', 'written-after-check')").run()
  w.close()
  const before = files(path)
  assert.throws(() => openDatabase(path, { admission }), e => e instanceof DatabaseOpenError && e.code === 'admission-stale')
  assert.deepEqual(files(path), before, 'the refused open changed nothing')
  // A fresh check of the same file admits it again.
  assert.equal(admitDatabase(path).state, 'ok')
})

/** The plugin entry in-process with a synthetic context; process output captured. @param {string} dataDir @param {object} [config] */
function startEntry(dataDir, config = {}) {
  const disposers = []
  const out = []
  const ctx = { llm: { listProviders: () => [], stream() { throw new Error('no model call expected') } }, effect: fn => { disposers.push(fn()) } }
  const saved = { info: console.info, warn: console.warn, error: console.error }
  for (const k of Object.keys(saved)) console[k] = (...a) => { out.push(a.join(' ')) }
  try { apply(ctx, { dataDir, ...config }) } finally { Object.assign(console, saved) }
  return { rt: runtimes.get(ctx), out, stop: () => { for (const d of disposers.splice(0)) d?.() } }
}

test('A16 (entry): a damaged database starts restricted, and no file changes; new and healthy databases start normally', t => {
  for (const make of [corruptMainOnly, corruptWithWal]) {
    const dir = tempDir()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'soulworld.db')
    make(path)
    const before = files(path)
    const listing = readdirSync(dir).sort()
    const s = startEntry(dir, { formation: { run: true } }) // formation requested: still not run
    assert.deepEqual(s.rt, { restricted: true, state: 'corrupt' })
    assert.ok(s.out.some(l => l.includes('restricted start') && l.includes('corrupt')), s.out.join('\n'))
    s.stop()
    assert.deepEqual(files(path), before, `${make.name}: main, WAL and SHM unchanged; none created or removed`)
    assert.deepEqual(readdirSync(dir).sort(), listing, 'nothing else created (no backup directories, no recovery, no snapshot)')
  }
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const first = startEntry(dir) // (e) no database yet: created normally
  assert.equal(first.rt.restricted, undefined)
  assert.ok(first.rt.maintenance.lastValidSnapshot())
  first.stop()
  const again = startEntry(dir) // (f) healthy database: normal start
  assert.equal(again.rt.restricted, undefined)
  assert.equal(again.rt.persona.read().core_identity.name.status, 'unknown')
  again.stop()
})

// ---- A16: O-01 binding, O-04 no temporary copy, O-08 read errors ----
/** Main file and WAL content (an absent or empty WAL is no WAL); the -shm index is locked while a connection is open. */
const content = path => ({
  main: existsSync(path) ? fileHash(path) : null,
  wal: existsSync(`${path}-wal`) && statSync(`${path}-wal`).size > 0 ? fileHash(`${path}-wal`) : null,
})
/** (d) a healthy main file plus committed, unmerged WAL frames and their -shm. */
function healthyWithWal(path) {
  const src = `${path}.src`
  healthy(src)
  const live = new DatabaseSync(src)
  live.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('w', 't', 'wal-frame')").run()
  for (const s of ['', '-wal', '-shm']) copyFileSync(src + s, path + s)
  live.close()
}
/**
 * Run `fn`; the first fs.mkdirSync call inside it first runs `inject`. openDatabase creates the data directory after its
 * final pre-open identity check and before opening, so this models a change that lands after that check.
 */
function withInjectedChange(inject, fn) {
  const original = fs.mkdirSync
  let pending = true
  fs.mkdirSync = (...args) => { if (pending) { pending = false; inject() } return original(...args) }
  syncBuiltinESMExports()
  try { return fn() } finally { fs.mkdirSync = original; syncBuiltinESMExports() }
}

test('O-01 (A16): a database replaced after the final pre-open check is refused, and the refused open writes nothing', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  healthy(path)
  const bad = join(dir, 'bad.db')
  corruptMainOnly(bad) // passes quick_check, fails integrity_check
  const admission = admitDatabase(path)
  assert.equal(admission.state, 'ok')
  let replaced
  assert.throws(() => withInjectedChange(() => { copyFileSync(bad, path); replaced = content(path) }, () => openDatabase(path, { admission }).close()),
    e => e instanceof DatabaseOpenError && e.code === 'admission-stale')
  assert.deepEqual(content(path), replaced, 'the replacing file is as it was left')
})

test('O-01 (A16): a database file that appears after a "new" verdict is never opened as new', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  const planted = join(dir, 'planted.db')
  corruptMainOnly(planted)
  // Before the open: the pre-open identity check refuses.
  const early = admitDatabase(path)
  assert.equal(early.state, 'new')
  copyFileSync(planted, path)
  const c1 = content(path)
  assert.throws(() => openDatabase(path, { admission: early }), e => e instanceof DatabaseOpenError && e.code === 'admission-stale')
  assert.deepEqual(content(path), c1)
  rmSync(path)
  // After the final pre-open check: the database is created exclusively, so the planted file is not opened.
  const late = admitDatabase(path)
  assert.equal(late.state, 'new')
  let c2
  assert.throws(() => withInjectedChange(() => { copyFileSync(planted, path); c2 = content(path) }, () => openDatabase(path, { admission: late }).close()),
    e => e instanceof DatabaseOpenError && e.code === 'admission-stale')
  assert.deepEqual(content(path), c2)
  assert.deepEqual(readdirSync(dir).sort(), ['planted.db', 'soulworld.db'], 'nothing was opened: no side file created')
})

test('O-01 (A16): changes between the open and the write lock are refused; the refused open writes nothing', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cases = [
    ['a commit by another connection (WAL only)', path => {
      const other = new DatabaseSync(path)
      other.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('late', 't', 'late-commit')").run()
      other.close()
    }],
    ['a byte written into the main file', path => {
      const fd = openSync(path, 'r+')
      writeSync(fd, Buffer.from([0x5a]), 0, 1, statSync(path).size - 1)
      closeSync(fd)
    }],
  ]
  for (const [i, [name, change]] of cases.entries()) {
    const path = join(dir, `case${i}.db`)
    healthy(path)
    const admission = admitDatabase(path)
    assert.equal(admission.state, 'ok')
    let atLock
    assert.throws(() => openDatabase(path, { admission, beforeWriteLock: () => { change(path); atLock = content(path) } }),
      e => e instanceof DatabaseOpenError && e.code === 'admission-stale', name)
    assert.deepEqual(content(path), atLock, `${name}: main file and WAL as the change left them (no checkpoint on close)`)
    if (i === 0) assert.notEqual(atLock.wal, null, 'the committed change is in the WAL only')
  }
  // A new database written by another connection after this open created it.
  const fresh = join(dir, 'fresh.db')
  const admission = admitDatabase(fresh)
  assert.equal(admission.state, 'new')
  let atLock
  assert.throws(() => openDatabase(fresh, { admission, beforeWriteLock: () => {
    const other = new DatabaseSync(fresh)
    other.exec('CREATE TABLE intruder (x)')
    other.close()
    atLock = content(fresh)
  } }), e => e instanceof DatabaseOpenError && e.code === 'admission-stale')
  assert.deepEqual(content(fresh), atLock)
  // Controls: unchanged files open normally, existing and new.
  const ok = join(dir, 'ok.db')
  healthyWithWal(ok)
  let seen = 0
  const db = openDatabase(ok, { admission: admitDatabase(ok), beforeWriteLock: () => { seen++ } })
  assert.equal(seen, 1)
  assert.equal(db.prepare("SELECT count(*) AS n FROM maintenance_records WHERE id = 'w'").get().n, 1, 'the WAL frames are part of the opened view')
  db.close()
  const made = openDatabase(join(dir, 'made.db'), { admission: admitDatabase(join(dir, 'made.db')), beforeWriteLock: () => { seen++ } })
  assert.equal(schemaVersion(made), MIGRATIONS.length)
  made.close()
  assert.equal(seen, 2)
})

test('O-01 (A16): a write lock held by another connection refuses the open (busy) and writes nothing', t => {
  const dir = tempDir()
  let other
  t.after(() => { try { other?.close() } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }) })
  const path = join(dir, 'soulworld.db')
  healthy(path)
  const admission = admitDatabase(path)
  let atLock
  assert.throws(() => openDatabase(path, { admission, beforeWriteLock: () => {
    other = new DatabaseSync(path)
    other.exec('BEGIN IMMEDIATE')
    atLock = content(path)
  } }), e => e instanceof DatabaseOpenError && e.code === 'admission-busy')
  other.exec('ROLLBACK')
  other.close()
  assert.deepEqual(content(path), atLock)
})

test('O-01 (A16): a rollback journal, or a WAL beside a missing or empty main file, is not admitted', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const hotHeader = Buffer.concat([Buffer.from('d9d505f920a163d7', 'hex'), Buffer.alloc(504)])
  const p1 = join(dir, 'journal.db')
  healthy(p1)
  writeFileSync(`${p1}-journal`, hotHeader)
  const p2 = join(dir, 'journal-only.db')
  writeFileSync(`${p2}-journal`, hotHeader)
  const src = join(dir, 'src.db')
  healthyWithWal(src)
  const p3 = join(dir, 'empty-main.db')
  writeFileSync(p3, '')
  copyFileSync(`${src}-wal`, `${p3}-wal`)
  for (const [path, state] of [[p1, 'journal-present'], [p2, 'journal-present'], [p3, 'wal-without-main']]) {
    const listing = readdirSync(dir).sort()
    const before = { ...content(path), journal: existsSync(`${path}-journal`) ? fileHash(`${path}-journal`) : null }
    const r = admitDatabase(path)
    assert.deepEqual([r.admitted, r.state], [false, state], path)
    assert.throws(() => openDatabase(path, { admission: r }), e => e.code === 'not-admitted')
    assert.deepEqual({ ...content(path), journal: existsSync(`${path}-journal`) ? fileHash(`${path}-journal`) : null }, before)
    assert.deepEqual(readdirSync(dir).sort(), listing)
  }
})

test('O-04 (A16): the WAL-inclusive check needs no temporary copy (it works with an unusable temporary directory)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const made = [['b.db', corruptWithWal, 'corrupt'], ['c.db', corruptOnlyInWal, 'corrupt'], ['d.db', healthyWithWal, 'ok']]
  for (const [name, make] of made) make(join(dir, name))
  const blocker = join(dir, 'not-a-directory')
  writeFileSync(blocker, 'x')
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }
  const restore = () => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
  t.after(restore)
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = blocker
  try {
    for (const [name, , state] of made) {
      const r = admitDatabase(join(dir, name))
      assert.equal(r.state, state, name)
    }
  } finally { restore() }
})

test('O-04 (A16): the in-memory WAL view follows SQLite recovery (a torn tail and an invalid WAL are ignored)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const torn = join(dir, 'torn.db')
  healthyWithWal(torn)
  const wal = readFileSync(`${torn}-wal`)
  writeFileSync(`${torn}-wal`, wal.subarray(0, wal.length - 100))
  const junk = join(dir, 'junk.db')
  healthy(junk)
  writeFileSync(`${junk}-wal`, Buffer.alloc(32 + 24 + 4096, 7))
  for (const path of [torn, junk]) {
    const before = content(path)
    const r = admitDatabase(path)
    assert.deepEqual([r.admitted, r.state], [true, 'ok'], path)
    assert.deepEqual(content(path), before)
  }
})

test('O-08 (A16): unreadable database files are not admitted; the error code is reported, not thrown', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const walDir = join(dir, 'a.db')
  healthy(walDir)
  mkdirSync(`${walDir}-wal`)
  const mainDir = join(dir, 'b.db')
  mkdirSync(mainDir)
  const journalDir = join(dir, 'c.db')
  healthy(journalDir)
  mkdirSync(`${journalDir}-journal`)
  for (const path of [walDir, mainDir, journalDir]) {
    const r = admitDatabase(path)
    assert.deepEqual([r.admitted, r.state, r.code], [false, 'unreadable', 'EISDIR'], path)
    assert.throws(() => openDatabase(path, { admission: r }), e => e.code === 'not-admitted')
  }
})

test('O-08 (A16, entry): an unreadable database file starts restricted with the code only', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  healthy(path)
  mkdirSync(`${path}-wal`)
  const before = fileHash(path)
  const listing = readdirSync(dir).sort()
  const s = startEntry(dir, { formation: { run: true } })
  assert.deepEqual(s.rt, { restricted: true, state: 'unreadable' })
  assert.ok(s.out.some(l => l.includes('restricted start') && l.includes('EISDIR')), s.out.join('\n'))
  assert.ok(!s.out.some(l => l.includes(dir)), 'no path is reported')
  s.stop()
  assert.equal(fileHash(path), before)
  assert.deepEqual(readdirSync(dir).sort(), listing)
})

test('O-01/O-08 (A16, entry): an open refused under the write lock starts restricted; no startup step writes', t => {
  const dir = tempDir()
  const elsewhere = tempDir()
  t.after(() => { rmSync(dir, { recursive: true, force: true }); rmSync(elsewhere, { recursive: true, force: true }) })
  const path = join(dir, 'soulworld.db')
  healthy(path)
  const bad = join(elsewhere, 'bad.db')
  corruptMainOnly(bad)
  const listing = readdirSync(dir).sort()
  let replaced, replacedEvidence
  const s = withInjectedChange(() => { copyFileSync(bad, path); replaced = content(path); replacedEvidence = evidence(path) }, () => startEntry(dir, { formation: { run: true } }))
  assert.deepEqual(s.rt, { restricted: true, state: 'admission-stale' })
  assert.ok(s.out.some(l => l.includes('restricted start') && l.includes('admission-stale')), s.out.join('\n'))
  s.stop()
  assert.deepEqual(content(path), replaced, 'nothing was written to the replacing file (no initialize, checks, snapshot, recovery or formation)')
  const extra = readdirSync(dir).filter(n => !listing.includes(n))
  assert.ok(extra.every(n => n === 'soulworld.db-wal' || n === 'soulworld.db-shm'), `only SQLite's own open files may appear: ${extra}`)
  assert.deepEqual(beyondD3(replacedEvidence, evidence(path)), [], 'R2-02: within D3 (an absent WAL only created empty, an existing -shm only in bytes 96-135)')
})

// ---- Later fixes ----
const declaredRange = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node
/** Whether a Node.js major/minor is inside "^24.16.0 || >=26.1.0". */
const inDeclaredRange = ([major, minor]) => (major === 24 && minor >= 16) || (major === 26 && minor >= 1) || major > 26
const hasDeserialize = () => typeof DatabaseSync.prototype.deserialize === 'function'
/** Run `fn` as on a runtime whose node:sqlite lacks DatabaseSync.deserialize (Node.js 24.9.0-24.15.x). */
function withoutDeserialize(fn) {
  const desc = Object.getOwnPropertyDescriptor(DatabaseSync.prototype, 'deserialize')
  if (desc === undefined) return fn() // this runtime lacks it already
  delete DatabaseSync.prototype.deserialize
  try { return fn() } finally { Object.defineProperty(DatabaseSync.prototype, 'deserialize', desc) }
}
/** Paths under `dir` passed to node:fs (open, read, stat, create) while `fn` runs. */
function fsTouches(dir, fn) {
  const names = ['readFileSync', 'openSync', 'statSync', 'lstatSync', 'existsSync', 'accessSync', 'mkdirSync', 'readdirSync', 'writeFileSync']
  const saved = Object.fromEntries(names.map(n => [n, fs[n]]))
  const norm = p => String(p instanceof URL ? fileURLToPath(p) : p).replaceAll('\\', '/').toLowerCase()
  const root = norm(dir)
  const touched = []
  for (const n of names) fs[n] = (...args) => { if (typeof args[0] === 'string' || args[0] instanceof URL) { const p = norm(args[0]); if (p.startsWith(root)) touched.push(`${n} ${p.slice(root.length)}`) } return saved[n](...args) }
  syncBuiltinESMExports()
  try { return { result: fn(), touched } } finally { Object.assign(fs, saved); syncBuiltinESMExports() }
}

test('R2-09 (A16): the declared Node.js range is the one whose node:sqlite can check a database in memory', () => {
  assert.equal(declaredRange(), '^24.16.0 || >=26.1.0')
  const [major, minor] = process.versions.node.split('.').map(Number)
  assert.equal(hasDeserialize(), inDeclaredRange([major, minor]), `Node.js ${process.version}`)
})

test('R2-09 (A16): without DatabaseSync.deserialize nothing is read, opened or created; admission and open refuse with runtime-unsupported', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  if (hasDeserialize()) healthyWithWal(path) // a healthy, non-empty database with committed WAL frames
  const before = files(path)
  withoutDeserialize(() => {
    const { result: admission, touched } = fsTouches(dir, () => admitDatabase(path))
    assert.deepEqual(admission, { admitted: false, state: 'runtime-unsupported' })
    assert.deepEqual(touched, [], 'decided before any file is read')
    for (const p of [path, join(dir, 'sub', 'soulworld.db'), ':memory:']) {
      assert.throws(() => openDatabase(p), e => e instanceof DatabaseOpenError && e.code === 'runtime-unsupported', p)
    }
  })
  assert.deepEqual(files(path), before)
  assert.equal(existsSync(join(dir, 'sub')), false, 'no directory created')
})

test('R2-09 (A16, entry): a fresh start and its restart reopen the same non-empty database; without the capability the start is restricted before any file is read', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  if (hasDeserialize()) {
    const first = startEntry(dir) // fresh start: created
    assert.equal(first.rt.restricted, undefined)
    first.stop()
    assert.ok(statSync(path).size > 0, 'the database is non-empty after the first start')
    const again = startEntry(dir) // restart: the same healthy, non-empty database is admitted and opened
    assert.equal(again.rt.restricted, undefined)
    assert.ok(again.rt.maintenance.lastValidSnapshot())
    again.stop()
  }
  const before = files(path)
  const listing = readdirSync(dir).sort()
  const s = withoutDeserialize(() => fsTouches(dir, () => startEntry(dir)))
  assert.deepEqual(s.result.rt, { restricted: true, state: 'runtime-unsupported' })
  assert.deepEqual(s.touched, [], 'no file in the data directory was read')
  assert.ok(s.result.out.some(l => l.includes('runtime-unsupported') && l.includes('^24.16.0 || >=26.1.0')), s.result.out.join('\n'))
  s.result.stop()
  assert.deepEqual(files(path), before)
  assert.deepEqual(readdirSync(dir).sort(), listing)
})

const patchByte = (path, offset, value) => { const b = readFileSync(path); b[offset] = value; writeFileSync(path, b) }
/** Apply `edit` to a WAL's 32-byte header, then recompute the header and frame checksums as SQLite writes them. */
function rewriteWal(walPath, edit) {
  const wal = Buffer.from(readFileSync(walPath))
  edit(wal)
  const big = (wal.readUInt32BE(0) & 1) === 1
  const word = o => (big ? wal.readUInt32BE(o) : wal.readUInt32LE(o))
  const sum = (start, end, [s0, s1]) => { for (let o = start; o < end; o += 8) { s0 = (s0 + word(o) + s1) >>> 0; s1 = (s1 + word(o + 4) + s0) >>> 0 } return [s0, s1] }
  let s = sum(0, 24, [0, 0])
  wal.writeUInt32BE(s[0], 24); wal.writeUInt32BE(s[1], 28)
  const pageSize = wal.readUInt32BE(8)
  for (let off = 32; off + 24 + pageSize <= wal.length; off += 24 + pageSize) {
    s = sum(off, off + 8, s); s = sum(off + 24, off + 24 + pageSize, s)
    wal.writeUInt32BE(s[0], off + 16); wal.writeUInt32BE(s[1], off + 20)
  }
  writeFileSync(walPath, wal)
}
/** What the native engine does with a copy of the main file and WAL (in its own directory): refuses, opens read-only, or writes. */
function nativeView(path, parent) {
  const d = mkdtempSync(join(parent, 'native-'))
  for (const s of ['', '-wal']) if (existsSync(path + s)) copyFileSync(path + s, join(d, `x.db${s}`))
  const db = new DatabaseSync(join(d, 'x.db'))
  try {
    try { db.prepare('PRAGMA quick_check').all() } catch (e) { return `refused:${e.errcode & 0xff}` }
    try { db.exec('CREATE TABLE native_probe (a)'); return 'writable' } catch (e) { return `read-only:${e.errcode & 0xff}` }
  } finally { try { db.close() } catch { /* already unusable */ } }
}

test('R2-07 (A16): unsupported on-disk format versions are not converted for the check; admission is unconfirmed, as the native engine refuses them', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const control = join(dir, 'control.db')
  healthyWithWal(control)
  const walVersion = join(dir, 'wal-version.db') // valid WAL header and frames, format version 3007001
  healthyWithWal(walVersion)
  rewriteWal(`${walVersion}-wal`, h => h.writeUInt32BE(3007001, 4))
  const readVersion = join(dir, 'read-version.db') // main header read version 3
  healthy(readVersion)
  patchByte(readVersion, 19, 3)
  const writeVersion = join(dir, 'write-version.db') // main header write version 3
  healthy(writeVersion)
  patchByte(writeVersion, 18, 3)
  const cases = [
    [control, [true, 'ok', undefined], 'writable'],
    [walVersion, [false, 'unconfirmed', 'wal-format-version'], 'refused:14'],
    [readVersion, [false, 'unconfirmed', 'main-format-version'], 'refused:26'],
    [writeVersion, [false, 'unconfirmed', 'main-format-version'], 'read-only:8'],
  ]
  const observed = cases.map(([path]) => {
    const before = files(path)
    const r = admitDatabase(path)
    return [[r.admitted, r.state, r.code], sameFiles(files(path), before), nativeView(path, dir)]
  })
  assert.deepEqual(observed, cases.map(([, expected, native]) => [expected, true, native]), 'admission, files unchanged, native engine view')
})
function sameFiles(a, b) { return JSON.stringify(a) === JSON.stringify(b) }
/** A WAL's frames in file order: page number, commit field (database size in pages, 0 = not a commit frame), page data offset. */
function walFrames(wal) {
  const pageSize = wal.readUInt32BE(8)
  const frames = []
  for (let off = 32; off + 24 + pageSize <= wal.length; off += 24 + pageSize) frames.push({ pgno: wal.readUInt32BE(off), commit: wal.readUInt32BE(off + 4), data: off + 24 })
  return frames
}
/** A healthy database whose WAL holds a committed transaction that wrote page one (a schema change writes it). */
function healthyWithWalPageOne(path) {
  const src = `${path}.src`
  healthy(src)
  const live = new DatabaseSync(src)
  live.exec('CREATE TABLE page_one_probe (a)')
  for (const s of ['', '-wal', '-shm']) copyFileSync(src + s, path + s)
  live.close()
  const frames = walFrames(readFileSync(`${path}-wal`))
  assert.ok(frames.some(f => f.pgno === 1) && frames.at(-1).commit > 0, 'fixture: a committed WAL transaction holds page one')
}
/** Append one more frame of page one (its last WAL version with `edit` applied), as a commit frame or not. */
function appendPageOneFrame(walPath, edit, committed) {
  const wal = readFileSync(walPath)
  const pageSize = wal.readUInt32BE(8)
  const frames = walFrames(wal)
  const last = frames.filter(f => f.pgno === 1).at(-1)
  const page = Buffer.from(wal.subarray(last.data, last.data + pageSize))
  edit(page)
  const head = Buffer.alloc(24)
  head.writeUInt32BE(1, 0)
  head.writeUInt32BE(committed ? frames.at(-1).commit : 0, 4)
  wal.copy(head, 8, 16, 24) // the WAL header's salts
  writeFileSync(walPath, Buffer.concat([wal, head, page]))
  rewriteWal(walPath, () => {}) // the checksum chain continues through the new frame
}

test('R3-02 (R2-07): the format of the effective page one, including one a committed WAL frame supplies, is checked before conversion; admission matches the native engine', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const make = (name, edit) => { const p = join(dir, `${name}.db`); healthyWithWalPageOne(p); edit(p); return p }
  const pageOneFrames = edit => p => rewriteWal(`${p}-wal`, w => { for (const f of walFrames(w)) if (f.pgno === 1) edit(w, f.data) })
  const unsupported = pg => { pg[18] = 3; pg[19] = 3 }
  const cases = [
    // control: the committed WAL page one has supported versions
    [make('supported', () => {}), [true, 'ok', undefined], 'writable'],
    // the committed WAL page one has read version 3 / write version 3; the main file's header is supported
    [make('wal-read-version', pageOneFrames((w, o) => { w[o + 19] = 3 })), [false, 'unconfirmed', 'main-format-version'], 'refused:26'],
    [make('wal-write-version', pageOneFrames((w, o) => { w[o + 18] = 3 })), [false, 'unconfirmed', 'main-format-version'], 'read-only:8'],
    // control: the main file's header has read version 3, but SQLite reads page one from the committed WAL frame
    [make('main-header-superseded', p => patchByte(p, 19, 3)), [true, 'ok', undefined], 'writable'],
    // control: an uncommitted WAL frame of page one with versions 3 is not read (as in SQLite's WAL recovery)
    [make('uncommitted-page-one', p => appendPageOneFrame(`${p}-wal`, unsupported, false)), [true, 'ok', undefined], 'writable'],
    // the same frame as a commit frame
    [make('committed-page-one', p => appendPageOneFrame(`${p}-wal`, unsupported, true)), [false, 'unconfirmed', 'main-format-version'], 'refused:26'],
  ]
  const observed = cases.map(([path]) => {
    const before = files(path)
    const r = admitDatabase(path)
    return [[r.admitted, r.state, r.code], sameFiles(files(path), before), nativeView(path, dir)]
  })
  assert.deepEqual(observed, cases.map(([, expected, native]) => [expected, true, native]), 'admission, files unchanged, native engine view')
})

/** Run `fn` with node:fs `name` replaced by `fake(original, ...args)` (seen by the code under test through its named imports). */
function withFs(name, fake, fn) {
  const original = fs[name]
  fs[name] = (...args) => fake(original, ...args)
  syncBuiltinESMExports()
  try { return fn() } finally { fs[name] = original; syncBuiltinESMExports() }
}
const osError = code => Object.assign(new Error(`${code}: simulated failure at a private path`), { code })
const typedOpenError = (code, wrote) => e => e instanceof DatabaseOpenError && e.code === code && e.wrote === wrote

test('R2-06 (A16): a data directory that cannot be prepared is a typed refusal (directory-failed) with the error code and no path', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'file'), 'x')
  const blocked = join(dir, 'file', 'sub', 'soulworld.db') // a regular file where a directory is needed
  const fresh = join(dir, 'fresh', 'soulworld.db')
  const runs = [
    () => openDatabase(blocked),
    () => withFs('mkdirSync', () => { throw osError('EACCES') }, () => openDatabase(fresh)),
    () => withFs('mkdirSync', () => { throw osError('EACCES') }, () => openDatabase(fresh, { admission: admitDatabase(fresh) })),
  ]
  for (const run of runs) {
    assert.throws(run, e => typedOpenError('directory-failed', false)(e) && !e.message.includes(dir) && e.message.includes('(E'))
  }
  assert.equal(existsSync(join(dir, 'fresh')), false)
})

test('R2-06 (A16, entry): a new database file that cannot be closed after its exclusive creation is an open refusal (create-failed), not an exception', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const created = new Set()
  const s = withFs('openSync', (orig, ...a) => { const fd = orig(...a); if (a[1] === 'wx') created.add(fd); return fd },
    () => withFs('closeSync', (orig, fd) => { orig(fd); if (created.has(fd)) throw osError('EIO') }, () => startEntry(dir)))
  assert.deepEqual(s.rt, { restricted: true, state: 'create-failed' })
  assert.ok(s.out.some(l => l.includes('restricted start (open, after admission)') && l.includes('create-failed, at create') && l.includes('a new, empty database file was created (it remains)')), s.out.join(' | '))
  assert.ok(!s.out.some(l => l.includes(dir)), 'no path is reported')
  s.stop()
  assert.equal(statSync(join(dir, 'soulworld.db')).size, 0, 'the new file was created empty and nothing was written to it')
  const again = startEntry(dir) // an empty file is admitted and initialized like a new database
  assert.equal(again.rt.restricted, undefined)
  again.stop()
})

test('R2-06 (A16): a rollback journal, or a WAL beside a missing main file, is refused from streamed identities without reading any file whole', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const withJournal = join(dir, 'j.db')
  healthy(withJournal)
  writeFileSync(`${withJournal}-journal`, Buffer.alloc(64 * 1024, 1))
  const walOnly = join(dir, 'w.db')
  writeFileSync(`${walOnly}-wal`, Buffer.alloc(32 + 24 + 4096, 7))
  for (const [path, state] of [[withJournal, 'journal-present'], [walOnly, 'wal-without-main']]) {
    const { result, touched } = fsTouches(dir, () => admitDatabase(path))
    assert.equal(result.state, state)
    assert.deepEqual(touched.filter(x => x.startsWith('readFileSync')), [], `${state}: no file read whole`)
    // AB-04: the whole read opens a file a second time (after its streamed identity); no file is opened twice here.
    const opens = touched.filter(x => x.startsWith('openSync'))
    assert.equal(new Set(opens).size, opens.length, `${state}: each file opened once, for its streamed identity`)
  }
})

test('R2-06 (A16): an open refusal reports whether the database file may have been written before it', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fail = () => { throw new Error('simulated migration failure') }
  const current = join(dir, 'current.db') // admitted, current schema, WAL mode: the failing extra migration writes nothing
  healthy(current)
  assert.throws(() => openDatabase(current, { admission: admitDatabase(current), migrations: [...MIGRATIONS, fail] }), typedOpenError('migration-failed', false))
  const fresh = join(dir, 'fresh.db') // new: the journal mode switch (and, before R2-01, the first migration) precede the failure
  assert.throws(() => openDatabase(fresh, { admission: admitDatabase(fresh), migrations: [MIGRATIONS[0], fail] }), typedOpenError('migration-failed', true))
})

test('R2-06 (A16): files that change between the streamed decision and the whole read are unconfirmed (a main file emptied beside its WAL is not admitted)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'race.db')
  healthyWithWal(path)
  let changed = false
  let opens = 0
  // AB-04: the whole read is the second open of the main file (the first is its streamed identity).
  const r = withFs('openSync', (orig, p, ...a) => {
    if (!changed && p === path && ++opens === 2) { changed = true; writeFileSync(path, '') } // after the streamed identities, before the whole read
    return orig(p, ...a)
  }, () => admitDatabase(path))
  assert.ok(changed)
  assert.deepEqual([r.admitted, r.state], [false, 'unconfirmed'])
})

test('R2-06 (A16, boundary characterization; SR-11): a file Node.js cannot read whole (over 2 GiB) is refused as too-large with its code (before: unreadable, no explicit size cap)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'large.db')
  healthy(path)
  const tooLarge = Object.assign(new RangeError('File size is greater than 2 GiB (simulated)'), { code: 'ERR_FS_FILE_TOO_LARGE' })
  // AB-04: injected at the whole read, the second open of the main file (after the streamed identity), with or
  // without the bound on that read.
  let opens = 0
  const r = withFs('openSync', (orig, p, ...a) => { if (p === path && ++opens === 2) throw tooLarge; return orig(p, ...a) }, () => admitDatabase(path))
  assert.deepEqual([r.admitted, r.state, r.code, r.stage], [false, 'too-large', 'ERR_FS_FILE_TOO_LARGE', 'read'])
})

const sha = b => createHash('sha256').update(b).digest('hex')
/** R2-02 evidence: presence, size and SHA-256 of the main file and its -wal, -shm and -journal. */
const evidence = path => Object.fromEntries(['', '-wal', '-shm', '-journal'].map(x => {
  if (!existsSync(path + x)) return [x || 'main', null]
  const b = readFileSync(path + x)
  return [x || 'main', { size: b.length, sha256: sha(b) }]
}))
/**
 * What a refusal after the open changed beyond what is allowed: main and committed WAL bytes never change, the journal is
 * not touched, an absent WAL may be created empty, and the -shm (derived index) may be created or rebuilt (the first
 * connection to open a WAL database truncates it and rebuilds it from the WAL) but not removed (a checkpointing last close
 * removes it). [] when within.
 */
function beyondD3(before, after) {
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y)
  const v = []
  if (!same(before.main, after.main)) v.push(after.main === null ? 'main removed' : 'main changed')
  if (!same(before['-journal'], after['-journal'])) v.push('journal changed')
  const [w0, w1] = [before['-wal'], after['-wal']]
  if (!same(w0, w1) && !(w0 === null && w1?.size === 0)) v.push(w1 === null ? 'WAL removed' : w0 === null ? 'WAL created non-empty' : 'WAL changed')
  if (before['-shm'] !== null && after['-shm'] === null) v.push('shm removed')
  return v
}
/**
 * Run `fn` with one of the guard's reads failing: a connection whose first prepared statement is `PRAGMA user_version`
 * (only the read-only guard; the writable connection starts with quick_check) gets an error instead of its `read`-th
 * `PRAGMA user_version` (1: the read when it is opened; 2, R3-05: its read again after the journal mode switch). Patched
 * on the shared prototype, so the code under test sees it (syncBuiltinESMExports does not reach node:sqlite's named exports).
 */
function withGuardReadFailing(fn, read = 1) {
  const proto = DatabaseSync.prototype
  const original = proto.prepare
  const reads = new WeakMap() // connection -> its `PRAGMA user_version` reads so far; -1 if its first statement was another one
  proto.prepare = function (sql, ...rest) {
    const isRead = /^\s*PRAGMA user_version\s*$/i.test(sql)
    if (!reads.has(this)) reads.set(this, isRead ? 0 : -1)
    const n = reads.get(this)
    if (n >= 0 && isRead) {
      reads.set(this, n + 1)
      if (n + 1 === read) throw Object.assign(new Error('simulated: the guard connection could not read'), { errcode: 10 })
    }
    return original.call(this, sql, ...rest)
  }
  try { return fn() } finally { proto.prepare = original }
}

test('R2-02 (A16): refusals after the open change no main or committed WAL bytes (D3), including the migration and schema-version refusals', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fail = () => { throw new Error('simulated migration failure') }
  const cases = [
    ['migration-failed', (p, mark) => { const admission = admitDatabase(p); mark(); return openDatabase(p, { admission, migrations: [...MIGRATIONS, fail] }) }],
    ['too-new', (p, mark) => { const admission = admitDatabase(p); mark(); return openDatabase(p, { admission, migrations: MIGRATIONS.slice(0, -1) }) }],
    ['admission-stale', (p, mark) => { // another writer commits a frame after the open, before the write lock
      const admission = admitDatabase(p)
      return openDatabase(p, { admission, beforeWriteLock: () => {
        const other = new DatabaseSync(p)
        other.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('late', 't', 'late-frame')").run()
        other.close()
        mark()
      } })
    }],
  ]
  const observed = cases.map(([code, run], i) => {
    const p = join(dir, `case${i}.db`)
    healthyWithWal(p)
    let before
    let error
    try { run(p, () => { before = evidence(p) }).close() } catch (e) { error = e }
    return [error?.code, error?.wrote, beyondD3(before, evidence(p))]
  })
  assert.deepEqual(observed, cases.map(([code]) => [code, false, []]))
})

test('R2-02 (A16): if the read-only guard cannot be opened and read, nothing is opened for writing (guard-unavailable) and no file changes', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fail = () => { throw new Error('simulated migration failure') }
  const runs = [
    (p, admission) => openDatabase(p, { admission, migrations: [...MIGRATIONS, fail] }),
    (p, admission) => openDatabase(p, { admission, beforeWriteLock: () => { throw new Error('simulated refusal before the write lock') } }),
  ]
  const observed = runs.map((run, i) => {
    const p = join(dir, `case${i}.db`)
    healthyWithWal(p)
    const admission = admitDatabase(p)
    const before = evidence(p)
    let error
    try { withGuardReadFailing(() => run(p, admission)).close() } catch (e) { error = e }
    return [error?.code, error?.wrote, error?.message.includes(dir), JSON.stringify(evidence(p)) === JSON.stringify(before)]
  })
  assert.deepEqual(observed, runs.map(() => ['guard-unavailable', false, false, true]))
})

test('R2-02 (A16, entry): if the read-only guard cannot read, the start is restricted before any writable open, and no file changes', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  healthyWithWal(path)
  const before = evidence(path)
  const listing = readdirSync(dir).sort()
  const s = withGuardReadFailing(() => startEntry(dir, { formation: { run: true } }))
  s.stop()
  assert.deepEqual(s.rt?.restricted === true ? { restricted: true, state: s.rt.state } : 'started', { restricted: true, state: 'guard-unavailable' })
  assert.ok(s.out.some(l => l.includes('restricted start (open, after admission)') && l.includes('guard-unavailable') && l.includes('nothing was written to the database file')), s.out.join(' | '))
  assert.deepEqual(evidence(path), before)
  assert.deepEqual(readdirSync(dir).sort(), listing)
})

/** A healthy database switched to rollback mode (as a restored copy may be): header bytes 18-19 are 1, no WAL. */
function rollbackMode(path) {
  healthy(path)
  const c = new DatabaseSync(path)
  c.exec('PRAGMA journal_mode = DELETE')
  c.close()
}
/** Read-only view from another connection: [user_version, names of the given tables that exist]. */
function probeView(path, tables) {
  const c = new DatabaseSync(path, { readOnly: true })
  try {
    return [c.prepare('PRAGMA user_version').get().user_version, tables.filter(n => c.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(n) !== undefined)]
  } finally { c.close() }
}
/** Whether another connection can take the write lock now (busy timeout 0). */
function writerBlocked(path) {
  const w = new DatabaseSync(path)
  try { w.exec('BEGIN IMMEDIATE'); return false } catch (e) { if ((e.errcode & 0xff) === 5) return true; throw e } finally { try { w.exec('ROLLBACK') } catch { /* none */ } w.close() }
}
const SWITCH_SQL = /^\s*PRAGMA journal_mode\s*=\s*WAL\s*$/i
/** Run `fn`; right after the first `PRAGMA journal_mode = WAL` executed on any connection, `intrude` runs (the switch interval). */
function withSwitchIntrusion(intrude, fn) {
  const proto = DatabaseSync.prototype
  const original = { exec: proto.exec, prepare: proto.prepare }
  let pending = true
  const after = () => { if (pending) { pending = false; intrude() } }
  proto.exec = function (sql, ...rest) {
    const result = original.exec.call(this, sql, ...rest)
    if (SWITCH_SQL.test(sql)) after()
    return result
  }
  // R3-03: the switch runs as a prepared statement whose returned mode is read; it has run once `get` returns.
  proto.prepare = function (sql, ...rest) {
    const statement = original.prepare.call(this, sql, ...rest)
    if (!SWITCH_SQL.test(sql)) return statement
    const get = statement.get.bind(statement)
    statement.get = (...a) => { const row = get(...a); after(); return row }
    return statement
  }
  try { return fn() } finally { Object.assign(proto, original) }
}

test('R2-01 (A16): the write lock taken by the binding is held through the migrations and the startup step, committed once before openDatabase returns', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'bound.db')
  healthyWithWal(path)
  const n = MIGRATIONS.length
  const tables = ['r201_a', 'r201_b']
  const seen = {}
  const migrations = [...MIGRATIONS, d => d.exec('CREATE TABLE r201_a (x)'), () => { seen.duringMigration = { view: probeView(path, tables), writerBlocked: writerBlocked(path) } }]
  const db = openDatabase(path, { admission: admitDatabase(path), migrations, initialize: d => {
    seen.initialize = { inTransaction: d.isTransaction, view: probeView(path, tables), writerBlocked: writerBlocked(path) }
    d.exec('CREATE TABLE r201_b (x)')
  } })
  try {
    assert.deepEqual(seen, {
      duringMigration: { view: [n, []], writerBlocked: true }, // the earlier migration is not committed on its own
      initialize: { inTransaction: true, view: [n, []], writerBlocked: true },
    })
    assert.equal(db.isTransaction, false, 'returned after the commit')
    assert.deepEqual(probeView(path, tables), [n + 2, tables], 'migrations and startup writes committed together')
  } finally { db.close() }
})

test('R2-01 (A16): transaction() inside an open transaction is a savepoint; an inner failure rolls back only the inner work', () => {
  const db = openDatabase(':memory:')
  try {
    const insert = id => db.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES (?, 't', 'r201')").run(id)
    db.exec('BEGIN IMMEDIATE')
    transaction(db, () => insert('outer-kept'))
    assert.throws(() => transaction(db, () => { insert('inner-dropped'); throw new Error('simulated inner failure') }), /simulated inner failure/)
    assert.equal(db.isTransaction, true, 'the outer transaction stays open')
    db.exec('COMMIT')
    assert.deepEqual(db.prepare("SELECT id FROM maintenance_records WHERE action = 'r201' ORDER BY id").all().map(r => r.id), ['outer-kept'])
  } finally { db.close() }
})

test('R2-01 (A16): a failing startup step rolls back the migrations and its own writes; the original error is thrown and no file changes', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'failing.db')
  healthyWithWal(path)
  const admission = admitDatabase(path)
  const before = evidence(path)
  const failure = new Error('simulated startup step failure')
  let thrown
  try {
    openDatabase(path, { admission, migrations: [...MIGRATIONS, d => d.exec('CREATE TABLE r201_c (x)')], initialize: d => { d.exec('CREATE TABLE r201_d (x)'); throw failure } }).close()
  } catch (e) { thrown = e }
  assert.equal(thrown, failure, 'the original error')
  assert.deepEqual(beyondD3(before, evidence(path)), [])
  assert.deepEqual(probeView(path, ['r201_c', 'r201_d']), [MIGRATIONS.length, []])
})

test('R2-01 (A16): a rollback-mode file is switched to WAL, then re-admitted under the write lock; a change in the switch interval is admission-stale (wrote)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const intruders = {
    'rollback-mode': p => { const c = new DatabaseSync(p); c.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('intruder', 't', 'switch-interval')").run(); c.close() },
    new: p => { const c = new DatabaseSync(p); c.exec('CREATE TABLE intruder (x)'); c.close() },
  }
  const observed = {}
  for (const [kind, intrude] of Object.entries(intruders)) {
    for (const intrusion of [false, true]) {
      const p = join(dir, `${kind}-${intrusion}.db`)
      if (kind === 'rollback-mode') rollbackMode(p)
      const admission = admitDatabase(p)
      let before
      let result
      try {
        const run = () => openDatabase(p, { admission })
        const db = intrusion ? withSwitchIntrusion(() => { intrude(p); before = evidence(p) }, run) : run()
        result = { opened: true, inTransaction: db.isTransaction, mode: db.prepare('PRAGMA journal_mode').get().journal_mode, version: schemaVersion(db) }
        db.close()
      } catch (e) {
        result = { code: e.code, wrote: e.wrote, withinD3: before === undefined ? 'n/a' : beyondD3(before, evidence(p)) }
      }
      observed[`${kind} ${intrusion ? 'with' : 'without'} intrusion`] = result
    }
  }
  const opened = { opened: true, inTransaction: false, mode: 'wal', version: MIGRATIONS.length }
  assert.deepEqual(observed, {
    'rollback-mode without intrusion': opened,
    'rollback-mode with intrusion': { code: 'admission-stale', wrote: true, withinD3: [] },
    'new without intrusion': opened,
    'new with intrusion': { code: 'admission-stale', wrote: true, withinD3: [] },
  })
})

test('R2-01 (A16, entry): a first start whose new database changes in the switch interval starts restricted (admission-stale); no startup step runs', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  const s = withSwitchIntrusion(() => { const c = new DatabaseSync(path); c.exec('CREATE TABLE intruder (x)'); c.close() }, () => startEntry(dir, { formation: { run: true } }))
  s.stop()
  assert.deepEqual(s.rt?.restricted === true ? { restricted: true, state: s.rt.state } : 'started', { restricted: true, state: 'admission-stale' })
  assert.ok(s.out.some(l => l.includes('restricted start (open, after admission)') && l.includes('admission-stale, at switch') && l.includes('a new database file was created and its header switched to WAL journal mode (both remain)')), s.out.join(' | '))
  assert.deepEqual(probeView(path, ['intruder', 'persona_fields']), [0, ['intruder']], 'no migration or startup write landed on the changed file')
})

// ---- R3-03, R3-04, R3-05: one synthetic startup comparison at the entry ----
/** Run `fn` with `rewrite(sql)` run instead of `sql` on every connection (prepare and exec). */
function withSqlRewrite(rewrite, fn) {
  const proto = DatabaseSync.prototype
  const original = { exec: proto.exec, prepare: proto.prepare }
  proto.exec = function (sql, ...rest) { return original.exec.call(this, rewrite(sql), ...rest) }
  proto.prepare = function (sql, ...rest) { return original.prepare.call(this, rewrite(sql), ...rest) }
  try { return fn() } finally { Object.assign(proto, original) }
}
/** Another connection's view (read-only; taken after the file evidence, since its read may create -wal and -shm). */
function peerView(path) {
  const header = [...readFileSync(path).subarray(18, 20)]
  const c = new DatabaseSync(path, { readOnly: true })
  try {
    const value = sql => Object.values(c.prepare(sql).get())[0]
    value('SELECT count(*) FROM sqlite_master') // the first read opens the WAL, if there is one
    const snapshots = value("SELECT count(*) FROM sqlite_master WHERE name = 'persona_snapshots'") ? value('SELECT count(*) FROM persona_snapshots') : null
    return { mode: value('PRAGMA journal_mode'), header, version: value('PRAGMA user_version'), snapshots }
  } finally { c.close() }
}
/**
 * One start of the entry on `dir`, run through `around`. Returns its state, its restricted-start report (null if it
 * started), whether the startup steps ran (PersonaStore.initialize observed), what changed beyond D3 since `ref.last`
 * (the files before the start, or after another connection's change) and whether the files are exactly `ref.last`,
 * and another connection's view afterwards.
 */
function compareStart(dir, ref, around) {
  const path = join(dir, 'soulworld.db')
  const proto = PersonaStore.prototype
  const initialize = proto.initialize
  let startup = false
  proto.initialize = function (...a) { startup = true; return initialize.apply(this, a) }
  let s
  try { s = around(() => startEntry(dir)) } finally { proto.initialize = initialize }
  const restricted = s.rt?.restricted === true
  const after = restricted ? evidence(path) : null
  s.stop()
  const report = s.out.find(l => l.includes('restricted start')) ?? null
  return {
    state: restricted ? s.rt.state : 'ready',
    report: report === null ? null : report.replace('[dsh-soul-world] restricted start (open, after admission): ', ''),
    startup,
    beyondD3: restricted ? beyondD3(ref.last, after) : 'n/a',
    exact: restricted ? JSON.stringify(after) === JSON.stringify(ref.last) : 'n/a',
    peer: peerView(path),
  }
}
/** Run the comparison: one fresh data directory per scenario. @returns {Record<string, object>} */
function startComparison(t, scenarios) {
  const observed = {}
  for (const [name, prepare, around] of scenarios) {
    const dir = tempDir()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'soulworld.db')
    prepare(path)
    const ref = { last: evidence(path) }
    const result = compareStart(dir, ref, around(path, ref))
    observed[name] = { ...result, ...ref.extra, ...ref.after?.() }
  }
  return observed
}
const asIs = () => fn => fn()
/** Another connection switches the database back to rollback mode right after the open's switch (the D3 interval). */
const revertSwitch = (path, ref) => fn => withSwitchIntrusion(() => {
  const c = new DatabaseSync(path)
  c.prepare('SELECT count(*) FROM sqlite_master').get() // opens the WAL the switch announced
  ref.extra = { intruder: c.prepare('PRAGMA journal_mode = DELETE').get().journal_mode }
  c.close()
  ref.last = evidence(path)
}, fn)

test('R3-03 (R2-01, entry comparison): WAL mode is confirmed before the migrations and startup writes; a refused or reverted switch starts restricted, distinct from a completed switch', t => {
  const observed = startComparison(t, [
    ['switch refused (SQLite reports the old mode)', rollbackMode, () => fn => withSqlRewrite(sql => (SWITCH_SQL.test(sql) ? 'PRAGMA journal_mode' : sql), fn)],
    ['switch completed', rollbackMode, asIs],
    ['switch reverted by another connection in the switch interval', rollbackMode, revertSwitch],
  ])
  const rollbackPeer = { mode: 'delete', header: [1, 1], version: MIGRATIONS.length, snapshots: 0 }
  assert.deepEqual(observed, {
    'switch refused (SQLite reports the old mode)': {
      state: 'journal-mode-unconfirmed', report: 'database refused at open (journal-mode-unconfirmed, at switch); nothing was written to the database file; no startup step ran',
      startup: false, beyondD3: [], exact: true, peer: rollbackPeer,
    },
    'switch completed': { state: 'ready', report: null, startup: true, beyondD3: 'n/a', exact: 'n/a', peer: { ...rollbackPeer, mode: 'wal', header: [2, 2], snapshots: 1 } },
    'switch reverted by another connection in the switch interval': {
      state: 'journal-mode-unconfirmed', report: 'database refused at open (journal-mode-unconfirmed, at confirm); the database header was switched to WAL journal mode; no startup step ran',
      startup: false, beyondD3: [], exact: true, peer: rollbackPeer, intruder: 'delete',
    },
  })
})

/** SHA-256 of main file bytes without the header fields a journal mode switch rewrites (as the open's re-admission compares them). */
const switchMasked = bytes => { const b = Buffer.from(bytes); for (const i of [18, 19, 24, 25, 26, 27, 92, 93, 94, 95, 96, 97, 98, 99]) b[i] = 0; return sha(b) }
/**
 * Another connection commits a row whose frames stay in the WAL: a read-only connection holds the WAL open while the
 * writer closes (only the last connection to close checkpoints, and a read-only one does not).
 */
function commitInWal(path) {
  const keeper = new DatabaseSync(path, { readOnly: true })
  keeper.prepare('SELECT count(*) FROM sqlite_master').get()
  const writer = new DatabaseSync(path)
  writer.prepare("INSERT INTO maintenance_records (id, created_at, action) VALUES ('other-writer', 't', 'switch-interval')").run()
  writer.close()
  keeper.close()
}
const otherWriterRows = path => {
  const c = new DatabaseSync(path, { readOnly: true })
  try { return c.prepare("SELECT count(*) AS n FROM maintenance_records WHERE id = 'other-writer'").get().n } finally { c.close() }
}
/**
 * The guard's second read (after the switch) fails. Right after the switch, `intrude` runs and the files are recorded as
 * the last known point; the main file's change since the start is attributed: only the switched header fields, or more.
 */
const guardSecondReadFails = intrude => (path, ref) => {
  const pre = readFileSync(path)
  return fn => withGuardReadFailing(() => withSwitchIntrusion(() => {
    intrude?.(path)
    ref.last = evidence(path)
    const main = readFileSync(path)
    const wal = existsSync(`${path}-wal`) ? readFileSync(`${path}-wal`) : Buffer.alloc(0)
    ref.extra = { atLastKnownPoint: { mainChange: switchMasked(main) === switchMasked(pre) ? 'switch header only' : 'beyond the switch header', header: [...main.subarray(18, 20)], walCommitFrames: wal.length >= 32 ? walFrames(wal).filter(f => f.commit > 0).length : 0 } }
    if (intrude) ref.after = () => ({ otherWriterRows: otherWriterRows(path) })
  }, fn), 2)
}

test('R3-05 (R2-02, entry comparison): if the guard cannot read again after the switch, the files stay as at the last known point, including another writer\'s committed WAL frames; the header switch is attributed separately', t => {
  const observed = startComparison(t, [
    ['guard second read fails', rollbackMode, guardSecondReadFails(null)],
    ['guard second read fails; another writer committed WAL frames in the interval', rollbackMode, guardSecondReadFails(commitInWal)],
  ])
  const refused = {
    state: 'guard-unavailable', report: 'database refused at open (guard-unavailable, at switch); the database header was switched to WAL journal mode; no startup step ran',
    startup: false, beyondD3: [], exact: true,
  }
  const walPeer = { mode: 'wal', header: [2, 2], version: MIGRATIONS.length, snapshots: 0 }
  assert.deepEqual(observed, {
    'guard second read fails': { ...refused, peer: walPeer, atLastKnownPoint: { mainChange: 'switch header only', header: [2, 2], walCommitFrames: 0 } },
    'guard second read fails; another writer committed WAL frames in the interval': {
      ...refused, peer: walPeer, atLastKnownPoint: { mainChange: 'switch header only', header: [2, 2], walCommitFrames: 1 }, otherWriterRows: 1,
    },
  })

  // Controls on raw connections, in the order of the open (the writable connection switches, then another writer commits
  // into the WAL, then the writable connection closes): it has not opened the WAL since the switch, so its close cannot
  // checkpoint; had it read once after the switch (opening the WAL), its close, as the last WAL connection, would have
  // moved the other writer's frames into the main file and removed the WAL and -shm.
  const controls = {}
  for (const readAfterSwitch of [false, true]) {
    const dir = tempDir()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const p = join(dir, 'control.db')
    rollbackMode(p)
    const w = new DatabaseSync(p)
    w.prepare('PRAGMA journal_mode = WAL').get()
    commitInWal(p)
    const last = evidence(p)
    if (readAfterSwitch) w.prepare('SELECT count(*) FROM sqlite_master').get()
    w.close()
    controls[readAfterSwitch ? 'writable connection read after the switch' : 'no read after the switch (the open)'] = beyondD3(last, evidence(p))
  }
  assert.deepEqual(controls, {
    'no read after the switch (the open)': [],
    'writable connection read after the switch': ['main changed', 'WAL removed', 'shm removed'],
  })
})

const nothing = () => {}
/**
 * The open's final commit fails once the startup steps have run (PersonaStore.initialize observed). `ended` false: the
 * transaction stays open (as when SQLite refuses a COMMIT and keeps the transaction, e.g. busy); true: SQLite has ended
 * it first (as when it rolls back by itself after an I/O error during COMMIT).
 */
const commitFails = ended => fn => {
  const proto = DatabaseSync.prototype
  const exec = proto.exec
  const initialize = PersonaStore.prototype.initialize
  let ran = false
  let failed = false
  PersonaStore.prototype.initialize = function (...a) { ran = true; return initialize.apply(this, a) }
  proto.exec = function (sql, ...rest) {
    if (ran && !failed && /^\s*COMMIT\s*$/i.test(sql)) {
      failed = true
      if (ended) exec.call(this, 'ROLLBACK')
      throw Object.assign(new Error('simulated: the final commit failed'), { errcode: ended ? 10 : 5 })
    }
    return exec.call(this, sql, ...rest)
  }
  try { return fn() } finally { proto.exec = exec; PersonaStore.prototype.initialize = initialize }
}
/** A first start: the files right after the open's switch (the file it created, header switched) are the last known point. */
const firstStart = inject => (path, ref) => fn => inject(() => withSwitchIntrusion(() => { ref.last = evidence(path) }, fn))

test('R3-04 (R2-06, entry comparison): a refused open reports what it did: where it stopped, whether the startup steps ran, a proven rollback or an uncertain outcome, and a file it created', t => {
  const observed = startComparison(t, [
    ['first start; the final commit fails, its transaction intact', nothing, firstStart(commitFails(false))],
    ['first start; the final commit fails, SQLite ended the transaction', nothing, firstStart(commitFails(true))],
    ['existing database; the final commit fails, its transaction intact', healthy, () => commitFails(false)],
    ['first start; the guard cannot read the new file', nothing, (path, ref) => { ref.after = () => ({ mainSize: statSync(path).size }); return fn => withGuardReadFailing(fn, 1) }],
  ])
  const ran = "the startup steps ran, but the final commit failed and SQLite rolled back the open's transaction (migrations and startup writes)"
  const created = 'a new database file was created and its header switched to WAL journal mode (both remain)'
  const newWal = { mode: 'wal', header: [2, 2], version: 0, snapshots: null }
  assert.deepEqual(observed, {
    'first start; the final commit fails, its transaction intact': {
      state: 'commit-failed', report: `database refused at open (commit-failed, at commit); ${created}; ${ran}`,
      startup: true, beyondD3: [], exact: false, peer: newWal,
    },
    'first start; the final commit fails, SQLite ended the transaction': {
      state: 'commit-failed',
      report: `database refused at open (commit-failed, at commit); ${created}; the startup steps ran, but the final commit failed and SQLite ended the open's transaction itself, so whether its migrations and startup writes were committed is uncertain`,
      startup: true, beyondD3: [], exact: false, peer: newWal,
    },
    'existing database; the final commit fails, its transaction intact': {
      state: 'commit-failed', report: `database refused at open (commit-failed, at commit); nothing was committed to the database file; ${ran}`,
      startup: true, beyondD3: [], exact: false, peer: { mode: 'wal', header: [2, 2], version: MIGRATIONS.length, snapshots: 0 },
    },
    'first start; the guard cannot read the new file': {
      state: 'guard-unavailable', report: 'database refused at open (guard-unavailable, at guard); a new, empty database file was created (it remains); no startup step ran',
      startup: false, beyondD3: ['main changed'], exact: false, peer: { mode: 'delete', header: [], version: 0, snapshots: null }, mainSize: 0,
    },
  })
})

// ---- A15-a, SR-10, SR-11 and R4-01 (database.js part). Synthetic stores only. ----

/** A healthy store at schema version `version` (the real schema of that version), in rollback journal mode. */
function rollbackStoreAt(path, version) {
  openDatabase(path, { migrations: MIGRATIONS.slice(0, version) }).close()
  const c = new DatabaseSync(path)
  c.exec('PRAGMA journal_mode = DELETE')
  c.close()
}
/** A rollback-mode store whose user_version claims a schema newer than this code. */
function tooNewRollback(path) {
  rollbackMode(path)
  const c = new DatabaseSync(path)
  c.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
  c.close()
}
/** A WAL store whose main file is at this code's version while a committed, unmerged WAL frame sets a newer one. */
function tooNewInWalOnly(path) {
  const src = `${path}.src`
  healthy(src)
  const live = new DatabaseSync(src)
  live.exec('PRAGMA wal_autocheckpoint = 0')
  live.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
  for (const s of ['', '-wal', '-shm']) copyFileSync(src + s, path + s)
  live.close()
}
/** user_version as stamped in the main file's header (bytes 60-63), whatever the WAL says. */
const headerVersion = path => readFileSync(path).readUInt32BE(60)

test('A15-a: a too-new store is refused before anything is written (rollback mode admitted, a newer version only in WAL frames admitted, rollback mode without admission)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const newer = MIGRATIONS.length + 1
  const cases = {
    'rollback mode, admitted': [tooNewRollback, p => openDatabase(p, { admission: admitDatabase(p) })],
    'newer version only in a committed WAL frame, admitted': [tooNewInWalOnly, p => openDatabase(p, { admission: admitDatabase(p) })],
    'rollback mode, without admission': [tooNewRollback, p => openDatabase(p)],
  }
  const observed = {}
  for (const [name, [make, open]] of Object.entries(cases)) {
    const p = join(dir, `case${Object.keys(observed).length}.db`)
    make(p)
    const before = evidence(p)
    let error
    try { open(p).close() } catch (e) { error = e }
    observed[name] = { code: error?.code, phase: error?.phase, wrote: error?.wrote, unchanged: JSON.stringify(evidence(p)) === JSON.stringify(before), mainVersion: headerVersion(p) }
  }
  assert.deepEqual(observed, {
    'rollback mode, admitted': { code: 'too-new', phase: 'admission', wrote: false, unchanged: true, mainVersion: newer },
    'newer version only in a committed WAL frame, admitted': { code: 'too-new', phase: 'admission', wrote: false, unchanged: true, mainVersion: MIGRATIONS.length },
    'rollback mode, without admission': { code: 'too-new', phase: 'guard', wrote: false, unchanged: true, mainVersion: newer },
  })
  // The admission reports the effective version of the bytes it checked: the WAL frame's, not the main header's.
  const q = join(dir, 'effective.db')
  tooNewInWalOnly(q)
  assert.deepEqual([admitDatabase(q).version, headerVersion(q)], [newer, MIGRATIONS.length])
})

test('A15-a (entry): a too-new store starts restricted before anything is written, and no file changes', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  tooNewRollback(path)
  const before = evidence(path)
  const listing = readdirSync(dir).sort()
  const s = startEntry(dir, { formation: { run: true } })
  s.stop()
  assert.deepEqual(s.rt?.restricted === true ? { restricted: true, state: s.rt.state } : 'started', { restricted: true, state: 'too-new' })
  assert.deepEqual(evidence(path), before)
  assert.deepEqual(readdirSync(dir).sort(), listing)
})

/** A separate synthetic node process that holds an exclusive lock on a rollback-mode store for `holdMs` (a script file in the test's temp dir). */
const LOCK_HOLDER = [
  "import { DatabaseSync } from 'node:sqlite'",
  'const [path, holdMs] = process.argv.slice(2)',
  'const db = new DatabaseSync(path)',
  "db.exec('BEGIN EXCLUSIVE')",
  "db.exec('CREATE TABLE lock_probe (x)')",
  "process.stdout.write('locked\\n')",
  "setTimeout(() => { db.exec('ROLLBACK'); db.close(); process.stdout.write('released\\n') }, Number(holdMs))",
].join('\n')
/** Resolves once the holder has the lock; `exited` resolves when it has released it and ended. */
function holdLock(path, holdMs) {
  return new Promise((resolve, reject) => {
    const script = join(dirname(path), 'lock-holder.mjs')
    writeFileSync(script, LOCK_HOLDER)
    const child = spawn(process.execPath, [script, path, String(holdMs)], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const exited = new Promise(r => child.on('exit', code => r({ code, out, err })))
    child.stdout.on('data', d => { out += d; if (out.includes('locked')) resolve({ exited }) })
    child.stderr.on('data', d => { err += d })
    child.on('error', reject)
    exited.then(r => { if (!r.out.includes('locked')) reject(new Error(`the lock holder ended before locking (${r.code}): ${r.err}`)) })
  })
}

test('SR-10: a store locked past the bounded wait is refused as busy (not unreadable, not corrupt) after waiting, and nothing is migrated', async t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  rollbackStoreAt(path, MIGRATIONS.length - 1)
  const before = evidence(path)
  const holder = await holdLock(path, 4000)
  let error
  const started = Date.now()
  try { openDatabase(path, { busyTimeoutMs: 400 }).close() } catch (e) { error = e }
  const waited = Date.now() - started
  const exit = await holder.exited
  assert.equal(exit.code, 0, exit.err)
  assert.deepEqual({ code: error?.code, phase: error?.phase, wrote: error?.wrote, transaction: error?.transaction }, { code: 'busy', phase: 'guard', wrote: false, transaction: 'none' })
  assert.ok(waited >= 350, `the open waited ${waited} ms before refusing`)
  assert.deepEqual(evidence(path), before)
  assert.equal(probeView(path, [])[0], MIGRATIONS.length - 1)
})

test('SR-10: a lock released within the bounded wait only delays the open, which then completes (and migrates); the bound is set on the writable connection too', async t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  rollbackStoreAt(path, MIGRATIONS.length - 1)
  const holder = await holdLock(path, 300)
  const started = Date.now()
  const db = openDatabase(path)
  const waited = Date.now() - started
  try {
    assert.equal(schemaVersion(db), MIGRATIONS.length)
    assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 5000)
  } finally { db.close() }
  const exit = await holder.exited
  assert.equal(exit.code, 0, exit.err)
  assert.ok(waited >= 100, `the open waited ${waited} ms`)
})

/**
 * Rewrite the database size (in pages) of the WAL's last commit frame and recompute that frame's cumulative checksum,
 * so that the WAL stays valid while claiming more pages than it holds.
 */
function claimPages(walPath, pages) {
  const wal = readFileSync(walPath)
  const bigEndian = (wal.readUInt32BE(0) & 1) === 1
  const pageSize = wal.readUInt32BE(8)
  const word = o => (bigEndian ? wal.readUInt32BE(o) : wal.readUInt32LE(o))
  const sum = (start, end, [a, b]) => { for (let o = start; o < end; o += 8) { a = (a + word(o) + b) >>> 0; b = (b + word(o + 4) + a) >>> 0 } return [a, b] }
  const frame = 24 + pageSize
  let last = -1
  for (let off = 32; off + frame <= wal.length; off += frame) if (wal.readUInt32BE(off + 4) !== 0) last = off
  assert.ok(last > 0, 'the WAL has a commit frame')
  const seed = last === 32 ? [wal.readUInt32BE(24), wal.readUInt32BE(28)] : [wal.readUInt32BE(last - frame + 16), wal.readUInt32BE(last - frame + 20)]
  wal.writeUInt32BE(pages, last + 4)
  let s = sum(last, last + 8, seed)
  s = sum(last + 24, last + frame, s)
  wal.writeUInt32BE(s[0], last + 16)
  wal.writeUInt32BE(s[1], last + 20)
  writeFileSync(walPath, wal)
}
const storeBytes = p => statSync(p).size + (existsSync(`${p}-wal`) ? statSync(`${p}-wal`).size : 0)

test('SR-11: the admission refuses by its named limits before reading whole files: size ceiling, memory budget (exact boundary, default margin), and a WAL commit frame claiming more pages than the budget allows', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const p = join(dir, 'healthy.db')
  healthy(p)
  const S = storeBytes(p)
  const state = limits => admitDatabase(p, { limits }).state
  assert.deepEqual([
    state({ maxFileBytes: S - 1 }),
    state({ memoryBudgetBytes: 3 * S, marginBytes: 0 }),
    state({ memoryBudgetBytes: 3 * S - 1, marginBytes: 0 }),
    state({ memoryBudgetBytes: 3 * S + 64 * 1024 * 1024 - 1 }),
    state({ memoryBudgetBytes: 3 * S + 64 * 1024 * 1024 }),
    state({}),
  ], ['too-large', 'ok', 'over-budget', 'over-budget', 'ok', 'ok'])
  const refusal = admitDatabase(p, { limits: { memoryBudgetBytes: 3 * S - 1, marginBytes: 0 } })
  assert.deepEqual([refusal.admitted, refusal.need, refusal.limit], [false, 3 * S, 3 * S - 1])
  // A valid WAL whose last commit frame claims 4096 pages: refused before the image is allocated, and no file changes.
  const q = join(dir, 'claims.db')
  healthyWithWal(q)
  const Sq = storeBytes(q)
  claimPages(`${q}-wal`, 4096)
  const crafted = evidence(q)
  const r = admitDatabase(q, { limits: { memoryBudgetBytes: 3 * Sq + (1 << 20), marginBytes: 0 } })
  assert.deepEqual([r.admitted, r.state, r.stage], [false, 'over-budget', 'image'])
  assert.deepEqual(evidence(q), crafted)
})

test('SR-11: an allocation failure while reading is reported as exhausted (not unreadable); after the journal mode switch a budget refusal keeps its stage and that the header was written', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const p = join(dir, 'a.db')
  healthy(p)
  // AB-04: injected at the whole read, the second open of the main file, with or without the bound on that read.
  let opens = 0
  const r = withFs('openSync', (orig, file, ...a) => { if (file === p && ++opens === 2) throw new RangeError('Array buffer allocation failed'); return orig(file, ...a) }, () => admitDatabase(p))
  assert.deepEqual([r.admitted, r.state, r.code], [false, 'exhausted', 'RangeError'])
  const q = join(dir, 'b.db')
  rollbackMode(q)
  const admission = admitDatabase(q)
  const S = statSync(q).size
  let error
  try { openDatabase(q, { admission, limits: { memoryBudgetBytes: 2 * S - 1, marginBytes: 0 } }).close() } catch (e) { error = e }
  assert.deepEqual({ code: error?.code, phase: error?.phase, wrote: error?.wrote }, { code: 'over-budget', phase: 'switch', wrote: true })
})

/** Every plain ROLLBACK fails (as when the rollback itself hits an I/O error); savepoint rollbacks are unaffected. */
function withRollbackFailing(fn) {
  const proto = DatabaseSync.prototype
  const exec = proto.exec
  proto.exec = function (sql, ...rest) {
    if (/^\s*ROLLBACK\s*$/i.test(sql)) throw Object.assign(new Error('simulated: the rollback failed'), { errcode: 10 })
    return exec.call(this, sql, ...rest)
  }
  try { return fn() } finally { proto.exec = exec }
}

test('R4-01 (database.js): an uncertain outcome states its cause, a failed rollback or a transaction SQLite had ended', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fail = () => { throw new Error('simulated migration failure') }
  const p1 = join(dir, 'a.db')
  healthy(p1)
  let e1
  try { withRollbackFailing(() => openDatabase(p1, { migrations: [...MIGRATIONS, fail] })).close() } catch (e) { e1 = e }
  const p2 = join(dir, 'b.db')
  healthy(p2)
  let e2
  try { commitFails(true)(() => openDatabase(p2, { initialize: d => new PersonaStore(d).initialize() })).close() } catch (e) { e2 = e }
  assert.deepEqual([e1?.code, e1?.transaction, e1?.transactionCause, /SQLite had ended/.test(e1?.message ?? ''), /rollback[^;]*failed/i.test(e1?.message ?? '')],
    ['migration-failed', 'uncertain', 'rollback-failed', false, true])
  assert.deepEqual([e2?.code, e2?.transaction, e2?.transactionCause, /SQLite had ended/.test(e2?.message ?? '')], ['commit-failed', 'uncertain', 'ended-by-sqlite', true])
})

test('R4-01 (database.js): a refusal records the journal mode SQLite last reported during the open (a peer reversed the switch)', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const p = join(dir, 'a.db')
  rollbackMode(p)
  const admission = admitDatabase(p)
  let error
  try {
    withSwitchIntrusion(() => { const c = new DatabaseSync(p); c.exec('PRAGMA journal_mode = DELETE'); c.close() }, () => openDatabase(p, { admission })).close()
  } catch (e) { error = e }
  assert.deepEqual({ code: error?.code, phase: error?.phase, wrote: error?.wrote, observedJournalMode: error?.observedJournalMode },
    { code: 'journal-mode-unconfirmed', phase: 'confirm', wrote: true, observedJournalMode: 'delete' })
})

test('R4-01 (database.js; AB-05): without admission, a file this open creates is created exclusively and reported as created; a file that appears meanwhile is refused as create-raced: nothing is opened, nothing is claimed as created, and the peer file is unchanged', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fail = () => { throw new Error('simulated migration failure') }
  const p = join(dir, 'new.db')
  let e1
  try { openDatabase(p, { migrations: [...MIGRATIONS, fail] }).close() } catch (e) { e1 = e }
  const q = join(dir, 'raced.db')
  const reference = join(dir, 'reference.db')
  const peerBytes = Buffer.from('bytes a peer wrote; not a database this open may touch')
  writeFileSync(reference, peerBytes)
  const original = fs.openSync
  let raced = false
  fs.openSync = (file, flags, ...rest) => {
    if (!raced && file === q && flags === 'wx') { raced = true; writeFileSync(q, peerBytes) }
    return original(file, flags, ...rest)
  }
  syncBuiltinESMExports()
  let e2
  try { openDatabase(q, { migrations: [...MIGRATIONS, fail] }).close() } catch (e) { e2 = e } finally { fs.openSync = original; syncBuiltinESMExports() }
  assert.deepEqual([e1?.code, e1?.created], ['migration-failed', true])
  assert.deepEqual([raced, e2?.code, e2?.created, e2?.phase], [true, 'create-raced', false, 'create'])
  // Peer-file preservation: the same bytes, and no -wal, -shm or -journal (nothing opened it).
  assert.deepEqual(evidence(q), evidence(reference))
})

test('AB-04: the admission reads no more of the main file or WAL than the size it approved, and refuses growth as grew-during-read (a short read stays unconfirmed without that code); the re-admission after the journal mode switch is bound to the admitted size', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const junk = Buffer.alloc(1 << 20, 7)
  const grow = target => orig => { const fd = orig(target, 'a'); try { fs.writeSync(fd, junk) } finally { fs.closeSync(fd) } }
  const shrink = (target, by) => orig => { const fd = orig(target, 'r+'); try { fs.ftruncateSync(fd, fs.fstatSync(fd).size - by) } finally { fs.closeSync(fd) } }
  /** Admit p; just before the second open of target (the whole read, after the streamed identity) run change; count the bytes read through that open. */
  const admitWith = (p, target, change, limits) => {
    let opens = 0
    let watched
    let read = 0
    const r = withFs('openSync', (orig, file, ...a) => {
      if (file === target && ++opens === 2) change(orig)
      const fd = orig(file, ...a)
      if (file === target && opens === 2) watched = fd
      return fd
    }, () => withFs('readSync', (orig, fd, ...a) => { const n = orig(fd, ...a); if (fd === watched) read += n; return n }, () => admitDatabase(p, limits === undefined ? {} : { limits })))
    return { r, read }
  }
  // Main file: the budget admits the approved size only (injected limit); the grown file is not read past it.
  const p = join(dir, 'main.db')
  healthy(p)
  const S = statSync(p).size
  const g = admitWith(p, p, grow(p), { memoryBudgetBytes: 3 * S + (1 << 16), marginBytes: 0 })
  assert.deepEqual([g.r.admitted, g.r.state, g.r.code], [false, 'unconfirmed', 'grew-during-read'])
  assert.ok(g.read <= S + 1, `read ${g.read} bytes of the main file after approving ${S}`)
  // WAL: the same bound.
  const w = join(dir, 'wal.db')
  healthyWithWal(w)
  const W = statSync(`${w}-wal`).size
  const gw = admitWith(w, `${w}-wal`, grow(`${w}-wal`))
  assert.deepEqual([gw.r.admitted, gw.r.state, gw.r.code], [false, 'unconfirmed', 'grew-during-read'])
  assert.ok(gw.read <= W + 1, `read ${gw.read} bytes of the WAL after approving ${W}`)
  // Control: a file that shrank is a short read, refused as unconfirmed without the growth code.
  const sh = join(dir, 'short.db')
  healthy(sh)
  const short = admitWith(sh, sh, shrink(sh, 4096))
  assert.deepEqual([short.r.admitted, short.r.state, short.r.code], [false, 'unconfirmed', undefined])
  // After the journal mode switch: a main file larger than admitted is stale without being read again.
  const q = join(dir, 'switch.db')
  rollbackMode(q)
  const admission = admitDatabase(q)
  let error
  try {
    withSwitchIntrusion(() => { const fd = fs.openSync(q, 'a'); try { fs.writeSync(fd, junk) } finally { fs.closeSync(fd) } }, () => openDatabase(q, { admission })).close()
  } catch (e) { error = e }
  assert.deepEqual({ code: error?.code, phase: error?.phase, wrote: error?.wrote, grew: /grew/.test(error?.message ?? '') },
    { code: 'admission-stale', phase: 'switch', wrote: true, grew: true })
})
