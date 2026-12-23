import test from 'node:test'
import assert from 'node:assert/strict'
import { createImport, switchBoundary } from '../src/memory/import-session.js'

const pack = JSON.stringify
const copy = value => JSON.parse(pack(value))
const readers = ['SESSION', 'EXTRACT', 'INDEX', 'CACHE', 'JOB', 'REPORT', 'DRAFT', 'BASELINE']
const yes = (a, b) => assert.equal(pack(a), pack(b))
const scope = {
  batch: 1, report: 2, actor: 3, role: 4, relation: 5, store: 6, branch: 7,
  generation: 8, owner: 9, lease: 10, policy: 11, frontier: 12, classifier: 13,
  admission: 14, parser: 15, adapter: 'SWIF', adapterVersion: 16, expires: 800,
  mode: 'INITIAL', strategy: 'STAGED', origin: 'SYNTHETIC', purpose: 'LOCAL_HISTORY', startup: 'CURRENT',
}
const atom = (start = 0, end = 3, kind = 'ELIGIBLE') => ({
  start, end, kind, quote: 70 + start, readers: ['SESSION', 'EXTRACT', 'INDEX'], noCloud: false,
})
const event = n => ({
  space: 100, key: 100 + n, revision: 1, previous: 0, local: n, seq: n, turn: n,
  speaker: 'ROLE', type: 'CHAT', time: [1000 + n, 'SECOND', 540], gap: false,
  protectedId: 800 + n, map: 500 + n, redaction: 'VERIFIED', widths: [1, 2], spans: [atom()],
})
const claim = n => ({
  at: [n, 0], quote: 70, speaker: 'ROLE', family: n, period: n, context: n,
  kind: 'DIALOGUE', link: 'DIRECT', side: 'FOR', checked: true,
})
const field = (key, count) => ({
  key, version: 2, existing: 0, value: 55, low: true, bounds: 8,
  counter: true, review: 'VERIFIED', derivation: 3,
  samples: Array.from({ length: count }, (_, i) => claim(i + 1)),
})
const review = (n = 2) => ({
  archive: Array.from({ length: n }, (_, i) => event(i + 1)), high: 0, known: [], erased: [],
  fields: [field('FACT', n)], originCheck: 'INDEPENDENT',
  contributions: [
    { dest: 'MEMORY', at: [1, 0], id: 31, value: 32, version: 0, signer: 4, checked: true },
    { dest: 'THEN', at: [2, 0], id: 41, value: 42, version: 0, signer: 4, checked: true },
  ],
})

// Independent hand-built declaration for the two admitted records. No planner import.
function fixture(overrides = {}) {
  const s = { ...scope, ...overrides }
  const basis = review()
  const fill = s.mode === 'INITIAL' ? [['FACT', 2, 55, 'AFFIRMED', false]] : []
  const manifest = {
    sources: [[1, 1, 801, 501, false], [2, 2, 802, 502, false]],
    units: [
      ['EVIDENCE', 1, 0, 0, 3, 70, 'ROLE', false],
      ['EVIDENCE', 2, 0, 0, 3, 70, 'ROLE', false],
      ['MEMORY', 1, 0, 31, 32, 0, 4, false],
      ['THEN', 2, 0, 41, 42, 0, 4, false],
    ],
    timeline: [[1, 0, 'ROLE', [1001, 'SECOND', 540], false], [2, 0, 'ROLE', [1002, 'SECOND', 540], false]],
    coverage: [1, 2].flatMap(id => ['SESSION', 'EXTRACT', 'INDEX'].map(name =>
      [name, s.branch, s.generation + 1, id, 0, 0, 3, false])),
    fill,
  }
  const declaration = { scope: s, basis, manifest }
  const grant = { declaration, approval: 101 }
  const probes = readers.map(reader => [reader, true, true])
  const stage = {
    values: manifest.units, grant, report: 2, ticket: 102, writer: 9,
    lease: 10, target: 6, checker: 20, origin: 21, verdict: 'VERIFIED', operation: 'PRIVATE',
  }
  const checks = { declaration, probes }
  const permissions = { before: [['FACT', 2, 0]], fill, privilege: s.mode === 'INITIAL' ? 'FIRST_FILL' : 'NONE' }
  const publication = {
    grant, ticket: 103, stage: 102, checks, permissions, quiescent: true,
    protected: true, exclusive: true, maintenance: 'CLEAR', ack: 'KNOWN',
  }
  return {
    s, basis, declaration, grant, publication,
    steps: [
      [{ op: 'S0' }, { grant, protected: true, maintenance: 'CLEAR', exclusive: true }],
      [{ op: 'S1', index: 0 }, null],
      [{ op: 'S1', index: 1 }, null],
      [{ op: 'S2', ticket: 102, values: copy(manifest.units) }, stage],
      [{ op: 'S3' }, null], [{ op: 'S4' }, null], [{ op: 'S5' }, checks],
      [{ op: 'S6' }, permissions], [{ op: 'S7', ticket: 103 }, publication],
    ],
  }
}

const cursor = (generation, reader, s = scope) =>
  [s.store, s.branch, generation, s.role, s.relation, s.lease, s.policy, s.frontier, reader]

function trial(f = fixture()) {
  const api = createImport(pack(f.s))
  let serial = 0
  function send(cmd, data = null, patch = {}) {
    const p = {
      scope: f.s, serial: ++serial, now: serial, until: 700, generation: f.s.generation,
      replay: 'CURRENT', restriction: 'CLEAR', exclusive: true, approved: true, op: cmd.op,
      choices: [], data, ...patch,
    }
    return api.run(pack(cmd), pack(p))
  }
  const analyze = (basis = f.basis, patch) => send({ op: 'ANALYZE', archive: basis.archive }, basis, patch)
  const view = (seen = 8, generation = 8, reader = 'SESSION') => {
    const cmd = { op: 'VIEW', handle: cursor(seen, reader, f.s), reader }
    return send(cmd, copy(cmd), { generation })
  }
  const step = i => send(...f.steps[i])
  const bundle = () => send({ op: 'BUNDLE', commands: f.steps.map(row => row[0]) }, f.steps.map(row => row[1]))
  const reach = end => {
    assert.equal(analyze().code, 'PREVIEW')
    for (let i = 0; i < end; i++) assert.equal(step(i).code, i === 8 ? 'PUBLISHED' : 'PRIVATE')
  }
  return { f, api, send, analyze, view, step, reach, bundle }
}
function prepared(n = 1, overrides) {
  const t = trial(fixture(overrides))
  t.reach(n)
  return t
}
function examine(basis, extras) {
  return trial(fixture(extras)).analyze(basis)
}

test('origin.read-only', () => {
  const t = trial()
  assert.equal(t.analyze().code, 'PREVIEW')
  assert.equal(t.view().generation, 8)
  assert.equal(t.view(9).code, 'DENY')
})
test('origin.conflict', () => {
  const b = review()
  b.archive.push({ ...event(2), protectedId: 777 })
  assert.equal(examine(b).code, 'ISOLATE')
})
test('prior.no-evidence', () => {
  const b = review()
  b.fields = [field('ORDINARY', 0)]
  assert.equal(examine(b).report.fields[0].status, 'UNKNOWN')
})
test('prior.no-echo', () => {
  const b = review()
  b.fields[0].samples[1].family = 1
  assert.equal(examine(b).report.fields[0].status, 'POSSIBLE_LOW')
})
test('commit.staged', () => {
  const t = prepared(9)
  assert.equal(t.view(8, 9).code, 'DENY')
  assert.equal(t.view(9, 9).generation, 9)
})
test('commit.bounded', () => {
  const t = prepared(0, { strategy: 'BOUNDED' })
  assert.equal(t.bundle().code, 'PUBLISHED')
})
test('commit.fence', () => {
  const t = prepared(8)
  assert.equal(t.send({ op: 'RESTRICT' }, null, { restriction: 'DELETE' }).isolated, true)
  assert.equal(t.step(8).code, 'ISOLATE')
})
test('commit.supplement', () => {
  const t = prepared(8, { mode: 'SUPPLEMENT' })
  assert.equal(t.step(8).code, 'PUBLISHED')
})

function sourceOnly(count = 2) {
  const b = review(count)
  b.contributions = []
  b.fields = []
  return b
}
function report(b, overrides) {
  const result = examine(b, overrides)
  assert.equal(result.code, 'PREVIEW')
  return result.report
}
function assess(key, count, edit = () => {}) {
  const b = sourceOnly(Math.max(1, count))
  const f = field(key, count)
  edit(f, b)
  b.fields = [f]
  return report(b).fields[0]
}
function refuses(b) {
  const r = examine(b)
  assert.equal(r.code, 'ISOLATE')
  assert.equal(r.report, undefined)
}

test('wire.no-callback', () => {
  let called = false
  const fake = { get batch() { called = true } }
  assert.equal(createImport(fake), null)
  assert.equal(trial().api.run(fake, fake).code, 'ISOLATE')
  assert.equal(called, false)
})
test('wire.unknown-format', () => {
  for (const delta of [
    { origin: 'REAL' }, { origin: 'MIXED' }, { origin: 'UNKNOWN' }, { origin: 'DECLARED' },
    { adapter: 'OTHER' }, { mode: 'MERGE' }, { strategy: null }, { purpose: 'REMOTE' },
    { role: 9 }, { policy: 0 }, { generation: 100000000 }, { parser: 1.1 }, { extra: 1 },
  ]) assert.equal(createImport(pack({ ...scope, ...delta })), null)
})
test('wire.unambiguous', () => {
  for (const raw of ['{', ' ' + pack(scope), pack(scope).replace('"batch":1', '"batch":2,"batch":1'),
    pack(scope).replace('"report":2', '"report":2e400'), '0'.repeat(1048577)]) {
    assert.equal(createImport(raw), null)
  }
})
test('intake.adapters', () => {
  for (const adapter of ['DSH', 'SWIF']) {
    const t = prepared(9, { adapter })
    assert.equal(t.view(9, 9).code, 'SNAPSHOT')
  }
})
test('intake.authenticated', () => {
  const t = trial()
  const wrong = review()
  wrong.archive[0].speaker = 'OWNER'
  assert.equal(t.send({ op: 'ANALYZE', archive: wrong.archive }, t.f.basis).code, 'ISOLATE')
  const b = review()
  b.originCheck = 'SELF'
  refuses(b)
})
test('intake.protected', () => {
  for (const fault of [{ redaction: 'UNKNOWN' }, { raw: 1 }, { widths: [0] }, { map: 0 },
    { label: 'ROLE' }, { instructions: 1 }, { time: [1, 'DAY', 900] }]) {
    const b = review()
    Object.assign(b.archive[1], fault)
    refuses(b)
  }
})
test('intake.unknown-actor-and-legacy', () => {
  const b = sourceOnly(4)
  b.archive[0].speaker = 'UNKNOWN'
  b.archive[1].type = 'LEGACY'
  b.archive[2].type = 'UNKNOWN'
  b.archive[3].spans[0].kind = 'PENDING'
  const p = report(b)
  yes([p.pending, p.admitted], [4, 0])
})
test('intake.permanent', () => {
  const b = sourceOnly(5)
  b.archive[0].speaker = 'MANAGEMENT'
  b.archive[1].type = 'PLATFORM'
  b.archive[2].type = 'CONTROL'
  b.archive[3].spans[0].kind = 'REDACTED'
  b.archive[4].spans[0].kind = 'PERMANENT'
  assert.equal(report(b).rejected, 5)
})
test('intake.j05-both-orders', () => {
  for (const n of [0, 1]) {
    const b = sourceOnly(3)
    b.archive[1].turn = 1
    b.archive[n].type = 'J05'
    b.archive[2].turn = 1
    b.archive[2].space++
    const p = report(b)
    yes([p.admitted, p.rejected], [1, 2])
  }
})
test('intake.withheld-not-returned', () => {
  const b = sourceOnly()
  b.archive[0].spans[0].kind = 'SELF'
  b.archive[1].speaker = 'OWNER'
  b.archive[1].spans[0].kind = 'ATTRIBUTION'
  const p = report(b)
  yes([p.withheld, p.admitted], [2, 0])
})
test('intake.four-switches-and-reversal', () => {
  for (const [a, b, before, after] of [
    [false, false, false, false], [false, true, true, true],
    [true, false, false, false], [true, true, true, false],
  ]) {
    for (const eligible of [true, false]) for (const i6 of [true, false]) {
      const prior = switchBoundary(a, b, false, eligible, i6)
      const active = switchBoundary(a, b, true, eligible, i6)
      assert.equal(prior.history, 'WITHHELD')
      assert.equal(prior.expandedCheck, before)
      assert.equal(active.history, a && eligible && i6 ? 'REVIEW_ONLY' : 'WITHHELD')
      assert.equal(active.expandedCheck, after)
      assert.equal(active.activated, false)
      assert.equal(prior.classification, 'REQUIRED')
    }
  }
  assert.equal(switchBoundary(false, false, true, null, true), 'ISOLATE')
})
test('intake.replay', () => {
  const b = review()
  b.archive.push(event(1))
  const p = report(b)
  yes([p.aliases, p.admitted, p.fields[0].groups], [1, 2, 2])
  const known = sourceOnly()
  known.known = [event(1)]
  known.high = 1
  assert.equal(report(known).aliases, 1)
})
test('intake.distinct-origin', () => {
  const b = sourceOnly()
  Object.assign(b.archive[1], { space: 101, key: 101, protectedId: 801 })
  const p = report(b)
  yes([p.aliases, p.admitted], [0, 2])
})
test('intake.authenticated-revision', () => {
  const b = sourceOnly()
  Object.assign(b.archive[1], { key: 101, previous: 1, revision: 2, turn: 1 })
  const p = report(b)
  yes([p.aliases, p.admitted, p.rejected], [0, 1, 1])
  b.contributions = [review().contributions[0]]
  refuses(b)
})
test('intake.revision-forks', () => {
  for (const fault of [{ key: 101, revision: 2, turn: 1 },
    { key: 101, revision: 2, previous: 1, turn: 1, speaker: 'OWNER' },
    { previous: 1, revision: 2 }, { local: 1 }, { map: 501 }, { seq: 1 }]) {
    const b = sourceOnly()
    Object.assign(b.archive[1], fault)
    refuses(b)
  }
})
test('intake.tombstone', () => {
  const b = sourceOnly()
  b.erased = [[100, 101]]
  refuses(b)
})
test('intake.gap-and-time', () => {
  const b = sourceOnly()
  b.archive[1].seq = 8
  refuses(b)
  b.archive[1].gap = true
  b.archive[0].time = null
  const p = report(b)
  yes([p.undated, p.gaps, p.admitted], [1, 1, 2])
})
test('intake.no-progress-recycling', () => {
  const b = sourceOnly()
  b.high = 2
  refuses(b)
})
test('intake.byte-cuts', () => {
  for (const spans of [[atom(0, 2), atom(2, 3)], [atom(1, 3)], [atom(0, 1)],
    [atom(0, 1), atom(0, 3)], [atom(0, 0), atom()], [atom(0, 4)]]) {
    const b = sourceOnly()
    b.archive[0].spans = spans
    refuses(b)
  }
})
test('intake.hidden-middle', () => {
  const b = sourceOnly(1)
  b.archive[0].widths = [1, 3, 1]
  b.archive[0].spans = [atom(0, 1), atom(1, 4, 'REDACTED'), atom(4, 5)]
  const p = report(b)
  yes([p.admitted, p.rejected], [2, 1])
  b.contributions = [{ ...review().contributions[0], at: [1, 1] }]
  refuses(b)
})
test('intake.no-neighbor', () => {
  const b = review()
  b.archive[0].spans[0].readers = ['INDEX']
  refuses(b)
  b.archive[0].spans[0].readers = ['EXTRACT', 'EXTRACT']
  refuses(b)
})
test('intake.no-fabricated-derived', () => {
  for (const patch of [{ dest: 'RELATION' }, { dest: 'FORMER_SELF' }, { dest: 'PERSONA' },
    { at: [1, 0, 1] }, { signer: 9 }, { checked: false }, { version: 1 }, { id: 41 }]) {
    const b = review()
    Object.assign(b.contributions[0], patch)
    refuses(b)
  }
})
test('intake.dated-then-only', () => {
  for (const patch of [{ speaker: 'OWNER' }, { time: null }]) {
    const b = review()
    b.fields = []
    Object.assign(b.archive[1], patch)
    refuses(b)
  }
})
test('intake.no-cloud-influence', () => {
  const b = review()
  b.archive[0].spans[0].noCloud = true
  const p = report(b)
  assert.ok(p.noCloud && p.fields[0].noCloud)
})
test('prior.verified-anchor', () => {
  for (const patch of [{ speaker: 'OWNER' }, { quote: 7 }, { checked: false },
    { link: 'PRIOR' }, { at: [2, 1] }, { at: [1, '0'] }, { family: 0 }]) {
    const b = review()
    Object.assign(b.fields[0].samples[0], patch)
    refuses(b)
  }
})
test('prior.absence-is-affirmative', () => {
  const none = assess('FACT', 0)
  const absent = assess('FACT', 2, f => f.samples.forEach(r => { r.side = 'ABSENT' }))
  yes([none.absent, none.reason, absent.absent, absent.status], [false, 'NO_EVIDENCE', true, 'ESTABLISHED'])
})
test('prior.low-and-bound', () => {
  for (const patch of [{ low: false }, { bounds: 0 }, { review: 'PENDING' }]) {
    const a = assess('ORDINARY', 2, f => Object.assign(f, patch))
    assert.equal(a.status, 'UNKNOWN')
    assert.equal(a.reason, patch.review ? 'UNCONFIRMED' : 'INSUFFICIENT')
  }
})
test('prior.echoes', () => {
  for (const k of ['SUMMARY', 'ECHO']) {
    const a = assess('ORDINARY', 3, f => { f.samples[1].link = k })
    yes([a.groups, a.status], [2, 'POSSIBLE_LOW'])
  }
})
test('prior.opposition', () => {
  const a = assess('ORDINARY', 4, f => { f.samples[3].side = 'AGAINST' })
  yes([a.status, a.reason], ['CONFLICT', 'UC-19'])
})
test('prior.uncertain', () => {
  for (const patch of [{ link: 'DISPUTED' }, { side: 'AMBIGUOUS' }]) {
    const a = assess('FACT', 3, f => Object.assign(f.samples[1], patch))
    assert.equal(a.status, 'AMBIGUOUS')
  }
  assert.equal(assess('FACT', 3, (f, b) => { b.archive[1].time = null }).status, 'AMBIGUOUS')
})
test('prior.diversity', () => {
  for (const key of ['period', 'context']) {
    const a = assess('ORDINARY', 3, f => f.samples.forEach(r => { r[key] = 1 }))
    assert.equal(a.status, 'POSSIBLE_LOW')
  }
  assert.equal(assess('ORDINARY', 3).status, 'ESTABLISHED')
})
test('prior.core-comparison', () => {
  assert.equal(assess('CORE', 5).status, 'ESTABLISHED')
  assert.equal(assess('CORE', 4).reason, 'UC-20')
  assert.equal(assess('CORE', 5, f => { f.counter = false }).reason, 'UC-20')
})
test('prior.user-two-types', () => {
  const a = assess('USER', 2, f => { f.samples[0].kind = 'OBSERVATION' })
  assert.equal(a.status, 'ESTABLISHED')
  assert.equal(assess('USER', 3).status, 'POSSIBLE_LOW')
})
test('prior.style-limit', () => {
  assert.equal(assess('STYLE', 299).status, 'UNKNOWN')
  assert.equal(assess('STYLE', 300).status, 'ESTABLISHED')
  assert.equal(assess('STYLE', 300, f => f.samples.forEach(r => { r.period = 1 })).status, 'UNKNOWN')
})
test('prior.history-is-not-present', () => {
  for (const key of ['RELATION', 'EMOTION']) {
    const a = assess(key, 3)
    yes([a.reason, a.status], ['HISTORY_ONLY', 'UNKNOWN'])
  }
})
test('prior.duplicate-field', () => {
  const b = review()
  b.fields.push(field('FACT', 0))
  refuses(b)
})

// S0-S7. Fixed proof fixtures do not consult the product.
function resume(t, n) {
  const { manifest } = t.f.declaration
  const privateSet = { sources: manifest.sources.slice(0, n - 1) }
  if (n > 3) privateSet.units = manifest.units
  if (n > 4) privateSet.timeline = manifest.timeline
  if (n > 5) privateSet.coverage = manifest.coverage
  if (n > 7) privateSet.fill = manifest.fill
  return { grant: t.f.grant, next: n === 1 ? 1 : n - 1, privateSet, receipt: n > 3 ? 102 : 0 }
}
function resolution(t, committed) {
  return {
    grant: t.f.grant, stage: 102, publication: 103, checks: t.f.publication.checks,
    branch: 7, spent: committed, committed,
  }
}
function doubt(committed, strategy = 'STAGED') {
  const t = prepared(strategy === 'STAGED' ? 8 : 0, { strategy })
  t.f.publication.ack = committed ? 'LOST_COMMIT' : 'LOST_ABORT'
  const r = strategy === 'STAGED' ? t.step(8) : t.bundle()
  yes([r.code, r.state], ['HOLD', 'IN_DOUBT'])
  return t
}
function denied(t, i, change) {
  const [cmd, data] = copy(t.f.steps[i])
  change(data, cmd)
  const r = t.send(cmd, data)
  yes([r.code, r.state], ['DENY', 'ABANDONED'])
  assert.equal(t.view().generation, 8)
  assert.equal(t.step(i).code, 'DENY')
}

test('rights.no-a-priori', () => {
  const t = trial()
  assert.equal(t.step(0).code, 'DENY')
  assert.equal(t.analyze().code, 'DENY')
  assert.equal(trial().analyze(review(), { approved: false }).code, 'DENY')
})
test('rights.preview-mutation', () => {
  const t = trial()
  const r = t.analyze()
  r.report.fields[0].status = 'UNKNOWN'
  r.report.admitted = 0
  assert.equal(t.step(0).code, 'PRIVATE')
  const u = trial()
  u.analyze()
  u.f.basis.archive[0].spans[0].quote++
  assert.equal(u.step(0).code, 'DENY')
})
test('rights.all-unresolved', () => {
  for (let i = 1; i <= 24; i++) {
    const choices = ['UC-' + String(i).padStart(2, '0')]
    const t = trial()
    assert.equal(t.analyze(t.f.basis, { choices }).code, 'HOLD')
    assert.equal(t.step(0).code, 'DENY')
    const u = prepared(8)
    assert.equal(u.send(...u.f.steps[8], { choices }).code, 'ISOLATE')
  }
})
test('rights.fresh-controller', () => {
  for (const change of [
    { serial: 1 }, { now: 1 }, { now: 700 }, { now: 800, until: 801 }, { approved: false },
    { exclusive: false }, { choices: ['UNKNOWN'] }, { generation: 9 }, { replay: 'GAP' },
    { replay: 'L04' }, { op: 'PREVIEW' }, { extra: false },
  ]) {
    const t = prepared(8)
    assert.equal(t.send(...t.f.steps[8], change).code, 'ISOLATE')
    assert.equal(t.view().code, 'ISOLATE')
  }
})
test('rights.same-count-scope-drift', () => {
  for (const key of Object.keys(scope)) {
    const t = prepared(0)
    denied(t, 0, d => { d.grant.declaration.scope[key] = 99 })
    const u = prepared(8)
    assert.equal(u.send(...u.f.steps[8], { scope: { ...scope, [key]: 99 } }).code, 'ISOLATE')
  }
})
test('s0.exclusive-and-double', () => {
  for (const patch of [{ exclusive: false }, { protected: false }, { maintenance: 'DIRTY' }, { grant: 101 }]) {
    denied(prepared(0), 0, d => Object.assign(d, patch))
  }
})
test('s0.changed-member', () => {
  for (const edit of [
    m => m.units.reverse(), m => { m.coverage[0][4]++ }, m => { m.sources[1][2]++ },
    m => m.fill.pop(), m => { m.timeline[0][3][0]++ },
  ]) denied(prepared(0), 0, d => edit(d.grant.declaration.manifest))
})
test('s1.repeat-or-jump', () => {
  for (const index of [0, 2]) denied(prepared(2), 2, (d, cmd) => { cmd.index = index })
})
test('s2.copied-call', () => {
  for (const patch of [
    { ticket: 101 }, { grant: 999 }, { report: 1 }, { lease: 9 }, { writer: 1 },
    { checker: 9 }, { origin: 20 }, { checker: 4 }, { verdict: 'OK' }, { target: 77 },
    { operation: 'PUBLISH' }, { call: 21 },
  ]) denied(prepared(3), 3, d => Object.assign(d, patch))
})
test('s2.receipt-vs-write', () => {
  denied(prepared(3), 3, (d, cmd) => cmd.values.reverse())
  denied(prepared(3), 3, d => { d.values[0][5]++ })
  denied(prepared(3), 3, (d, cmd) => { d.values[2][4]++; cmd.values = d.values })
})
test('s2.no-second-use', () => {
  const t = prepared(4)
  denied(t, 3, (d, cmd) => { d.ticket = 111; cmd.ticket = 111 })
})
test('s3.no-live-fields', () => {
  denied(prepared(4), 4, (d, cmd) => { cmd.currentEmotion = 33 })
})
test('s4.cannot-claim-gap', () => {
  denied(prepared(5), 5, (d, cmd) => { cmd.maximum = 2 })
})
test('s5.probes', () => {
  for (const edit of [
    d => { d.probes[1][1] = false }, d => { d.probes[3][2] = false }, d => d.probes.pop(),
    d => { d.probes[4] = d.probes[5] }, d => { d.declaration.manifest.units[0][2] = 1 },
    d => { d.declaration.manifest.coverage[0][0] = 'JOB' },
  ]) denied(prepared(6), 6, edit)
})
test('s6.supplement-empty', () => {
  denied(prepared(7, { mode: 'SUPPLEMENT' }), 7, d => d.fill.push(['FACT', 2, 55]))
  denied(prepared(7, { mode: 'SUPPLEMENT' }), 7, d => { d.privilege = 'FIRST_FILL' })
})
test('s6.stale-field', () => {
  denied(prepared(7), 7, d => { d.before[0][2] = 1 })
  denied(prepared(7), 7, d => { d.before[0][1]++ })
  denied(prepared(7), 7, d => { d.fill[0][2]++ })
  denied(prepared(7), 7, d => { d.fill = [] })
})
test('s7.sink-recheck', () => {
  for (const edit of [
    d => { d.quiescent = false }, d => { d.exclusive = false }, d => { d.protected = false },
    d => { d.checks.probes[0][2] = false }, d => { d.grant.approval++ },
    d => { d.permissions.before[0][2]++ }, d => { d.permissions.fill = [] },
    d => { d.maintenance = 'DIRTY' }, d => { d.stage++ }, d => { d.ticket++ }, d => { d.ack = 'UNKNOWN' },
    d => { d.grant.declaration.manifest.units.pop() },
  ]) denied(prepared(8), 8, edit)
})
test('s7.separate-spend', () => {
  for (const ticket of [101, 102]) denied(prepared(8), 8, (d, cmd) => { d.ticket = ticket; cmd.ticket = ticket })
  const t = prepared(9)
  const [cmd, d] = copy(t.f.steps[8])
  d.ticket = cmd.ticket = 104
  assert.equal(t.send(cmd, d, { generation: 9 }).code, 'DENY')
  assert.equal(t.view(9, 9).code, 'SNAPSHOT')
})
test('s7.old-readers', () => {
  const t = prepared(0)
  for (let i = 0; i <= 8; i++) {
    for (const reader of readers) {
      const v = t.view(8, 8, reader)
      yes([v.code, v.channel, v.generation], ['SNAPSHOT', 'READER', 8])
      assert.equal(t.view(9, 8, reader).code, 'DENY')
    }
    t.step(i)
  }
  for (const reader of readers) {
    assert.equal(t.view(8, 9, reader).code, 'DENY')
    assert.equal(t.view(9, 9, reader).generation, 9)
  }
  assert.equal(t.view(9, 9, 'CLOUD').code, 'DENY')
})
test('s7.no-empty-restart', () => {
  const t = prepared(9)
  assert.equal(t.view(8, 8).code, 'ISOLATE')
  assert.equal(t.view(9, 9).code, 'ISOLATE')
})
test('s7.bounded-fault-per-stage', () => {
  for (let i = 0; i <= 8; i++) {
    const t = prepared(0, { strategy: 'BOUNDED' })
    t.f.steps[i][0].extra = 1
    assert.equal(t.bundle().code, 'DENY')
    assert.equal(t.view().generation, 8)
  }
})
test('s7.bounded-no-split', () => {
  assert.equal(prepared(0).bundle().code, 'DENY')
  assert.equal(prepared(0, { strategy: 'BOUNDED' }).step(0).code, 'DENY')
  const t = prepared(0, { strategy: 'BOUNDED' })
  t.f.steps.pop()
  assert.equal(t.bundle().code, 'DENY')
})
test('interrupt.resume-every-cut', () => {
  for (let n = 1; n <= 8; n++) {
    const t = prepared(n)
    assert.equal(t.send({ op: 'PAUSE' }).code, 'PAUSED')
    assert.equal(t.view().generation, 8)
    assert.equal(t.send({ op: 'RESUME' }, resume(t, n)).code, 'RESUMED')
    for (let i = n; i <= 8; i++) assert.equal(t.step(i).code, i === 8 ? 'PUBLISHED' : 'PRIVATE')
  }
})
test('interrupt.torn-private', () => {
  const t = prepared(4)
  t.send({ op: 'PAUSE' })
  const stale = resume(t, 4)
  stale.receipt = 0
  assert.equal(t.send({ op: 'RESUME' }, stale).code, 'ISOLATE')
})
test('interrupt.abandon', () => {
  for (let i = 0; i <= 8; i++) {
    const t = prepared(i)
    assert.equal(t.send({ op: 'ABANDON' }).code, 'DISCARDED')
    assert.equal(t.view().generation, 8)
    assert.equal(t.step(i).code, 'DENY')
  }
})
test('interrupt.lost-ack', () => {
  for (const strategy of ['STAGED', 'BOUNDED']) for (const committed of [false, true]) {
    const t = doubt(committed, strategy)
    const generation = committed ? 9 : 8
    assert.equal(t.view().code, 'HOLD')
    assert.equal(t.step(8).code, 'HOLD')
    const r = t.send({ op: 'RESOLVE' }, resolution(t, committed), { generation })
    yes([r.channel, r.code], ['MANAGEMENT', committed ? 'CONFIRMED_COMMIT' : 'CONFIRMED_ABORT'])
    assert.equal(t.view(generation, generation).generation, generation)
    assert.equal(t.send(...t.f.steps[8], { generation }).code, 'DENY')
  }
})
test('interrupt.contradictory-proof', () => {
  for (const patch of [{ branch: 1 }, { publication: 104 }, { spent: false }, { committed: false },
    { stage: 0 }, { checks: {} }, { grant: 101 }]) {
    const t = doubt(true)
    const r = t.send({ op: 'RESOLVE' }, { ...resolution(t, true), ...patch }, { generation: 9 })
    yes([r.state, r.isolated], ['ISOLATED', true])
    assert.equal(t.view(9, 9).code, 'ISOLATE')
  }
})
test('interrupt.no-optimistic-rollback', () => {
  const t = doubt(true)
  assert.equal(t.send({ op: 'RESOLVE' }, resolution(t, false)).code, 'ISOLATE')
})
test('restrict.every-stage', () => {
  for (const restriction of ['DELETE', 'ACCESS', 'FADE', 'NO_CLOUD', 'VENDOR', 'INVALID', 'MALFORMED']) {
    for (let n = 0; n <= 9; n++) {
      const t = prepared(n)
      const generation = n === 9 ? 9 : 8
      const r = t.send({ op: 'RESTRICT', wrong: 1 }, null, { restriction, generation })
      yes([r.channel, r.code, r.isolated], ['MANAGEMENT', 'ISOLATE', true])
      assert.equal(t.view(generation, generation).code, 'ISOLATE')
      assert.equal(t.step(8).code, 'ISOLATE')
    }
  }
})
test('restrict.uncertain-and-replay', () => {
  for (const committed of [false, true]) {
    const t = doubt(committed)
    const generation = committed ? 9 : 8
    assert.equal(t.send({ op: 'RESOLVE' }, resolution(t, committed), { generation, restriction: 'DELETE' }).code, 'ISOLATE')
    assert.equal(t.view(generation, generation).code, 'ISOLATE')
  }
})
test('restrict.at-cut', () => {
  const t = prepared(8)
  assert.equal(t.send(...t.f.steps[8], { restriction: 'DELETE' }).code, 'ISOLATE')
  const u = prepared(9)
  assert.equal(u.send({ op: 'VIEW', handle: 9, reader: 'CACHE' }, null,
    { generation: 9, restriction: 'VENDOR' }).code, 'ISOLATE')
})
test('restrict.protective-path', () => {
  for (const n of [1, 5, 9]) {
    const t = prepared(n)
    const cut = { generation: n === 9 ? 9 : 8, restriction: 'DELETE' }
    t.send({ op: 'RESTRICT' }, null, cut)
    assert.equal(t.send({ op: 'PURGE' }, { batch: 2, limited: true }, cut).code, 'ISOLATE')
    const r = t.send({ op: 'PURGE' }, { batch: 1, limited: true }, cut)
    yes([r.channel, r.state, r.isolated, r.code], ['MANAGEMENT', 'RETIRED', true, 'LOCAL_RETIRED'])
    assert.equal(t.view(cut.generation, cut.generation).code, 'ISOLATE')
  }
})

test('gap.service-same-turn', () => {
  const b = sourceOnly()
  b.archive[1].turn = 1
  b.archive[1].type = 'SERVICE'
  assert.equal(report(b).admitted, 0)
})
test('gap.profile-needs-source-proof', () => {
  const b = review()
  b.fields[0].samples[0].kind = 'PROFILE'
  refuses(b)
})
test('gap.family-fanout', () => {
  const a = claim(1)
  const b = { ...claim(2), family: 1 }
  const c = claim(2)
  for (const rows of [[a, b, c], [c, b, a]]) {
    const r = assess('FACT', 2, f => { f.samples = rows })
    assert.equal(r.status, 'AMBIGUOUS')
  }
})
test('gap.signed-absence', () => {
  const t = trial()
  for (const r of t.f.basis.fields[0].samples) r.side = 'ABSENT'
  t.reach(0)
  // Positive and negative assertions cannot have the same write tuple.
  assert.equal(t.step(0).code, 'DENY')
})
test('gap.field-taint', () => {
  const t = trial()
  t.f.basis.archive[0].spans[0].noCloud = true
  const m = t.f.declaration.manifest
  m.units[0][7] = true
  m.units[2][7] = m.sources[0][4] = m.timeline[0][4] = true
  for (const row of m.coverage) if (row[3] === 1) row[7] = true
  t.reach(0)
  // A mixed prior is restricted even if the two source units were labelled.
  assert.equal(t.step(0).code, 'DENY')
})
test('gap.implicit-hold', () => {
  const t = trial()
  t.f.basis.fields[0].samples[1].side = 'AGAINST'
  t.f.declaration.manifest.fill = []
  t.reach(0)
  assert.equal(t.step(0).code, 'HOLD')
})
test('gap.s2-whole-binding', () => {
  const t = prepared(3)
  const [cmd, d] = copy(t.f.steps[3])
  d.grant = 101
  assert.equal(t.send(cmd, d).code, 'DENY')
})
test('gap.reader-result', () => {
  const t = prepared(0)
  const r = t.send({ op: 'VIEW', handle: 8, reader: 'SESSION' }, null, { approved: false })
  yes([r.channel, r.code], ['READER', 'DENY'])
})
test('gap.protect-expired', () => {
  const t = prepared(4)
  t.send({ op: 'RESTRICT' }, null, { restriction: 'DELETE' })
  const r = t.send({ op: 'PURGE' }, { batch: 1, limited: true }, { now: 900, until: 905, restriction: 'DELETE' })
  assert.equal(r.code, 'LOCAL_RETIRED')
})
test('gap.verify-actual-swap', () => {
  const t = prepared(9)
  const r = t.send({ op: 'ATTEST' }, { publication: 103, manifest: t.f.declaration.manifest }, { generation: 9 })
  yes([r.channel, r.code], ['MANAGEMENT', 'MATCHED'])
})
test('gap.atom-probe', () => {
  const t = prepared(9)
  const probe = { op: 'PROBE', reader: 'INDEX', handle: cursor(9, 'INDEX'), at: [1, 0, 0, 3] }
  const r = t.send(probe, copy(probe), { generation: 9 })
  yes([r.channel, r.code], ['READER', 'PRESENT'])
})
test('gap.restricted-start', () => {
  for (const startup of ['LEGACY', 'FUTURE', 'FAILED', 'INVALID']) {
    const t = trial(fixture({ startup }))
    assert.equal(t.api, null)
  }
  assert.ok(trial(fixture({ startup: 'VERIFIED_MIGRATION' })).api)
})

test('seal.preview-cannot-clear-hold', () => {
  const t = trial()
  t.f.basis.fields[0].samples[1].side = 'AGAINST'
  t.f.declaration.manifest.fill = []
  const p = t.analyze()
  assert.equal(p.report.fields[0].reason, 'UC-19')
  p.report.fields[0].reason = 'COMPARISON'
  assert.equal(t.step(0).code, 'HOLD')
})
test('seal.prior-conflict', () => {
  const t = trial()
  t.f.basis.fields[0].existing = 99
  t.f.declaration.manifest.fill = []
  t.reach(0)
  assert.equal(t.step(0).code, 'DENY')
})
test('seal.profile-is-not-then', () => {
  const b = review()
  b.fields = []
  b.archive[1].type = 'PREEXISTING_PROFILE'
  refuses(b)
})
test('seal.reader-cannot-borrow', () => {
  const t = prepared(9)
  // Numeric generation alone is not a transferable cross-branch reader.
  const v = t.send({ op: 'VIEW', handle: 9, reader: 'SESSION' }, null, { generation: 9 })
  assert.equal(v.code, 'DENY')
})
test('seal.no-untainted-index', () => {
  const t = trial()
  const m = t.f.declaration.manifest
  t.f.basis.archive[0].spans[0].noCloud = true
  m.units[0][7] = m.units[2][7] = m.fill[0][4] = m.timeline[0][4] = m.sources[0][4] = true
  t.reach(0)
  assert.equal(t.step(0).code, 'DENY')
})
test('seal.no-profile-vs-role', () => {
  const b = review()
  b.archive[0].speaker = 'OWNER'
  b.archive[0].type = 'PREEXISTING_PROFILE'
  b.fields[0].samples[0].kind = 'PROFILE'
  b.fields[0].samples[0].speaker = 'OWNER'
  b.fields[0].key = 'STYLE'
  // Owner profile cannot be reinterpreted as the role's expression.
  refuses(b)
})

function ready(f) {
  // The requested payload is a separate wire copy of the approved rows.
  f.steps[3][0].values = copy(f.declaration.manifest.units)
  const t = trial(f)
  if (f.s.strategy === 'BOUNDED') {
    t.reach(0)
    assert.equal(t.bundle().code, 'PUBLISHED')
  } else t.reach(9)
  const proof = { publication: 103, manifest: copy(f.declaration.manifest) }
  assert.equal(t.send({ op: 'ATTEST' }, proof, { generation: 9 }).code, 'MATCHED')
  return t
}

function probe(t, reader, at, seen = 9, generation = 9) {
  const req = { op: 'PROBE', reader, handle: cursor(seen, reader), at }
  return t.send(req, copy(req), { generation }).code
}

function mixed(strategy) {
  const f = fixture({ strategy })
  const first = f.basis.archive[0]
  first.widths = [1, 2, 1]
  first.spans = [atom(0, 1), atom(1, 3, 'PERMANENT'), { ...atom(3, 4), readers: ['INDEX'] }]
  f.basis.archive[1].gap = true
  f.basis.archive[1].seq = 9
  const m = f.declaration.manifest
  m.sources[1][1] = 9
  m.units[0][4] = 1
  for (const row of m.coverage) if (row[3] === 1) row[6] = 1
  m.coverage.splice(3, 0, ['INDEX', 7, 9, 1, 2, 3, 4, false])
  return f
}

test('full.mixed-atoms', () => {
  for (const strategy of ['STAGED', 'BOUNDED']) {
    const t = ready(mixed(strategy))
    assert.equal(probe(t, 'SESSION', [1, 0, 0, 1]), 'PRESENT')
    assert.equal(probe(t, 'INDEX', [1, 2, 3, 4]), 'PRESENT')
    assert.equal(probe(t, 'EXTRACT', [1, 2, 3, 4]), 'DENY')
    assert.equal(probe(t, 'INDEX', [1, 1, 1, 3]), 'DENY')
    assert.equal(probe(t, 'INDEX', [1, 0, 0, 4]), 'DENY')
    assert.equal(probe(t, 'INDEX', [2, 0, 0, 3]), 'PRESENT')
    assert.equal(probe(t, 'INDEX', [1, 0, 0, 1], 8), 'DENY')
  }
})
test('full.never-a-progress-maximum', () => {
  const t = prepared(7)
  assert.equal(probe(t, 'SESSION', [1, 0, 0, 3], 8, 8), 'DENY')
  t.step(7)
  assert.equal(probe(t, 'INDEX', [1, 0, 0, 3], 9, 8), 'DENY')
  t.step(8)
  assert.equal(probe(t, 'INDEX', [1, 0, 0, 3]), 'PRESENT')
  assert.equal(probe(t, 'INDEX', [1, 0, 0, 4]), 'DENY')
})
test('full.negative-coverage-oracle', () => {
  // For each strategy, exactly four of the 640 tuples are valid for event 1.
  for (const strategy of ['STAGED', 'BOUNDED']) {
    const t = ready(mixed(strategy))
    let hits = 0
    for (const reader of readers) for (let i = 0; i <= 3; i++) {
      for (let lo = 0; lo < 4; lo++) for (let hi = 0; hi <= 4; hi++) {
        const permitted = (i === 0 && lo === 0 && hi === 1 && ['SESSION', 'INDEX', 'EXTRACT'].includes(reader)) ||
          (i === 2 && lo === 3 && hi === 4 && reader === 'INDEX')
        const code = probe(t, reader, [1, i, lo, hi])
        assert.equal(code, permitted ? 'PRESENT' : 'DENY')
        if (code === 'PRESENT') hits++
      }
    }
    assert.equal(hits, 4)
  }
})
test('full.reader-scope-and-observation', () => {
  const t = prepared(9)
  const cmd = { op: 'VIEW', handle: cursor(9, 'INDEX'), reader: 'INDEX' }
  for (let i = 0; i < cmd.handle.length; i++) {
    const other = copy(cmd)
    other.handle[i] = 28
    assert.equal(t.send(other, other, { generation: 9 }).code, 'DENY')
    assert.equal(t.send(cmd, other, { generation: 9 }).code, 'DENY')
  }
})
test('full.restricted-combination', () => {
  for (const strategy of ['STAGED', 'BOUNDED']) {
    const f = fixture({ strategy })
    f.basis.archive[0].spans[0].noCloud = true
    const m = f.declaration.manifest
    m.units[0][7] = m.units[2][7] = m.fill[0][4] = m.timeline[0][4] = m.sources[0][4] = true
    for (const row of m.coverage) if (row[3] === 1) row[7] = true
    const t = ready(f)
    assert.equal(probe(t, 'INDEX', [1, 0, 0, 3]), 'PRESENT')
    assert.equal(t.view(9, 9, 'CLOUD').code, 'DENY')
  }
})
test('full.signed-absence', () => {
  const f = fixture()
  for (const e of f.basis.fields[0].samples) e.side = 'ABSENT'
  f.declaration.manifest.fill[0][3] = 'ABSENT'
  ready(f)
})
test('full.no-fill-right', () => {
  for (const key of ['ORDINARY', 'EMOTION', 'RELATION', 'STYLE', 'USER']) {
    const f = fixture()
    f.basis.fields[0].key = key
    f.declaration.manifest.fill = []
    f.publication.permissions.before[0][0] = key
    f.publication.permissions.fill = []
    ready(f)
  }
})
test('full.profile-and-history', () => {
  const f = fixture()
  f.basis.archive[0].type = 'PREEXISTING_PROFILE'
  f.basis.fields[0].samples[0].kind = 'PROFILE'
  ready(f)
  const profile = sourceOnly(1)
  profile.archive[0].type = 'PREEXISTING_PROFILE'
  profile.fields = [field('FACT', 1)]
  profile.fields[0].samples[0].kind = 'PROFILE'
  assert.equal(report(profile).fields[0].reason, 'UC-17')
})
test('full.contested-field-hold', () => {
  for (const change of [
    f => { f.basis.fields[0].samples[1].link = 'DISPUTED' },
    f => { f.basis.fields[0].key = 'CORE' },
    f => { f.basis.fields[0].samples[0].side = 'AGAINST' },
  ]) {
    const f = fixture({ strategy: 'BOUNDED' })
    change(f)
    const t = trial(f)
    t.reach(0)
    assert.equal(t.bundle().code, 'HOLD')
    assert.equal(t.view().generation, 8)
  }
})
test('full.known-no-overwrite', () => {
  for (const mode of ['INITIAL', 'SUPPLEMENT']) {
    const f = fixture({ mode })
    f.basis.fields[0].existing = mode === 'INITIAL' ? 55 : 88
    f.declaration.manifest.fill = []
    f.publication.permissions.before[0][2] = f.basis.fields[0].existing
    f.publication.permissions.fill = []
    ready(f)
  }
})
test('full.reconcile-actual', () => {
  const t = doubt(true)
  t.send({ op: 'RESOLVE' }, resolution(t, true), { generation: 9 })
  const data = { publication: 103, manifest: copy(t.f.declaration.manifest) }
  assert.equal(t.send({ op: 'ATTEST' }, data, { generation: 9 }).code, 'MATCHED')
  data.manifest.coverage.pop()
  assert.equal(t.send({ op: 'ATTEST' }, data, { generation: 9 }).code, 'ISOLATE')
  assert.equal(t.view(9, 9).code, 'ISOLATE')
})
test('full.refused-clear', () => {
  const t = prepared(8)
  const p = { batch: 1, limited: true }
  assert.equal(t.send({ op: 'PURGE' }, p).code, 'ISOLATE')
  assert.equal(t.send({ op: 'PURGE' }, p, { approved: false }).code, 'ISOLATE')
  assert.equal(t.send({ op: 'PURGE' }, p).code, 'LOCAL_RETIRED')
  assert.equal(t.send({ op: 'PURGE' }, p).code, 'ISOLATE')
})
test('full.history-posture', () => {
  for (const startup of ['EMPTY', 'VERIFIED_MIGRATION', 'CURRENT']) ready(fixture({ startup }))
  const b = review()
  b.high = 1
  b.known = [event(1)]
  assert.equal(examine(b, { startup: 'EMPTY' }).code, 'ISOLATE')
})
test('full.post-switch-restriction', () => {
  for (const restriction of ['ACCESS', 'NO_CLOUD', 'INVALID', 'VENDOR', 'DELETE', 'FADE']) {
    const t = ready(fixture({ strategy: 'BOUNDED' }))
    const req = { op: 'PROBE', reader: 'INDEX', handle: cursor(9, 'INDEX'), at: [1, 0, 0, 3] }
    assert.equal(t.send(req, req, { generation: 9, restriction }).code, 'ISOLATE')
    assert.equal(t.send(req, req, { generation: 9 }).code, 'ISOLATE')
  }
})
test('full.neither-mode-can-lose-a-step', () => {
  const t = trial()
  t.reach(0)
  assert.equal(t.step(1).code, 'DENY')
  for (let i = 1; i < 9; i++) {
    const u = prepared(0, { strategy: 'BOUNDED' })
    u.f.steps.splice(i, 1, u.f.steps[i - 1])
    assert.equal(u.bundle().code, 'DENY')
    assert.equal(u.view().generation, 8)
  }
})

test('cut.protective-under-restriction', () => {
  for (const restriction of ['ACCESS', 'FADE', 'NO_CLOUD', 'VENDOR', 'INVALID', 'DELETE']) {
    const t = prepared(9)
    t.send({ op: 'RESTRICT' }, null, { generation: 9, restriction })
    const r = t.send({ op: 'PURGE' }, { batch: 1, limited: true }, { generation: 9, restriction })
    yes([r.code, r.isolated], ['LOCAL_RETIRED', true])
  }
})
test('cut.restrict-time-floor', () => {
  const t = prepared(4)
  t.send({ op: 'RESTRICT' }, null, { restriction: 'DELETE', now: 100 })
  assert.equal(t.send({ op: 'PURGE' }, { batch: 1, limited: true }, { now: 99 }).code, 'ISOLATE')
})
test('cut.restrict-serial-floor', () => {
  const t = prepared(4)
  t.send({ op: 'RESTRICT' }, null, { restriction: 'DELETE', serial: 50 })
  assert.equal(t.send({ op: 'PURGE' }, { batch: 1, limited: true }, { serial: 49 }).code, 'ISOLATE')
})
test('cut.retire-generation', () => {
  const t = prepared(9)
  t.send({ op: 'RESTRICT' }, null, { generation: 9, restriction: 'DELETE' })
  const r = t.send({ op: 'PURGE' }, { batch: 1, limited: true }, { generation: 8 })
  assert.equal(r.code, 'ISOLATE')
})
test('cut.maintenance-required', () => {
  denied(prepared(8), 8, d => { delete d.maintenance })
})
