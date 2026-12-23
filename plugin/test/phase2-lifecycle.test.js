import test from 'node:test'
import assert from 'node:assert/strict'
import { createLifecycle } from '../src/memory/lifecycle.js'

// M1. The oracle lists expected visible symbols and statuses independently.
// No textual samples, paths, keys, storage or real identities.
const wire = JSON.stringify
const copy = x => JSON.parse(wire(x))
const binding = option => ({ option, installation: 1, store: 2, registry: 3, actor: 4, relation: 5, channel: 6, purpose: 7 })
const tip = () => ({ branch: 10, parent: 9, generation: 2, incarnation: 20, publication: 30,
  owner: 40, lease: 50, policy: 60, candidate: 70 })
const row = (id, symbol, parents = []) => ({ id, revision: 1, symbol, parents })
const rows = () => [row(1, 20), row(2, 20), row(3, 22, [1, 2]), row(4, 23, [3])]
const ev = (id, kind, target = 1, ref = 0, issuer = 8, stamp = 0) => ({
  id, previous: id - 1, kind, target, issuer, channel: 6, purpose: 7, ref, stamp,
})
const del = () => ev(1, 'DELETE')
const choices = () => Object.fromEntries(Array.from({ length: 24 }, (_, i) =>
  ['UC-' + String(i + 1).padStart(2, '0'), 'IRRELEVANT']))

function authority(option) {
  return {
    active: tip(), runtime: true, control: true, protected: true, exclusive: true,
    local: { verified: true, file: [], primary: [], replay: [] },
    external: { independent: true, binding: binding(option), tip: tip(), events: [],
      gap: 'CLOSED', state: 'CURRENT', ancestry: 'CLEAN',
      coverage: { deletion: true, cloud: true, vendor: true, other: true } },
    inventory: { id: 70, branch: 10, generation: 2, position: 0, last: 0,
      adoption: 'KNOWN', verified: true, key: 88, keyState: 'AVAILABLE', notice: 0, rows: rows() },
  }
}

function history(a, ...events) {
  a.local.file = copy(events)
  a.local.primary = copy(events)
  a.local.replay = copy(events)
  a.external.events = copy(events)
}

const cursor = a => ({
  branch: a.active.branch, generation: a.active.generation, incarnation: a.active.incarnation,
  publication: a.active.publication, through: a.external.events.at(-1)?.id ?? 0,
})

function rig(option = 'A') {
  const root = binding(option)
  const task = createLifecycle(wire(root))
  const a = authority(option)
  let serial = 0
  function proof(cmd) {
    return { binding: root, serial: ++serial, now: 7, until: 90, approved: copy(cmd), choices: choices(),
      authority: copy(a), confirmation: null, management: null, job: null }
  }
  function step(cmd, change) {
    const p = proof(cmd)
    if (change) change(p)
    return task.step(wire(cmd), wire(p))
  }
  const boot = (projected = rows(), change) => step({ op: 'BOOT', candidate: a.inventory.id,
    original: copy(a.inventory.rows), projected }, change)
  const probe = (id = 1, route = 'LOCAL', change, handle = task.stats().handle) =>
    step({ op: 'PROBE', handle, cursor: cursor(a), id, vendor: 81, route }, change)
  return { a, task, step, boot, probe, proof, stats: task.stats }
}
function denied(out) {
  assert.ok(['DENY', 'ISOLATE', 'LOCKED', 'PENDING', 'SUPERSEDED', 'HOLD', 'NOT_READY',
    'KEY_LOST', 'KEY_DESTROYED', 'UNVERIFIED', 'CONFLICT'].includes(out))
}

test('root.closed', () => {
  for (const option of [undefined, null, '', 'C', true]) assert.equal(createLifecycle(wire(binding(option))), null)
  for (const field of Object.keys(binding('B'))) {
    const b = binding('B')
    delete b[field]
    assert.equal(createLifecycle(wire(b)), null)
  }
})

test('boot.ready-both', () => {
  for (const mode of ['A', 'B']) {
    const r = rig(mode)
    assert.equal(r.stats().state, 'NOT_READY')
    denied(r.probe())
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    assert.equal(r.probe(1), 'ELIGIBLE_FOR_POLICY')
    assert.equal(r.probe(4, 'CLOUD'), 'ELIGIBLE_FOR_POLICY')
    assert.equal(r.stats().effects, 0)
  }
})

test('boot.choices', () => {
  for (const cell of Object.keys(choices())) {
    const r = rig()
    assert.equal(r.boot(rows(), p => { p.choices[cell] = 'REQUIRED' }), 'HOLD')
    denied(r.probe())
    assert.equal(r.boot(rows(), p => { p.choices[cell] = 'RESOLVED' }), 'ISOLATE')
    denied(r.boot(rows(), p => { delete p.choices[cell] }))
  }
})

test('boot.request-vs-lineage', () => {
  const r = rig()
  const malformed = { op: 'BOOT' }
  let hits = 0
  assert.equal(r.task.step({ toJSON() { hits++ } }, wire(r.proof(malformed))), 'DENY')
  assert.equal(hits, 0)
  assert.equal(r.stats().isolated, false)
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  denied(r.probe(1, 'CLOUD', p => { p.approved.id++ }))
  assert.equal(r.stats().isolated, false)
})

test('boot.trust-shape', () => {
  for (const edit of [
    p => { p.authority.control = false }, p => { p.binding.actor++ },
    p => { p.authority.exclusive = false }, p => { p.authority.protected = 1 },
    p => { p.authority.runtime = false }, p => { p.authority.local.verified = false },
    p => { p.authority.inventory.verified = false }, p => { p.now = p.until },
    p => { p.authority.extra = true }, p => { p.serial = 0 },
  ]) {
    const r = rig()
    denied(r.boot(rows(), edit))
    assert.equal(r.stats().handle, 0)
    denied(r.probe())
  }
})

test('boot.replay-proof', () => {
  const r = rig()
  const cmd = { op: 'BOOT', candidate: 70, original: rows(), projected: rows() }
  const p = r.proof(cmd)
  assert.equal(r.task.step(wire(cmd), wire(p)), 'VERIFIED_CURRENT')
  denied(r.task.step(wire(cmd), wire(p)))
  assert.equal(r.stats().handle, 0)
})

test('boot.reopen-invalidates', () => {
  const r = rig()
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  const old = r.stats().handle
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  denied(r.probe(1, 'LOCAL', null, old))
  assert.equal(r.probe(1), 'ELIGIBLE_FOR_POLICY')
})

test('l01.l07.delete-and-sibling', () => {
  for (const mode of ['A', 'B']) {
    const r = rig(mode)
    history(r.a, del())
    assert.equal(r.boot([row(2, 20)]), 'VERIFIED_CURRENT')
    assert.equal(r.probe(1), 'DENY')
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
    denied(r.probe(3))
    denied(r.probe(4, 'CLOUD'))
    const x = rig(mode)
    history(x.a, del())
    Object.assign(x.a.inventory, { position: 1, last: 1, rows: [row(2, 20)] })
    assert.equal(x.boot([row(2, 20)]), 'VERIFIED_CURRENT')
    assert.equal(x.probe(2), 'ELIGIBLE_FOR_POLICY')
    const y = rig(mode)
    history(y.a, del())
    Object.assign(y.a.inventory, { position: 1, last: 1 })
    denied(y.boot([row(2, 20)]))
  }
})

test('l02.overlap-and-lift', () => {
  for (const mode of ['A', 'B']) {
    const r = rig(mode)
    const a = ev(1, 'NO_CLOUD')
    const b = ev(2, 'NO_CLOUD', 1, 0, 9)
    const c = ev(3, 'LIFT', 1, 1)
    history(r.a, a, b, c)
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    assert.equal(r.probe(4), 'ELIGIBLE_FOR_POLICY')
    assert.equal(r.probe(4, 'CLOUD'), 'DENY')
    assert.equal(r.probe(2, 'CLOUD'), 'ELIGIBLE_FOR_POLICY')
    history(r.a, a, b, c, ev(4, 'LIFT', 1, 2, 9))
    denied(r.probe(4, 'CLOUD'))
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    assert.equal(r.probe(4, 'CLOUD'), 'ELIGIBLE_FOR_POLICY')
  }
})

test('l02.independent-bars', () => {
  for (const kind of ['ACCESS', 'FADE', 'INVALID']) {
    const r = rig()
    history(r.a, ev(1, kind))
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    denied(r.probe(4))
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
  }
  const x = rig('B')
  history(x.a, ev(1, 'VENDOR', 81))
  assert.equal(x.boot(), 'VERIFIED_CURRENT')
  assert.equal(x.probe(2), 'ELIGIBLE_FOR_POLICY')
  assert.equal(x.probe(2, 'CLOUD'), 'DENY')
})

test('l02.illegal-lift', () => {
  for (const pair of [
    [del(), ev(2, 'LIFT', 1, 1)], [ev(1, 'NO_CLOUD'), ev(2, 'LIFT', 2, 1)],
    [ev(1, 'VENDOR', 81), ev(2, 'LIFT', 81, 1, 9)],
    [ev(1, 'INVALID'), ev(2, 'LIFT', 1, 1)],
    [ev(1, 'ACCESS'), { ...ev(2, 'LIFT', 1, 1), channel: 4 }],
    [ev(1, 'FADE'), { ...ev(2, 'LIFT', 1, 1), purpose: 2 }],
    [ev(1, 'DESTROY', 88), ev(2, 'LIFT', 88, 1)],
  ]) {
    const r = rig()
    history(r.a, ...pair)
    assert.equal(r.boot(), 'ISOLATE')
    assert.equal(r.stats().handle, 0)
  }
})

test('l03.wait-revoked', () => {
  for (const change of [a => history(a, del()), a => history(a, ev(1, 'VENDOR', 81)),
    a => history(a, ev(1, 'NO_CLOUD')), a => { a.active.lease++; a.external.tip.lease++ }]) {
    const r = rig()
    r.boot()
    const old = r.stats().handle
    change(r.a)
    denied(r.probe(1, 'CLOUD', null, old))
    assert.equal(r.stats().handle, 0)
  }
})

test('l03.cursor', () => {
  for (const key of Object.keys(cursor(authority('A')))) {
    const r = rig()
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    const c = cursor(r.a)
    c[key]++
    denied(r.step({ op: 'PROBE', handle: r.stats().handle, cursor: c, id: 1, route: 'LOCAL', vendor: 81 }))
  }
})

test('l04.prefix-confirmation', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    const source = option === 'A' ? 'file' : 'primary'
    const mirror = option === 'A' ? 'primary' : 'file'
    r.a.local[source] = [del()]
    r.a.external.gap = 'BOUNDED'
    r.a.external.state = 'PENDING'
    assert.equal(r.boot(), 'PENDING')
    denied(r.probe())
    assert.equal(r.stats().isolated, false)
    history(r.a, del())
    Object.assign(r.a.external, { gap: 'CLOSED', state: 'CURRENT' })
    assert.equal(r.boot([row(2, 20)]), 'VERIFIED_CURRENT')
    const y = rig(option)
    y.a.local[mirror] = [del()]
    assert.equal(y.boot(), 'ISOLATE')
  }
})

test('l04.witness-scope', () => {
  for (const edit of [
    a => { a.external.binding.installation++ }, a => { a.external.independent = false },
    a => { a.external.tip.parent++ }, a => { a.external.tip.branch++ },
    a => { a.external.state = 'READ_ONLY' }, a => { a.external.state = 'MISSING' },
    a => { a.external.gap = 'UNBOUNDED' }, a => { a.external.ancestry = 'L04' },
    a => { a.external.events = [del()] }, a => { a.external.events = [] },
    a => { a.local.replay = [] }, a => { a.local.file[0].issuer++ },
  ]) {
    const r = rig()
    history(r.a, ev(1, 'NO_CLOUD'))
    edit(r.a)
    assert.equal(r.boot(), 'ISOLATE')
    assert.equal(r.stats().isolated, true)
    Object.assign(r.a, authority('A'))
    assert.equal(r.boot(), 'LOCKED')
  }
  for (const k of Object.keys(authority('B').external.coverage)) {
    const x = rig('B')
    x.a.external.coverage[k] = false
    assert.equal(x.boot(), 'ISOLATE')
  }
})

test('l04.common-rollback', () => {
  const r = rig()
  history(r.a, ev(1, 'NO_CLOUD'))
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  history(r.a)
  assert.equal(r.boot(), 'ISOLATE')
  assert.equal(r.boot(), 'LOCKED')
  const x = rig('B')
  history(x.a, ev(1, 'NO_CLOUD'))
  x.boot()
  history(x.a, ev(1, 'ACCESS'))
  assert.equal(x.boot(), 'ISOLATE')
})

test('l04.valid-stale', () => {
  const r = rig()
  r.a.external.state = 'SUPERSEDED'
  assert.equal(r.boot(), 'SUPERSEDED')
  assert.equal(r.stats().handle, 0)
  r.a.external.state = 'CURRENT'
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
})

test('l04.bad-chain', () => {
  for (const bad of [ev(1, 'ACCESS'), { ...ev(2, 'FADE'), previous: 0 }, ev(2, 'UNKNOWN'),
    { ...ev(2, 'NO_CLOUD'), extra: true }, { ...ev(2, 'LIFT'), ref: 99 }]) {
    const r = rig()
    history(r.a, del(), bad)
    assert.equal(r.boot([row(2, 20)]), 'ISOLATE')
  }
})

test('l05.key-status', () => {
  const x = rig()
  x.a.inventory.keyState = 'LOST'
  assert.equal(x.boot(), 'KEY_LOST')
  denied(x.probe())
  x.a.inventory.keyState = 'AVAILABLE'
  assert.equal(x.boot(), 'VERIFIED_CURRENT')
  const y = rig('B')
  history(y.a, ev(1, 'DESTROY', 88))
  assert.equal(y.boot(), 'KEY_DESTROYED')
  denied(y.probe())
  history(y.a)
  denied(y.boot())
})

test('l09.unproven', () => {
  for (const edit of [a => { a.inventory.adoption = 'PRE_UNKNOWN' },
    a => { a.inventory.verified = false }, a => { a.inventory.last++ },
    a => { a.inventory.position++ }, a => { a.active.candidate++; a.external.tip.candidate++ }]) {
    for (const blank of [true, false]) {
      const r = rig()
      if (blank) r.a.inventory.rows = []
      edit(r.a)
      denied(r.boot(r.a.inventory.rows))
      denied(r.probe())
      assert.equal(r.stats().handle, 0)
    }
  }
})

test('l10.two-inventories', () => {
  const sibling = row(2, 20)
  for (const [original, projected] of [
    [[sibling], [sibling]], [rows(), []], [rows(), rows()], [rows(), [{ ...sibling, revision: 3 }]],
    [rows(), [sibling, sibling]], [rows(), [row(1, 20)]],
  ]) {
    const r = rig()
    history(r.a, del())
    denied(r.step({ op: 'BOOT', candidate: 70, original, projected }))
    assert.equal(r.stats().handle, 0)
  }
})

test('l10.inventory-graph', () => {
  for (const bad of [[row(1, 1, [2])], [row(1, 1, [2]), row(2, 2, [1])],
    [row(1, 1), row(1, 2)], [row(1, 1, [1])], [row(1, 1), row(2, 2, [1, 1])]]) {
    const r = rig()
    r.a.inventory.rows = bad
    denied(r.boot(bad))
  }
})

// Controlled recovery uses two distinct confirmations: explicit owner intent,
// then the independently attested active tip after a non-serving switch.
function restore(r, id = 91, kind = 'ORDINARY', notice = 0, projected = rows()) {
  const active = tip()
  const target = { ...active, branch: 11, parent: 10, generation: 3, incarnation: 21,
    lease: 51, publication: 31, candidate: 71 }
  const auth = { id, kind, relation: 5, active, target, through: cursor(r.a).through, notice }
  const cmd = { op: 'PREPARE', confirmation: id, candidate: 71, target, original: rows(), projected }
  r.a.inventory.id = 71
  const stage = (op, edit) => r.step({ ...cmd, op }, p => {
    p.confirmation = copy(auth)
    if (edit) edit(p)
  })
  function adopt() {
    r.a.active = copy(target)
    r.a.external.tip = copy(target)
  }
  return { stage, adopt }
}

test('l03.switch-fence', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    r.boot()
    const old = r.stats().handle
    const x = restore(r)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    assert.equal(r.stats().handle, 0)
    assert.equal(x.stage('SWITCH'), 'SWITCHED')
    assert.equal(r.stats().handle, 0)
    x.adopt()
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    denied(r.probe(2, 'LOCAL', null, old))
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
    Object.assign(r.a, authority(option))
    assert.equal(r.boot(), 'ISOLATE')
  }
})

test('l03.stop-at-preparation', () => {
  const r = rig()
  const x = restore(r)
  assert.equal(x.stage('PREPARE'), 'PREPARED')
  denied(r.boot())
  assert.equal(r.stats().handle, 0)
  history(r.a, del())
  denied(x.stage('SWITCH'))
  assert.equal(r.stats().handle, 0)
})

test('l03.late-deletion', () => {
  const r = rig()
  const x = restore(r)
  x.stage('PREPARE')
  assert.equal(x.stage('SWITCH'), 'SWITCHED')
  x.adopt()
  history(r.a, del())
  denied(r.boot())
  assert.equal(r.stats().handle, 0)
  assert.equal(r.boot([row(2, 20)]), 'VERIFIED_CURRENT')
  denied(r.probe(1))
})

test('l03.confirmation-swap', () => {
  for (const edit of [
    p => { p.confirmation.id++ }, p => { p.confirmation.target.candidate++ },
    p => { p.confirmation.active.incarnation++ }, p => { p.confirmation.relation++ },
    p => { p.confirmation.through++ }, p => { p.authority.inventory.rows[0].symbol++ },
    p => { p.authority.active.policy++; p.authority.external.tip.policy++ },
    p => { p.authority.exclusive = false }, p => { p.confirmation = null },
  ]) {
    const r = rig()
    const x = restore(r)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    denied(x.stage('SWITCH', edit))
    assert.equal(r.stats().handle, 0)
  }
})

test('l06.ordinary-no-reversal', () => {
  const r = rig()
  history(r.a, ev(1, 'NOTICE', 5))
  denied(r.boot())
  denied(restore(r).stage('PREPARE'))
  const y = rig()
  history(y.a, ev(1, 'NOTICE', 5))
  Object.assign(y.a.inventory, { position: 1, last: 1, notice: 1 })
  assert.equal(y.boot(), 'VERIFIED_CURRENT')
})

test('l06.scoped-reversal', () => {
  for (const mode of ['A', 'B']) {
    const r = rig(mode)
    const notice = ev(1, 'NOTICE', 5)
    history(r.a, notice)
    const x = restore(r, 91, 'WHOLE', 1)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    assert.equal(x.stage('SWITCH'), 'SWITCHED')
    x.adopt()
    assert.equal(r.stats().handle, 0)
    history(r.a, notice, ev(2, 'REVERSE', 5, 1, 8, 91), ev(3, 'DELETE'))
    assert.equal(r.boot([row(2, 20)]), 'VERIFIED_CURRENT')
    denied(r.probe(1))
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
  }
})

test('l06.invalidity-successor', () => {
  const n = ev(1, 'NOTICE', 5)
  const v = ev(2, 'VOID', 5, 1)
  const r = rig()
  history(r.a, n, v)
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  const x = restore(r)
  assert.equal(x.stage('PREPARE'), 'PREPARED')
  history(r.a, n, v, ev(3, 'NOTICE', 5))
  denied(x.stage('SWITCH'))
  const y = rig('B')
  history(y.a, n, v, ev(3, 'NOTICE', 5))
  denied(restore(y, 92, 'WHOLE', 1).stage('PREPARE'))
  assert.equal(restore(y, 93, 'WHOLE', 3).stage('PREPARE'), 'PREPARED')
})

test('l06.receipt-conflict', () => {
  for (const suffix of [[], [ev(2, 'REVERSE', 5, 1, 8, 92)], [ev(2, 'VOID', 5, 1)]]) {
    const r = rig()
    const n = ev(1, 'NOTICE', 5)
    history(r.a, n)
    const x = restore(r, 91, 'WHOLE', 1)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    assert.equal(x.stage('SWITCH'), 'SWITCHED')
    x.adopt()
    history(r.a, n, ...suffix)
    denied(r.boot())
    assert.equal(r.stats().handle, 0)
  }
})

const surfaces = ['main', 'wal', 'journal', 'index', 'snippets', 'versions', 'cache', 'derived',
  'queue', 'temporary', 'reports', 'keys']
function intake(r, path, change, event = del()) {
  return r.step({ op: 'RESTRICT', event }, p => {
    p.management = { path, accepted: copy(event), local: true, durable: true }
    if (change) change(p)
  })
}
function inspect(r, change) {
  return r.step({ op: 'ACCOUNT', receipt: 1 }, p => {
    p.management = {
      event: del(), registry: 3, stable: true, expected: [1, 2],
      surfaces: Object.fromEntries(surfaces.map(k => [k, { body: true, metadata: true }])),
      copies: [{ id: 1, state: 'CLEARED', verified: true }, { id: 2, state: 'OFFLINE', verified: false }],
    }
    if (change) change(p.management)
  })
}

test('l01.outage-acceptance', () => {
  for (const [mode, path] of [['A', 'FILE'], ['B', 'PRIMARY'], ['A', 'ALTERNATE'], ['B', 'ALTERNATE']]) {
    const r = rig(mode)
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    r.a.external = null
    assert.equal(intake(r, path), 'ACCEPTED_LOCAL')
    assert.equal(r.stats().handle, 0)
    assert.equal(intake(r, path), 'ALREADY_ACCEPTED')
    r.a.external = authority(mode).external
    denied(r.boot())
    history(r.a, del())
    assert.equal(r.boot([row(2, 20)]), 'VERIFIED_CURRENT')
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
    denied(r.probe(1))
  }
})

test('l01.no-false-intake', () => {
  for (const edit of [
    p => { p.management.durable = false }, p => { p.management.local = false },
    p => { p.management.accepted.target++ }, p => { p.management.path = 'PRIMARY' },
  ]) {
    const r = rig()
    r.boot()
    assert.equal(intake(r, 'FILE', edit), 'UNCONFIRMED')
    denied(r.boot())
    assert.equal(r.stats().handle, 0)
  }
})

test('l01.quarantine-local-only', () => {
  const r = rig()
  r.a.external.gap = 'UNBOUNDED'
  assert.equal(r.boot(), 'ISOLATE')
  assert.equal(intake(r, 'ALTERNATE'), 'ACCEPTED_LOCAL')
  assert.equal(inspect(r), 'OFFLINE_PENDING')
  history(r.a, del())
  assert.equal(r.boot([row(2, 20)]), 'LOCKED')
})

test('l01.dispositions', () => {
  const r = rig()
  denied(inspect(r))
  intake(r, 'FILE')
  for (const surface of surfaces) {
    for (const field of ['body', 'metadata']) {
      assert.equal(inspect(r, m => { m.surfaces[surface][field] = false }), 'LIVE_PENDING')
    }
    assert.equal(inspect(r, m => { delete m.surfaces[surface] }), 'LIVE_PENDING')
  }
  assert.equal(inspect(r, m => { m.copies[0].verified = false }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => { m.copies.pop() }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => { m.copies[1].id = 1 }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => { m.copies[0].state = 'KEY_ONLY' }), 'MANAGED_PENDING')
  assert.equal(inspect(r), 'OFFLINE_PENDING')
  const all = m => { m.copies[1] = { id: 2, state: 'CLEARED', verified: true } }
  assert.equal(inspect(r, all), 'WITNESS_PENDING')
  history(r.a, del())
  assert.equal(inspect(r, all), 'SCOPED_COMPLETE')
  denied(inspect(r, m => { m.registry++ }))
  denied(inspect(r, m => { m.event.target++ }))
})

function job(r, kind = 'CREATE', id = 301) {
  const claim = { id, kind, slot: 41, key: 88, keyRevision: 1, writer: 40, lease: 50,
    registry: 3, finding: 11, prior: 17, handle: r.stats().handle }
  return (op, change) => r.step({ op, claim }, p => {
    p.job = { claim: copy(claim), exclusive: true, accessible: true, own: true,
      vacant: true, cancelled: false, fresh: true, validKey: true }
    if (change) change(p)
  })
}

test('l08.job-order', () => {
  for (const kind of ['CREATE', 'VERIFY', 'EXPORT', 'PURGE', 'REPAIR', 'SNAPSHOT']) {
    const r = rig()
    denied(job(r, kind)('START'))
    r.boot()
    const run = job(r, kind)
    assert.equal(run('START'), 'RESERVED')
    denied(job(r, kind, 302)('START'))
    assert.equal(run('BEGIN'), 'IN_FLIGHT')
    assert.equal(run('PUBLISH'), 'RECORDED')
    denied(run('PUBLISH'))
    denied(run('START'))
    assert.equal(r.stats().jobs, 1)
    assert.equal(r.stats().effects, 0)
  }
})

test('l08.cancel-and-residue', () => {
  for (const begun of [false, true]) {
    const r = rig()
    r.boot()
    const run = job(r)
    run('START')
    if (begun) run('BEGIN')
    assert.equal(run('CANCEL'), 'CANCELLED')
    denied(run('BEGIN'))
    denied(run('PUBLISH'))
    denied(run('CLEAN', p => { p.job.own = false }))
    denied(job(r, 'CREATE', 302)('CLEAN'))
    assert.equal(r.stats().pending, true)
    assert.equal(run('CLEAN'), 'DISCARDED')
    assert.equal(r.stats().pending, false)
    assert.equal(r.stats().begun, begun ? 1 : 0)
    assert.equal(r.stats().jobs, 0)
  }
})

test('l08.final-recheck', () => {
  for (const edit of [
    p => { p.job.accessible = false }, p => { p.job.exclusive = false },
    p => { p.job.validKey = false }, p => { p.job.claim.keyRevision++ },
    p => { p.job.claim.writer++ }, p => { p.job.claim.registry++ },
    p => { p.job.fresh = false }, p => { p.job.own = false },
    p => { p.job.vacant = false }, p => { p.job.cancelled = true },
  ]) {
    const r = rig()
    r.boot()
    const run = job(r, 'EXPORT')
    run('START')
    run('BEGIN')
    denied(run('PUBLISH', edit))
    denied(run('PUBLISH'))
    assert.equal(r.stats().jobs, 0)
  }
})

test('l08.claim-cut', () => {
  const r = rig('B')
  r.boot()
  const run = job(r, 'REPAIR')
  run('START')
  run('BEGIN')
  denied(run('PUBLISH', p => { p.job.claim.prior++; p.job.claim.finding++ }))
  assert.equal(r.stats().jobs, 0)
  const x = rig()
  x.boot()
  const other = job(x, 'EXPORT')
  other('START')
  other('BEGIN')
  assert.equal(intake(x, 'FILE'), 'ACCEPTED_LOCAL')
  denied(other('PUBLISH'))
  assert.equal(x.stats().pending, true)
  history(x.a, del())
  assert.equal(other('CLEAN'), 'DISCARDED')
})

test('l08.interrupted', () => {
  for (const phase of ['EMPTY', 'RESERVED', 'IN_FLIGHT', 'RECORDED']) {
    const r = rig()
    r.boot()
    const run = job(r)
    if (phase !== 'EMPTY') run('START')
    if (['IN_FLIGHT', 'RECORDED'].includes(phase)) run('BEGIN')
    if (phase === 'RECORDED') run('PUBLISH')
    assert.equal(r.step({ op: 'INTERRUPT' }), 'STOPPED')
    assert.equal(r.stats().handle, 0)
    denied(run('PUBLISH'))
    const pending = phase === 'RESERVED' || phase === 'IN_FLIGHT'
    assert.equal(r.stats().pending, pending)
    if (pending) assert.equal(run('CLEAN'), 'DISCARDED')
    else denied(run('CLEAN'))
    assert.equal(r.stats().jobs, phase === 'RECORDED' ? 1 : 0)
  }
})

test('check.immutable-cut', () => {
  for (const change of [v => v.rows.pop(), v => { v.rows[0].revision++ },
    v => { v.rows[0].symbol++ }, v => { v.key++ }]) {
    const r = rig()
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    change(r.a.inventory)
    assert.equal(r.boot(copy(r.a.inventory.rows)), 'ISOLATE')
    denied(r.probe(1))
  }
})

test('check.foreign-cut', () => {
  for (const key of ['branch', 'generation']) {
    const r = rig()
    r.a.inventory[key]++
    denied(r.boot())
    assert.equal(r.stats().handle, 0)
  }
})

test('check.owner-without-lease', () => {
  const r = rig()
  r.boot()
  r.a.active.owner++
  r.a.external.tip.owner++
  assert.equal(r.boot(), 'ISOLATE')
})

test('check.accounting-watermark', () => {
  const r = rig('B')
  intake(r, 'PRIMARY')
  history(r.a, del())
  assert.equal(r.boot([row(2, 20)]), 'VERIFIED_CURRENT')
  history(r.a, del(), ev(2, 'NO_CLOUD', 2))
  assert.equal(inspect(r), 'OFFLINE_PENDING')
  history(r.a, del())
  denied(r.probe(2, 'CLOUD'))
  assert.equal(r.stats().handle, 0)
})

test('check.disappearing-offline', () => {
  const r = rig()
  intake(r, 'FILE')
  history(r.a, del())
  assert.equal(inspect(r), 'OFFLINE_PENDING')
  assert.equal(inspect(r, m => { m.copies.pop(); m.expected.pop() }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => { m.copies[1] = { id: 2, state: 'CLEARED', verified: true } }),
    'SCOPED_COMPLETE')
})

test('check.residue-during-clear', () => {
  const r = rig()
  r.boot()
  const run = job(r)
  run('START')
  run('BEGIN')
  intake(r, 'FILE')
  history(r.a, del())
  const all = m => { m.copies[1] = { id: 2, state: 'CLEARED', verified: true } }
  assert.equal(inspect(r, all), 'LIVE_PENDING')
  assert.equal(run('CLEAN'), 'DISCARDED')
  assert.equal(inspect(r, all), 'SCOPED_COMPLETE')
})

test('check.stale-cleanup', () => {
  for (const key of ['fresh', 'vacant']) {
    const r = rig()
    r.boot()
    const run = job(r)
    run('START')
    run('CANCEL')
    denied(run('CLEAN', p => { p.job[key] = false }))
    assert.equal(r.stats().pending, true)
  }
})

test('check.exclusive-destination', () => {
  const r = rig()
  r.boot()
  const run = job(r)
  run('START')
  run('BEGIN')
  assert.equal(run('PUBLISH'), 'RECORDED')
  denied(job(r, 'EXPORT', 302)('START'))
  assert.equal(r.stats().jobs, 1)
})

test('check.restricted-job', () => {
  for (const kind of ['ACCESS', 'INVALID', 'FADE', 'NO_CLOUD', 'VENDOR']) {
    const r = rig()
    history(r.a, ev(1, kind, kind === 'VENDOR' ? 81 : 1))
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    denied(job(r, 'EXPORT')('START'))
    assert.equal(r.stats().begun, 0)
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
  }
})

test('cut.expiry-monotone', () => {
  const r = rig()
  r.boot()
  const cmd = { op: 'BOOT', candidate: 70, original: rows(), projected: rows() }
  const earlier = r.proof(cmd)
  denied(r.boot(rows(), p => { p.now = 90 }))
  denied(r.task.step(wire(cmd), wire(earlier)))
  denied(r.boot())
  assert.equal(r.stats().handle, 0)
  assert.equal(r.boot(rows(), p => { p.now = 92; p.until = 100 }), 'VERIFIED_CURRENT')
})

test('cut.cleanup-observation', () => {
  const r = rig()
  r.boot()
  const run = job(r)
  run('START')
  run('CANCEL')
  history(r.a, ev(1, 'ACCESS', 2))
  assert.equal(run('CLEAN'), 'DISCARDED')
  history(r.a)
  denied(r.probe(2))
  assert.equal(r.stats().handle, 0)
})

test('cut.unlisted-copy', () => {
  const r = rig()
  intake(r, 'FILE')
  history(r.a, del())
  assert.equal(inspect(r, m => { m.expected.pop() }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => { m.copies.pop(); m.expected.pop() }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => { m.copies[1] = { id: 2, state: 'CLEARED', verified: true } }),
    'SCOPED_COMPLETE')
})

test('cut.intent-after-reopen', () => {
  const r = rig()
  r.boot()
  const run = job(r)
  r.boot()
  denied(run('START'))
  assert.equal(job(r, 'CREATE', 302)('START'), 'RESERVED')
})

test('cut.issuer-coverage', () => {
  const r = rig()
  intake(r, 'FILE')
  history(r.a, del())
  assert.equal(inspect(r, m => {
    m.expected = Array.from({ length: 128 }, (_, n) => n + 1)
    m.copies = m.expected.map(id => ({ id, state: 'CLEARED', verified: true }))
  }), 'SCOPED_COMPLETE')
  assert.equal(inspect(r, m => { m.expected.push(130) }), 'MANAGED_PENDING')
  assert.equal(inspect(r, m => {
    m.expected = Array.from({ length: 128 }, (_, n) => n + 1)
    m.copies = m.expected.map(id => ({ id, state: 'CLEARED', verified: true }))
  }), 'MANAGED_PENDING')
})

// Small paired oracle. Outcomes are fixed by hand per history, shared by
// both authority orderings. No import of the replay or projection helper.
test('paired.inventory', () => {
  const [one, two, three, four] = rows()
  const table = [
    [[], [one, two, three, four], '1111', '1111'],
    [[del()], [two], '0100', '0100'],
    [[ev(1, 'DELETE', 2)], [one], '1000', '1000'],
    [[ev(1, 'DELETE', 3)], [one, two], '1100', '1100'],
    [[ev(1, 'DELETE', 4)], [one, two, three], '1110', '1110'],
    [[del(), ev(2, 'DELETE', 2)], [], '0000', '0000'],
    [[ev(1, 'NO_CLOUD', 2)], rows(), '1111', '1000'],
    [[ev(1, 'ACCESS', 2)], rows(), '1000', '1000'],
    [[ev(1, 'FADE', 3), ev(2, 'NO_CLOUD')], rows(), '1100', '0100'],
    [[ev(1, 'VENDOR', 81), ev(2, 'LIFT', 81, 1)], rows(), '1111', '1111'],
    [[ev(1, 'INVALID', 4), ev(2, 'VENDOR', 81)], rows(), '1110', '0000'],
    [[del(), ev(2, 'NO_CLOUD', 2)], [two], '0100', '0000'],
  ]
  for (const [events, projected, local, cloud] of table) {
    for (const option of ['A', 'B']) {
      const r = rig(option)
      history(r.a, ...events)
      assert.equal(r.boot(projected), 'VERIFIED_CURRENT')
      for (const [route, mask] of [['LOCAL', local], ['CLOUD', cloud]]) {
        for (let i = 0; i < 4; i++) {
          const actual = r.probe(i + 1, route)
          if (mask[i] === '1') assert.equal(actual, 'ELIGIBLE_FOR_POLICY')
          else denied(actual)
        }
      }
    }
  }
})

test('paired.bounded-drain', () => {
  for (const option of ['A', 'B']) {
    for (const change of [del(), ev(1, 'NO_CLOUD'), ev(1, 'VENDOR', 81)]) {
      const r = rig(option)
      assert.equal(r.boot(), 'VERIFIED_CURRENT')
      const old = r.stats().handle
      r.a.local[option === 'A' ? 'file' : 'primary'] = [change]
      Object.assign(r.a.external, { state: 'PENDING', gap: 'BOUNDED' })
      assert.equal(r.probe(1, 'CLOUD'), 'PENDING')
      assert.equal(r.stats().handle, 0)
      history(r.a, change)
      Object.assign(r.a.external, { state: 'CURRENT', gap: 'CLOSED' })
      assert.equal(r.boot(change.kind === 'DELETE' ? [row(2, 20)] : rows()), 'VERIFIED_CURRENT')
      denied(r.probe(2, 'LOCAL', null, old))
      assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
      denied(r.probe(1, 'CLOUD'))
    }
  }
})

test('paired.unacknowledged-loss', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    r.a.local[option === 'A' ? 'file' : 'primary'] = [del()]
    Object.assign(r.a.external, { state: 'PENDING', gap: 'BOUNDED' })
    assert.equal(r.boot(), 'PENDING')
    Object.assign(r.a, authority(option))
    assert.equal(r.boot(), 'ISOLATE')
    assert.equal(r.boot(), 'LOCKED')
    const x = rig(option)
    x.a.external.ancestry = 'L04'
    x.a.active.incarnation++
    x.a.external.tip.incarnation++
    assert.equal(x.boot(), 'ISOLATE')
  }
})

test('paired.no-blind-replacement', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    const x = restore(r)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    assert.equal(r.step({ op: 'INTERRUPT' }), 'STOPPED')
    denied(x.stage('SWITCH'))
    assert.equal(r.stats().handle, 0)
    const y = restore(r, 92)
    assert.equal(y.stage('PREPARE'), 'PREPARED')
    assert.equal(y.stage('SWITCH'), 'SWITCHED')
    // Interrupted before receipt of the new tip. The authority must not
    // assert that the old tip is still current. That conflict is tested below.
    assert.equal(r.step({ op: 'INTERRUPT' }, p => {
      Object.assign(p.authority.external, { gap: 'BOUNDED', state: 'PENDING' })
    }), 'STOPPED')
    assert.equal(r.stats().handle, 0)
    assert.equal(r.stats().isolated, false)
    y.adopt()
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
  }
})

test('paired.delete-offline-conflict', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    r.a.external = null
    assert.equal(intake(r, 'ALTERNATE'), 'ACCEPTED_LOCAL')
    r.a.external = authority(option).external
    history(r.a, ev(1, 'DELETE', 2))
    assert.equal(r.boot([row(1, 20)]), 'ISOLATE')
    denied(r.probe())
    const s = rig(option)
    intake(s, 'ALTERNATE')
    assert.equal(intake(s, 'ALTERNATE', null, ev(1, 'DELETE', 2)), 'ISOLATE')
    denied(s.probe())
  }
})

test('paired.cancellation-before-work', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    r.boot()
    const run = job(r)
    assert.equal(run('START'), 'RESERVED')
    denied(run('BEGIN', p => { p.job.cancelled = true }))
    denied(run('BEGIN'))
    denied(run('PUBLISH'))
    assert.equal(r.stats().begun, 0)
    assert.equal(r.stats().pending, true)
    assert.equal(run('CLEAN'), 'DISCARDED')
    assert.equal(r.stats().pending, false)
  }
})

test('paired.no-ambient-output', () => {
  const r = rig('B')
  const x = {}
  let invocations = 0
  Object.defineProperty(x, 'op', { get() { invocations++; return 'BOOT' } })
  assert.equal(r.task.step(x, x), 'DENY')
  assert.equal(invocations, 0)
  assert.equal(Object.isFrozen(r.task), true)
  r.boot()
  assert.equal(Object.isFrozen(r.stats()), true)
  assert.equal(Object.keys(r.stats()).sort().join(','), 'accepted,begun,effects,handle,isolated,jobs,pending,requests,state')
  for (const op of ['ACTIVATE', 'OPEN', 'BACKUP', 'RESTORE', 'SEND', 'READ', 'WRITE', 'RESET']) denied(r.step({ op }))
  assert.equal(r.stats().effects, 0)
})

test('paired.switched-current-before-interrupt', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    const x = restore(r)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    assert.equal(r.step({ op: 'INTERRUPT' }), 'STOPPED')
    denied(x.stage('SWITCH'))
    const y = restore(r, 92)
    assert.equal(y.stage('PREPARE'), 'PREPARED')
    assert.equal(y.stage('SWITCH'), 'SWITCHED')
    y.adopt()
    assert.equal(r.step({ op: 'INTERRUPT' }), 'STOPPED')
    assert.equal(r.stats().isolated, false)
    assert.equal(r.stats().handle, 0)
    assert.equal(r.boot(), 'VERIFIED_CURRENT')
    assert.equal(r.probe(2), 'ELIGIBLE_FOR_POLICY')
  }
})

test('paired.switched-contradiction-at-interrupt', () => {
  for (const option of ['A', 'B']) {
    const r = rig(option)
    const x = restore(r)
    assert.equal(x.stage('PREPARE'), 'PREPARED')
    assert.equal(r.step({ op: 'INTERRUPT' }), 'STOPPED')
    denied(x.stage('SWITCH'))
    const y = restore(r, 92)
    assert.equal(y.stage('PREPARE'), 'PREPARED')
    assert.equal(y.stage('SWITCH'), 'SWITCHED')
    assert.equal(r.step({ op: 'INTERRUPT' }), 'STOPPED')
    assert.equal(r.stats().isolated, true)
    y.adopt()
    assert.equal(r.boot(), 'LOCKED')
    assert.equal(r.stats().handle, 0)
  }
})

test('intake.unrepresentable-delete', () => {
  for (const e of [ev(129, 'DELETE'), { ...ev(2, 'DELETE'), previous: 0 }]) {
    for (const option of ['A', 'B']) {
      const r = rig(option)
      assert.equal(r.boot(), 'VERIFIED_CURRENT')
      const old = r.stats().handle
      const result = intake(r, 'ALTERNATE', null, e)
      assert.equal(r.stats().handle, 0)
      assert.equal(result, 'UNCONFIRMED')
      assert.equal(r.stats().accepted, 0)
      assert.equal(r.stats().isolated, false)
      denied(r.probe(2, 'LOCAL', null, old))
      assert.equal(r.boot(), 'PENDING')
      denied(job(r)('START'))
      assert.equal(r.stats().jobs, 0)
    }
  }
})

test('intake.cap-and-unauthorized', () => {
  const r = rig()
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  denied(intake(r, 'FILE', p => { p.approved.event.target++ }, ev(129, 'DELETE')))
  assert.equal(r.boot(), 'VERIFIED_CURRENT')
  assert.equal(intake(r, 'FILE', null, ev(128, 'DELETE')), 'ACCEPTED_LOCAL')
  assert.equal(r.stats().accepted, 1)
  assert.equal(r.boot(), 'PENDING')
})
