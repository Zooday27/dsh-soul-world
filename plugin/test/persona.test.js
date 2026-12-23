import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/storage/database.js'
import { PersonaStore, PersonaPermissionError } from '../src/persona/store.js'
import { FIELD_CATALOG, LAYERS } from '../src/persona/catalog.js'

function setup() {
  const db = openDatabase(':memory:')
  let n = 0
  const store = new PersonaStore(db, { clock: () => new Date(Date.UTC(2026, 10, 20, 0, 0, n++)), newId: () => `id-${n++}` })
  store.initialize()
  return { db, store }
}
const ctx = { reason: 'test', source: 'test:run' }
const evo = { reason: 'repeated experience', source: 'evolution:test', relatedExperience: 'event-1', confidence: 0.8 }

function rejects(fn, code) {
  assert.throws(fn, e => e instanceof PersonaPermissionError && e.code === code)
}

test('initialize creates every catalogued field as unknown, idempotently (IDN-015, D-46)', () => {
  const { store } = setup()
  store.initialize()
  const p = store.read()
  for (const [layer, fields] of Object.entries(FIELD_CATALOG)) {
    for (const f of fields) assert.deepEqual(p[layer][f], { value: null, status: 'unknown' })
  }
})

test('formation fills an unknown core field once; a second fill is refused (IDN-018)', () => {
  const { store } = setup()
  const formation = store.formationWriter()
  formation.fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  assert.deepEqual(store.read()[LAYERS.CORE_IDENTITY].name, { value: 'Test Name', status: 'formed' })
  rejects(() => formation.fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Other', ctx), 'field-already-formed')
  assert.equal(store.read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name')
})

test('evolution cannot write core layers (EVO-002, EVO-003, IDN-007)', () => {
  const { store } = setup()
  rejects(() => store.evolutionWriter().apply(LAYERS.CORE_PERSONALITY, 'core_values', ['x'], evo), 'core-layer-protected')
  rejects(() => store.evolutionWriter().apply(LAYERS.CORE_IDENTITY, 'name', 'x', evo), 'core-layer-protected')
})

test('evolution writes evolvable layers and records all change fields (EVO-001, EVO-007)', () => {
  const { store } = setup()
  store.evolutionWriter().apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['astronomy'], evo)
  store.evolutionWriter().apply(LAYERS.LONG_TERM_COGNITION, 'likes_quiet_mornings', true, evo)
  const changes = store.listChanges()
  assert.equal(changes.length, 2)
  const c = changes[0]
  assert.equal(c.kind, 'evolution')
  assert.equal(c.before_json, null)
  assert.equal(c.after_json, JSON.stringify(['astronomy']))
  assert.equal(c.reason, evo.reason)
  assert.equal(c.related_experience, evo.relatedExperience)
  assert.equal(c.source, evo.source)
  assert.equal(c.confidence, 0.8)
  assert.equal(c.revoked, 0)
  assert.ok(c.created_at)
})

test('evolution requires experience and confidence (EVO-006, EVO-007)', () => {
  const { store } = setup()
  const w = store.evolutionWriter()
  rejects(() => w.apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['x'], { ...evo, relatedExperience: '' }), 'missing-experience')
  rejects(() => w.apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['x'], { ...evo, confidence: 2 }), 'invalid-confidence')
  rejects(() => w.apply(LAYERS.EVOLVABLE_TRAITS, 'interests', ['x'], { ...evo, reason: ' ' }), 'missing-provenance')
})

test('temporary behavior is never persisted and unknown fields are refused (EVO-005)', () => {
  const { store } = setup()
  rejects(() => store.formationWriter().fillUnknown(LAYERS.TEMPORARY_BEHAVIOR, 'mood_now', 'x', ctx), 'temporary-not-persisted')
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CURRENT_STATE, 'energy', 1, ctx), 'layer-not-writable')
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'favourite_colour', 'x', ctx), 'unknown-field')
  rejects(() => store.evolutionWriter().apply(LAYERS.LONG_TERM_COGNITION, 'Bad Key!', 1, evo), 'unknown-field')
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', null, ctx), 'empty-value')
})

test('there is no general setter for personality (IDN-016, IDN-017)', () => {
  const { store } = setup()
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(store))
  for (const forbidden of ['set', 'update', 'edit', 'write', 'setField', 'overwrite']) {
    assert.ok(!methods.includes(forbidden), `unexpected method ${forbidden}`)
  }
  assert.deepEqual(Object.keys(store.formationWriter()), ['fillUnknown'])
  assert.deepEqual(Object.keys(store.evolutionWriter()), ['apply'])
  assert.ok(Object.isFrozen(store.formationWriter()))
})

test('the personality store holds no maintenance capability (SYS-019)', () => {
  const { store } = setup()
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(store))
  for (const m of ['maintenanceWriter', 'snapshot', 'restore']) assert.ok(!methods.includes(m), `unexpected method ${m}`)
})

test('F-4: refused writes are audited with reason, writer, source and time — never the refused value (EVO-002)', () => {
  const { db, store } = setup()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', ctx)
  const secretish = 'REFUSED-VALUE-MUST-NOT-BE-STORED'
  rejects(() => store.evolutionWriter().apply(LAYERS.CORE_PERSONALITY, 'core_values', [secretish], { ...evo, source: 'evolution:run-7' }), 'core-layer-protected')
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', secretish, { reason: 'second fill', source: 'formation:run-8' }), 'field-already-formed')
  rejects(() => store.formationWriter().fillUnknown(LAYERS.TEMPORARY_BEHAVIOR, 'mood_now', secretish, ctx), 'temporary-not-persisted')
  const r = store.listRefusals()
  assert.deepEqual(r.map(x => [x.writer, x.layer, x.field, x.code, x.source]), [
    ['evolution', 'core_personality', 'core_values', 'core-layer-protected', 'evolution:run-7'],
    ['formation', 'core_identity', 'name', 'field-already-formed', 'formation:run-8'],
    ['formation', 'temporary_behavior', 'mood_now', 'temporary-not-persisted', 'test:run'],
  ])
  assert.ok(r.every(x => x.created_at && x.reason))
  assert.ok(!JSON.stringify(r).includes(secretish), 'refused value is never recorded')
  assert.ok(!db.prepare("SELECT group_concat(name) AS c FROM pragma_table_info('persona_write_refusals')").get().c.includes('value'), 'the table has no value column')
  assert.equal(store.read()[LAYERS.CORE_IDENTITY].name.value, 'Test Name', 'refusal does not let the value in')
  assert.equal(store.read()[LAYERS.CORE_PERSONALITY].core_values.status, 'unknown')
  assert.equal(store.listChanges().length, 1)
})

test('failed writes leave no partial state', () => {
  const { store } = setup()
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'A', ctx)
  const before = store.listChanges().length
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'B', ctx), 'field-already-formed')
  assert.equal(store.listChanges().length, before)
})

test('A21-a2: a write precondition is checked inside the write transaction; when it fails nothing is written', () => {
  const { db, store } = setup()
  let inTransaction = null
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Late', { ...ctx, precondition: () => { inTransaction = db.isTransaction; return false } }), 'precondition-failed')
  assert.equal(inTransaction, true, 'evaluated inside the write transaction')
  assert.deepEqual(store.read()[LAYERS.CORE_IDENTITY].name, { value: null, status: 'unknown' })
  assert.equal(store.listChanges().length, 0)
  assert.equal(db.prepare("SELECT count(*) AS n FROM persona_write_refusals WHERE code = 'precondition-failed'").get().n, 1, 'kept as a diagnostic')
  // Only `true` passes; a met precondition writes normally.
  rejects(() => store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Late', { ...ctx, precondition: () => /** @type {any} */ (1) }), 'precondition-failed')
  store.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'On time', { ...ctx, precondition: () => true })
  assert.equal(store.read()[LAYERS.CORE_IDENTITY].name.value, 'On time')
})
