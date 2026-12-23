import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { openDatabase, migrate, schemaVersion, transaction } from '../src/storage/database.js'
import { MIGRATIONS } from '../src/storage/migrations.js'

test('openDatabase migrates a fresh database to the latest schema (SYS-017)', () => {
  const db = openDatabase(':memory:')
  assert.equal(schemaVersion(db), MIGRATIONS.length)
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(r => r.name)
  for (const t of ['maintenance_records', 'model_calls', 'persona_changes', 'persona_fields', 'persona_snapshots']) {
    assert.ok(tables.includes(t), `missing table ${t}`)
  }
})

test('migrate is idempotent on a current database', () => {
  const db = openDatabase(':memory:')
  assert.equal(migrate(db), MIGRATIONS.length)
  assert.equal(migrate(db), MIGRATIONS.length)
})

test('a database stamped newer than supported is refused, not downgraded', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
  assert.throws(() => migrate(db), /newer than supported/)
  assert.equal(schemaVersion(db), MIGRATIONS.length + 1)
})

test('a failing migration rolls back and leaves the version unchanged', () => {
  const db = new DatabaseSync(':memory:')
  const broken = [d => d.exec('CREATE TABLE ok_table (x INTEGER)'), () => { throw new Error('boom') }]
  assert.throws(() => migrate(db, broken), /boom/)
  assert.equal(schemaVersion(db), 1)
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'ok_table'").get().n, 1)
})

// ---- A15-b: a failed rollback never replaces the original error; BEGIN failures stay separate ----

/** A connection stand-in: records statements and throws the given error for a statement kind (savepoint names stripped). */
function stubConnection({ inTransaction = false, faults = {}, version = 0 } = {}) {
  const calls = []
  return {
    calls,
    isTransaction: inTransaction,
    exec(sql) {
      calls.push(sql)
      const kind = sql.replace(/\s+soulworld_\w+$/, '').replace(/^PRAGMA user_version = \d+$/, 'PRAGMA user_version =')
      if (faults[kind]) throw faults[kind]
      if (kind === 'BEGIN IMMEDIATE') this.isTransaction = true
      if (kind === 'COMMIT' || kind === 'ROLLBACK') this.isTransaction = false
    },
    prepare() { return { get: () => ({ user_version: version }) } },
  }
}
const kinds = calls => calls.map(s => s.replace(/\s+soulworld_\w+$/, ''))

test('A15-b: transaction() keeps the original error when its rollback fails (outer and nested) and attaches the rollback failure', () => {
  const rollback = new Error('rollback failed')
  const original = new Error('work failed')
  assert.throws(() => transaction(stubConnection({ faults: { ROLLBACK: rollback } }), () => { throw original }), e => e === original && e.rollbackError === rollback)
  const nestedOriginal = new Error('nested work failed')
  assert.throws(() => transaction(stubConnection({ inTransaction: true, faults: { 'ROLLBACK TO': rollback } }), () => { throw nestedOriginal }), e => e === nestedOriginal && e.rollbackError === rollback)
  // A thrown primitive cannot carry the rollback failure: both are kept, the original first.
  assert.throws(() => transaction(stubConnection({ faults: { ROLLBACK: rollback } }), () => { throw 'plain' }), e => e instanceof AggregateError && e.errors[0] === 'plain' && e.errors[1] === rollback)
})

test('A15-b: a rollback that succeeds attaches nothing; a transaction SQLite already ended is not rolled back again', () => {
  const ok = stubConnection()
  const err = new Error('work failed')
  assert.throws(() => transaction(ok, () => { throw err }), e => e === err && !('rollbackError' in e))
  const ended = stubConnection()
  const err2 = new Error('ended by SQLite')
  assert.throws(() => transaction(ended, () => { ended.isTransaction = false; throw err2 }), e => e === err2 && !('rollbackError' in e))
  assert.deepEqual([kinds(ok.calls), kinds(ended.calls)], [['BEGIN IMMEDIATE', 'ROLLBACK'], ['BEGIN IMMEDIATE']])
})

test('A15-b: a failing BEGIN or SAVEPOINT propagates its own error; the work does not run and nothing is rolled back', () => {
  const begin = new Error('begin failed')
  const outer = stubConnection({ faults: { 'BEGIN IMMEDIATE': begin } })
  let ran = false
  assert.throws(() => transaction(outer, () => { ran = true }), e => e === begin)
  const savepoint = new Error('savepoint failed')
  const nested = stubConnection({ inTransaction: true, faults: { SAVEPOINT: savepoint } })
  assert.throws(() => transaction(nested, () => { ran = true }), e => e === savepoint)
  assert.deepEqual([ran, kinds(outer.calls), kinds(nested.calls)], [false, ['BEGIN IMMEDIATE'], ['SAVEPOINT']])
})

test("A15-b: migrate() keeps the failing migration's error when the rollback fails (outer and nested) and does not roll back a transaction SQLite ended", () => {
  const rollback = new Error('rollback failed')
  const original = new Error('migration failed')
  assert.throws(() => migrate(stubConnection({ faults: { ROLLBACK: rollback } }), [() => { throw original }]), e => e === original && e.rollbackError === rollback)
  const nestedOriginal = new Error('nested migration failed')
  assert.throws(() => migrate(stubConnection({ inTransaction: true, faults: { 'ROLLBACK TO': rollback } }), [() => { throw nestedOriginal }]), e => e === nestedOriginal && e.rollbackError === rollback)
  const ended = stubConnection()
  const endedOriginal = new Error('SQLite ended it')
  assert.throws(() => migrate(ended, [() => { ended.isTransaction = false; throw endedOriginal }]), e => e === endedOriginal && !('rollbackError' in e))
  assert.deepEqual(kinds(ended.calls), ['BEGIN IMMEDIATE'])
})

test('A15-b: on a real connection a failed transaction rolls back and the error is the original, with nothing attached', () => {
  const db = openDatabase(':memory:')
  db.exec('CREATE TABLE w12 (x)')
  const err = new Error('work failed')
  assert.throws(() => transaction(db, () => { db.exec('INSERT INTO w12 VALUES (1)'); throw err }), e => e === err && !('rollbackError' in e))
  assert.deepEqual([db.prepare('SELECT count(*) AS n FROM w12').get().n, db.isTransaction], [0, false])
  db.close()
})
