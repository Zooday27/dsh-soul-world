import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { apply, runtimes } from '../src/index.js'
import { PersonaStore } from '../src/persona/store.js'
import { LAYERS } from '../src/persona/catalog.js'
import { MaintenanceModule, MaintenanceError } from '../src/maintenance/maintenance.js'

function setup() {
  const db = openDatabase(':memory:')
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 0, 0, n++)), newId: () => `id-${n++}` }
  const store = new PersonaStore(db, opts)
  store.initialize()
  const m = new MaintenanceModule(db, opts)
  return { db, store, m }
}
const ctx = { reason: 'test', source: 'test:run' }
const evo = { reason: 'repeated experience', source: 'evolution:test', relatedExperience: 'event-1', confidence: 0.8 }
const rejects = (fn, code) => assert.throws(fn, e => e instanceof MaintenanceError && e.code === code)

test('a clean personality produces no findings', () => {
  const { store, m } = setup()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['astronomy'], evo)
  m.snapshot('baseline')
  assert.deepEqual(m.runChecks(), [])
})

test('direct database edits are detected as tampering and restored with full audit (EVO-010, EVO-014, SYS-019)', () => {
  const { db, store, m } = setup()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['astronomy'], evo)
  const snap = m.snapshot('known good')
  db.prepare("UPDATE persona_fields SET value_json = '\"CORRUPTED\"' WHERE layer = 'core_identity' AND field = 'name'").run()
  const findings = m.runChecks()
  assert.equal(findings.length, 1)
  assert.equal(findings[0].category, 'malicious_tampering')
  assert.equal(findings[0].check, 'persona_change_consistency')
  assert.equal(m.runChecks().length, 0, 'open findings are not duplicated')
  const changed = m.restore(snap, { findingId: findings[0].id, detail: 'tamper test' })
  assert.equal(changed, 1)
  assert.equal(store.read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name')
  assert.equal(store.read()[LAYERS.EVOLVABLE_TRAITS].interests.value[0], 'astronomy')
  const restoreChanges = store.listChanges().filter(c => c.kind === 'maintenance_restore')
  assert.equal(restoreChanges.length, 1)
  assert.match(restoreChanges[0].reason, /malicious_tampering/)
  const audit = m.audit()
  assert.ok(audit.records.some(r => r.action === 'persona_restore' && r.cause === 'malicious_tampering'))
  assert.equal(audit.findings[0].status, 'restored')
  assert.deepEqual(m.runChecks(), [], 'restored state is consistent with the change log')
})

test('restore removes fields that did not exist in the snapshot, with change records', () => {
  const { db, store, m } = setup()
  const snap = m.snapshot('empty')
  db.prepare("INSERT INTO persona_fields (layer, field, value_json, status, formed_at, updated_at) VALUES ('long_term_cognition', 'injected', '\"x\"', 'formed', 'z', 'z')").run()
  const [f] = m.runChecks()
  assert.equal(f.detail.problem, 'formed-without-change-record')
  assert.equal(m.restore(snap, { findingId: f.id }), 1)
  assert.equal(store.read()[LAYERS.LONG_TERM_COGNITION], undefined)
})

test('system faults are detected: missing catalogue rows, broken invariants, corrupted snapshots', () => {
  const { db, m } = setup()
  const snap = m.snapshot('good')
  db.prepare("DELETE FROM persona_fields WHERE layer = 'core_identity' AND field = 'age'").run()
  db.prepare("UPDATE persona_fields SET status = 'formed' WHERE layer = 'core_identity' AND field = 'gender'").run()
  db.prepare("UPDATE persona_snapshots SET data_json = '[]' WHERE id = ?").run(snap)
  const checks = m.runChecks().map(f => `${f.category}:${f.check}`)
  assert.ok(checks.includes('system_fault:persona_catalog_complete'))
  assert.ok(checks.includes('system_fault:persona_row_invariants'))
  assert.ok(checks.includes('system_fault:snapshot_integrity'))
  assert.equal(m.lastValidSnapshot(), null, 'a snapshot failing its hash is invalidated')
})

test('evolution change records against core layers are flagged as tampering', () => {
  const { db, m } = setup()
  db.prepare("INSERT INTO persona_changes (id, layer, field, kind, before_json, after_json, reason, source, created_at) VALUES ('x', 'core_identity', 'name', 'evolution', NULL, NULL, 'r', 's', 't')").run()
  assert.ok(m.runChecks().some(f => f.check === 'core_written_by_evolution'))
})

test('no restore without a recorded, open, restorable finding (EVO-015, D-27)', () => {
  const { db, m } = setup()
  const snap = m.snapshot('good')
  rejects(() => m.restore(snap, undefined), 'no-finding')
  rejects(() => m.restore(snap, { findingId: 'nope' }), 'no-finding')
  const flagged = m.flagUnexplained({ note: 'value changed with no cause' })
  rejects(() => m.restore(snap, { findingId: flagged }), 'cause-not-restorable')
  db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'name'").run()
  const [f] = m.runChecks()
  rejects(() => m.restore('missing', { findingId: f.id }), 'snapshot-invalid')
  m.restore(snap, { findingId: f.id })
  rejects(() => m.restore(snap, { findingId: f.id }), 'finding-closed')
})

test('a snapshot taken after the finding cannot be the restore target', () => {
  const { db, m } = setup()
  db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'name'").run()
  const [f] = m.runChecks()
  const late = m.snapshot('after tamper')
  rejects(() => m.restore(late, { findingId: f.id }), 'snapshot-after-finding')
})

test('placeholder defects are found and repaired by removal only, with audit; repair needs the matching finding', () => {
  const { db, store, m } = setup()
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'emotional_expression', ['很少真发火', '开心或难过时的具体表现：null'], evo)
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', '暂无', evo)
  const findings = m.runChecks()
  assert.deepEqual(findings.map(f => f.check), ['persona_placeholder_value', 'persona_placeholder_value'])
  const byField = Object.fromEntries(findings.map(f => [f.detail.field, f.id]))
  rejects(() => m.repairPlaceholders({ findingId: 'nope' }), 'no-finding')
  const changesBefore = store.listChanges().length
  assert.deepEqual(m.repairPlaceholders({ findingId: byField.emotional_expression }), { removed: 1, status: 'formed' })
  assert.deepEqual(store.read()[LAYERS.EVOLVABLE_TRAITS].emotional_expression.value, ['很少真发火'], 'real item kept, nothing added')
  assert.deepEqual(m.repairPlaceholders({ findingId: byField.interests }), { removed: 1, status: 'unknown' })
  rejects(() => m.repairPlaceholders({ findingId: byField.interests }), 'finding-closed')
  const repairs = store.listChanges().slice(changesBefore)
  assert.ok(repairs.every(c => c.kind === 'maintenance_restore' && c.reason.includes('placeholder')))
  assert.equal(m.audit().records.filter(r => r.action === 'placeholder_repair').length, 2)
  assert.deepEqual(m.runChecks(), [], 'state consistent after repair')
  // A tampering finding cannot be used for this repair.
  db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'name'").run()
  const [t] = m.runChecks()
  rejects(() => m.repairPlaceholders({ findingId: t.id }), 'wrong-finding')
})

test('the module exposes no way to supply personality values (permission boundary)', () => {
  const { m } = setup()
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(m)).filter(x => x !== 'constructor').sort()
  // snapshotIfClean (A05/A06) takes only a reason; it adds no way to supply values.
  assert.deepEqual(methods, ['audit', 'flagUnexplained', 'lastValidSnapshot', 'repairPlaceholders', 'restore', 'runChecks', 'snapshot', 'snapshotIfClean'])
})

test('A05/A06 rule: snapshotIfClean snapshots only while no finding is open (including one just recorded); a skip is recorded', () => {
  const { db, store, m } = setup()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  const id = m.snapshotIfClean('clean')
  assert.ok(id)
  assert.equal(m.lastValidSnapshot().id, id)
  db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'gender'").run()
  assert.equal(m.runChecks().length, 1)
  assert.equal(m.snapshotIfClean('after tamper'), null)
  assert.equal(m.runChecks().length, 0, 'the finding is still open, just not returned again')
  assert.equal(m.snapshotIfClean('later'), null, 'decided by open findings in the database, not by what runChecks returned')
  const skips = db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'snapshot_skipped' ORDER BY rowid").all().map(r => JSON.parse(r.detail_json))
  assert.deepEqual(skips, [{ reason: 'after tamper', openFindings: 1 }, { reason: 'later', openFindings: 1 }])
  assert.equal(db.prepare('SELECT count(*) AS n FROM persona_snapshots').get().n, 1, 'nothing captured while the finding is open')
  // Once the finding is handled (here: restored), snapshots resume; a flagged (unexplained) change does not block them.
  const f = db.prepare("SELECT id FROM maintenance_findings WHERE status = 'open'").get()
  m.restore(id, { findingId: f.id })
  m.flagUnexplained({ note: 'flag only' })
  assert.ok(m.snapshotIfClean('after restore'))
  rejects(() => m.snapshotIfClean(' '), 'missing-reason')
})

/**
 * Start the plugin entry in-process with a synthetic context: no DSH host, no model call
 * (the fake llm throws if used), no backup operation (so no DPAPI).
 * @param {string} dataDir
 */
function startEntry(dataDir) {
  const disposers = []
  const ctx = { llm: { listProviders: () => [], stream() { throw new Error('no model call expected') } }, effect: fn => { disposers.push(fn()) } }
  apply(ctx, { dataDir })
  return { rt: runtimes.get(ctx), stop: () => { for (const d of disposers.splice(0)) d?.() } }
}

test('A05 (entry): the startup baseline is built only while no finding is open in the database', t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-a05-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'soulworld.db')
  const q = sql => { const db = openDatabase(dbPath); try { return db.prepare(sql).all() } finally { db.close() } }
  const validSnapshots = () => q('SELECT id FROM persona_snapshots WHERE valid = 1').length
  const skips = () => q("SELECT detail_json FROM maintenance_records WHERE action = 'snapshot_skipped' ORDER BY rowid").map(r => JSON.parse(r.detail_json))
  const checkRecords = () => q("SELECT id FROM maintenance_records WHERE action = 'checks'").length
  // ③ no finding: the baseline is built.
  startEntry(dir).stop()
  assert.equal(validSnapshots(), 1)
  // Synthetic damage between starts: a field changed outside the store, and the baseline's content altered.
  {
    const db = openDatabase(dbPath)
    db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'name'").run()
    db.prepare("UPDATE persona_snapshots SET data_json = '[]'").run()
    db.close()
  }
  // ④ the baseline is judged invalid at this start; it is not rebuilt from the current state.
  startEntry(dir).stop()
  assert.equal(validSnapshots(), 0)
  assert.deepEqual(skips(), [{ reason: 'startup baseline', openFindings: 2 }])
  assert.equal(checkRecords(), 1)
  // ① the next start: the checks record nothing new (the same findings are still open), and still no baseline.
  startEntry(dir).stop()
  assert.equal(checkRecords(), 1, 'runChecks returned no new finding at this start')
  assert.equal(validSnapshots(), 0)
  assert.equal(skips().length, 2)
  // ② a first start that already finds a problem builds no baseline.
  const dir2 = mkdtempSync(join(tmpdir(), 'soulworld-a05-'))
  t.after(() => rmSync(dir2, { recursive: true, force: true }))
  {
    const db = openDatabase(join(dir2, 'soulworld.db'))
    new PersonaStore(db).initialize()
    db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'name'").run()
    db.close()
  }
  const s = startEntry(dir2)
  assert.equal(s.rt.maintenance.lastValidSnapshot(), null)
  assert.equal(s.rt.db.prepare("SELECT count(*) AS n FROM maintenance_records WHERE action = 'snapshot_skipped'").get().n, 1)
  s.stop()
})

// ---- O-02 (A05): invalidation and its finding are one commit; no automatic replacement without the reason ----
function a05Dir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-o02-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'soulworld.db')
  const q = (sql, ...args) => { const db = openDatabase(dbPath); try { return db.prepare(sql).all(...args) } finally { db.close() } }
  const exec = fn => { const db = openDatabase(dbPath); try { return fn(db) } finally { db.close() } }
  return {
    dir, q, exec,
    validSnapshots: () => q('SELECT id FROM persona_snapshots WHERE valid = 1').map(r => r.id),
    snapshotFindings: () => q("SELECT json_extract(detail_json, '$.snapshotId') AS snapshotId, json_extract(detail_json, '$.problem') AS problem, status FROM maintenance_findings WHERE check_name = 'snapshot_integrity' ORDER BY rowid").map(r => ({ ...r })),
    openFindings: () => q("SELECT check_name FROM maintenance_findings WHERE status = 'open'").map(r => r.check_name),
    invalidWithoutFinding: () => q(`SELECT id FROM persona_snapshots s WHERE valid = 0 AND NOT EXISTS (SELECT 1 FROM maintenance_findings f
      WHERE f.check_name = 'snapshot_integrity' AND json_extract(f.detail_json, '$.snapshotId') = s.id)`).length,
    skips: () => q("SELECT detail_json FROM maintenance_records WHERE action = 'snapshot_skipped' ORDER BY rowid").map(r => JSON.parse(r.detail_json)),
  }
}

test('O-02 (A05, entry): snapshot-only damage invalidates the baseline with its finding; no later start replaces it', t => {
  const d = a05Dir(t)
  startEntry(d.dir).stop()
  const [baseline] = d.validSnapshots()
  assert.ok(baseline)
  d.exec(db => db.prepare("UPDATE persona_snapshots SET data_json = '[]'").run()) // the snapshot only; the personality is unchanged
  startEntry(d.dir).stop()
  assert.deepEqual(d.validSnapshots(), [])
  assert.deepEqual(d.snapshotFindings(), [{ snapshotId: baseline, problem: null, status: 'open' }])
  assert.deepEqual(d.openFindings(), ['snapshot_integrity'], 'no other finding masks it')
  startEntry(d.dir).stop() // the second start
  assert.deepEqual(d.validSnapshots(), [])
  assert.equal(d.snapshotFindings().length, 1)
  assert.deepEqual(d.skips(), [{ reason: 'startup baseline', openFindings: 1 }, { reason: 'startup baseline', openFindings: 1 }])
})

test('O-02 (A05, entry): maintenance interrupted between invalidation and its finding leaves no state that certifies a new baseline', t => {
  const d = a05Dir(t)
  startEntry(d.dir).stop()
  const [baseline] = d.validSnapshots()
  d.exec(db => db.prepare("UPDATE persona_snapshots SET data_json = '[]'").run())
  // The interruption: the finding INSERT for the invalidated snapshot does not commit (test trigger, dropped after).
  d.exec(db => {
    db.exec(`CREATE TRIGGER interrupt_snapshot_finding BEFORE INSERT ON maintenance_findings WHEN NEW.check_name = 'snapshot_integrity'
      BEGIN SELECT RAISE(ABORT, 'simulated interruption'); END`)
    try { assert.throws(() => new MaintenanceModule(db).runChecks(), /simulated interruption/) } finally { db.exec('DROP TRIGGER interrupt_snapshot_finding') }
  })
  const leftInvalid = d.invalidWithoutFinding()
  startEntry(d.dir).stop() // the second start
  assert.deepEqual(d.validSnapshots(), [], 'no new baseline certifies the current state')
  assert.equal(leftInvalid, 0, 'no snapshot was left invalidated without the finding that records why')
  assert.deepEqual(d.snapshotFindings(), [{ snapshotId: baseline, problem: null, status: 'open' }])
  startEntry(d.dir).stop()
  assert.deepEqual(d.validSnapshots(), [])
  assert.equal(d.snapshotFindings().length, 1)
})

test('O-02 (A05): an invalidated snapshot without its finding (left before this fix) is recorded and blocks automatic replacement', t => {
  const d = a05Dir(t)
  startEntry(d.dir).stop()
  const [baseline] = d.validSnapshots()
  d.exec(db => db.prepare("UPDATE persona_snapshots SET valid = 0, data_json = '[]'").run()) // the state an interrupted check left
  // The rule holds on its own, without the checks:
  d.exec(db => {
    const m = new MaintenanceModule(db)
    assert.equal(m.snapshotIfClean('direct'), null)
    assert.deepEqual(JSON.parse(db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'snapshot_skipped'").get().detail_json),
      { reason: 'direct', openFindings: 0, invalidWithoutFinding: 1 })
  })
  startEntry(d.dir).stop() // the next start records the missing reason and builds no baseline
  assert.deepEqual(d.validSnapshots(), [])
  assert.deepEqual(d.snapshotFindings(), [{ snapshotId: baseline, problem: 'invalidated-without-finding', status: 'open' }])
  startEntry(d.dir).stop()
  assert.deepEqual(d.validSnapshots(), [])
  assert.equal(d.snapshotFindings().length, 1, 'recorded once')
})

test('O-02 (A05, entry): control: a clean new database gets one baseline and keeps it', t => {
  const d = a05Dir(t)
  startEntry(d.dir).stop()
  startEntry(d.dir).stop()
  assert.equal(d.validSnapshots().length, 1)
  assert.deepEqual(d.openFindings(), [])
  assert.deepEqual(d.skips(), [])
})

test('R2-03 (D-27): a snapshot_integrity finding, legacy or regular, never authorizes a restore; healthy fields stay, the finding stays open and blocks the baseline; proven damage still restores', () => {
  const { db, store, m } = setup()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['astronomy'], evo)
  const older = m.snapshot('older')
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['astronomy', 'music'], evo) // legitimate, after the older snapshot
  const healthy = JSON.stringify(store.read())
  const restores = () => store.listChanges().filter(c => c.kind === 'maintenance_restore').length
  // legacy: a snapshot left invalidated with no finding recording why
  const second = m.snapshot('second')
  db.prepare('UPDATE persona_snapshots SET valid = 0 WHERE id = ?').run(second)
  const [legacy] = m.runChecks()
  assert.deepEqual([legacy.check, legacy.detail.problem], ['snapshot_integrity', 'invalidated-without-finding'])
  // regular: a snapshot whose data fails its hash
  const third = m.snapshot('third')
  db.prepare("UPDATE persona_snapshots SET data_json = '[]' WHERE id = ?").run(third)
  const [regular] = m.runChecks()
  assert.deepEqual([regular.check, regular.detail.snapshotId], ['snapshot_integrity', third])
  for (const finding of [legacy, regular]) {
    rejects(() => m.restore(older, { findingId: finding.id }), 'cause-not-restorable')
  }
  assert.equal(JSON.stringify(store.read()), healthy, 'healthy fields unchanged (the legitimate later change is kept)')
  assert.equal(restores(), 0)
  assert.deepEqual(db.prepare("SELECT status FROM maintenance_findings WHERE check_name = 'snapshot_integrity' ORDER BY created_at").all().map(r => r.status), ['open', 'open'])
  assert.equal(m.snapshotIfClean('baseline while open'), null, 'still blocks the baseline')
  // positive control: proven persona damage restores from the older snapshot
  db.prepare("UPDATE persona_fields SET value_json = '\"CORRUPTED\"' WHERE layer = 'core_identity' AND field = 'name'").run()
  const [damage] = m.runChecks()
  assert.deepEqual([damage.category, damage.check], ['malicious_tampering', 'persona_change_consistency'])
  assert.ok(m.restore(older, { findingId: damage.id }) >= 1)
  assert.equal(store.read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name')
  assert.equal(restores() >= 1, true)
})
