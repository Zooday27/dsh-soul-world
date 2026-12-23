import test from 'node:test'
import assert from 'node:assert/strict'
import { createPrivacy } from '../src/memory/privacy-session.js'

const wire = JSON.stringify
const eq = (a, b) => assert.equal(wire(a), wire(b))
const scope = {
  origin: 'SYNTHETIC', branch: 7, generation: 8, incarnation: 9, relation: 10, session: 23,
  owner: 1, controller: 2, reader: 3, checker: 4, policy: 11, build: 12, notice: true, expand: true,
}
const replay = (edit = {}) => ({
  op: 'REPLAY', frontier: 'CURRENT', restrictions: true, deletion: true, vendors: true, permitted: true, valid: [], pending: null, ...edit,
})
const context = (version = 1, edit = {}) => ({
  op: 'CONTEXT', version, audience: 'OWNER', relation: 10, channel: 'DSH', compatible: true, ...edit,
})
function lab(changes = {}, boot = true) {
  const basis = { ...scope, ...changes }
  const api = createPrivacy(wire(basis))
  let epoch = 0
  let order = 0
  let clock = 100
  function act(cmd, actor = 2, patch = {}, raw = wire(cmd)) {
    const proof = {
      scope: basis, actor, serial: ++order, now: clock, until: 10000, epoch,
      authenticated: true, approved: true, complete: true, choices: [], unsafe: false, request: cmd, ...patch,
    }
    const out = api.run(raw, wire(proof))
    epoch = out.epoch
    return out
  }
  if (boot) {
    clock = 1
    assert.equal(act(replay()).code, 'CHANGED')
    assert.equal(act(context()).code, 'CHANGED')
    clock = 100
  }
  return { act, epoch: () => epoch, time: n => { clock = n } }
}

const sample = {
  P1a: 'USER', P1b: 'REPLY', P1c: 'DRAFT', P2: 'MIXED', P3: 'CONTROL', P4: 'PAST',
  P5: 'SUMMARY', P6: 'FRAGMENT', P7: 'CLAIM', P8: 'LOW', P9: 'TASK',
}
function unit(t, id, product = 'P1a', edit = {}) {
  return {
    id, product, kind: sample[product], turn: id, revision: 1, span: [0, 3, 3],
    inputs: [], influences: [], transforms: [], cluster: 0, group: 0, notice: 0,
    made: t.epoch(), origin: 'SYNTHETIC', coverage: 'EXACT', choices: [], ...edit,
  }
}
function add(t, id, product, edit) {
  assert.equal(t.act({ op: 'REGISTER', unit: unit(t, id, product, edit) }).code, 'CHANGED')
}
const windowPlan = (t, edit = {}) => plan(6, [1], {
  purpose: 'RAW_PENDING',
  pending: { relation: 10, session: 23, at: t.epoch(), exact: [[1, 1, 0, 3]], uncovered: true, ...edit },
})
function basic(flags) {
  const t = lab(flags)
  add(t, 1)
  return t
}
const plan = (reader = 1, targets = [1], edit = {}) => ({
  op: 'PLAN', reader, targets, clean: false, qualified: [], room: 64,
  purpose: reader === 7 ? 'FIRST' : 'LOCAL', check: 'VALID', ...edit,
})
const ask = (t, cmd = plan(), patch = {}) => t.act(cmd, cmd.reader === 0 ? 1 : 3, patch)
const finish = (t, ticket, query = plan(), patch = {}) =>
  t.act({ op: 'USE', ticket, query }, query.reader === 0 ? 1 : 3, patch)
const deletion = target => ({ op: 'DELETE', target, revision: 1 })
const tag = (id, target, kind = 'HIDE', edit = {}) => ({
  op: 'MARK', id, target, revision: 1, kind, reach: 'ALL', span: [0, 3],
  subject: 1, rule: 1, ...edit,
})
const change = (t, cmd, actor = 1) => assert.equal(t.act(cmd, actor).code, 'CHANGED')
const info = t => t.act({ op: 'STATE' }, 1)
function inbound(id, index = 1, time = 15, edit = {}) {
  return { id, index, time, relation: 10, source: 'OWNER', freshness: 'NEW', value: 'a7', ...edit }
}
function transcript(id = 51, edit = {}) {
  return {
    op: 'COMPARE', operation: id + 1000, relation: 10, opened: 10, expires: 130,
    unique: true, verified: true, prewrite: 'a7', cancel: null, receipts: [inbound(id)], ...edit,
  }
}
const report = (id = 51, edit = {}) => ({
  op: 'RESULT', operation: id + 1000, event: id, attempt: 1, status: 'COMMITTED',
  witness: true, atomic: true, returned: [], ...edit,
})
function establish(t, id = 51, returned = []) {
  if (id === 52) t.time(150)
  const next = id === 52 ? { opened: 110, expires: 230, receipts: [inbound(id, 1, 120)] } : {}
  assert.equal(t.act(transcript(id, next)).code, 'PENDING')
  assert.equal(t.act(report(id, { returned })).code, 'PUBLISHED')
}

test('f01.silence', () => {
  const t = basic()
  change(t, context(2, { audience: 'STRANGER' }), 2)
  assert.equal(ask(t).code, 'DENY')
})
test('f01.clean-closure', () => {
  const t = basic()
  add(t, 2, 'P5', { inputs: [1] })
  change(t, tag(301, 1, 'NO_CLOUD'))
  assert.equal(ask(t, plan(1, [2])).code, 'PLANNED')
  assert.equal(ask(t, plan(1, [2], { clean: true })).code, 'DENY')
})
test('f01.turn', () => {
  const t = basic()
  add(t, 2, 'P1a', { kind: 'OFF_TURN', turn: 1 })
  assert.equal(ask(t).code, 'DENY')
})
test('f02.four-states', () => {
  for (const notice of [true, false]) for (const expand of [true, false]) {
    const t = lab({ notice, expand })
    assert.equal(info(t).intercept, expand)
    if (!notice) assert.equal(t.act(transcript()).code, 'HOLD')
    else {
      establish(t)
      assert.equal(info(t).informed, true)
      assert.equal(info(t).intercept, false)
    }
  }
})
test('f02.exact', () => {
  const t = lab()
  assert.equal(t.act(transcript(51, { prewrite: 'A7' })).code, 'NO_MATCH')
  assert.equal(info(t).informed, false)
})
test('f02.status-first', () => {
  const t = basic()
  assert.equal(t.act(transcript()).code, 'PENDING')
  assert.equal(t.act(report(51, { witness: false })).code, 'ISOLATE')
  assert.equal(ask(t).code, 'ISOLATE')
  assert.equal(t.act(report()).code, 'ISOLATE')
})
test('f03.epoch', () => {
  const t = basic()
  const p = ask(t)
  assert.equal(p.code, 'PLANNED')
  change(t, context(2), 2)
  assert.equal(finish(t, p.ticket).code, 'STALE')
})
test('f03.proactive', () => {
  const t = basic()
  assert.equal(ask(t, plan(2)).code, 'DISABLED')
})

// Evidence channels are independently effective and independently cleared.
const lift = (id, target, edit = {}) => ({ op: 'LIFT', id, target, revision: 1, ...edit })
const enroll = (t, row) => t.act({ op: 'REGISTER', unit: row })
const meta = (id = 1) => plan(0, [id])
const clean = id => plan(1, [id], { clean: true })
const turnExclusion = t => add(t, 28, 'P1a', { turn: 1, kind: 'OFF_TURN' })
function family() {
  const t = basic()
  add(t, 2)
  add(t, 3, 'P2', { inputs: [1], influences: [2] })
  add(t, 4, 'P5', { inputs: [3] })
  add(t, 5, 'P6', { inputs: [4] })
  return t
}
test('privacy.categories', () => {
  for (const kind of ['HEALTH', 'FAMILY', 'FINANCE', 'DOCUMENT', 'RELIGION', 'RESIDENCE', 'CONTACT']) {
    const t = family()
    change(t, tag(101, 1, 'NO_SHARE'))
    change(t, tag(102, 1, kind, { span: [2, 3] }), 4)
    assert.equal(ask(t, plan(1, [5])).code, 'DENY')
    change(t, lift(101, 1))
    assert.equal(t.act(lift(102, 1), 1).code, 'DENY')
    assert.equal(ask(t).code, 'DENY')
    assert.equal(ask(t, plan(1, [2])).code, 'PLANNED')
    change(t, lift(102, 1), 4)
    assert.equal(ask(t, plan(1, [5])).code, 'PLANNED')
  }
})
test('privacy.reach', () => {
  const t = basic()
  change(t, tag(101, 1, 'CONTACT', { reach: 'OTHERS' }), 4)
  assert.equal(ask(t).code, 'PLANNED')
  change(t, context(2, { audience: 'GROUP' }), 2)
  assert.equal(ask(t).code, 'DENY')
})
test('privacy.turn-closure', () => {
  const t = family()
  add(t, 6, 'P1b', { inputs: [1], turn: 1 })
  const p = ask(t, plan(5, [6]))
  turnExclusion(t)
  assert.equal(finish(t, p.ticket, plan(5, [6])).code, 'STALE')
  for (const id of [1, 3, 4, 5, 6, 28]) assert.equal(ask(t, plan(1, [id])).code, 'DENY')
  assert.equal(ask(t, windowPlan(t)).code, 'DENY')
  change(t, deletion(28))
  assert.equal(ask(t).code, 'DENY')
  assert.equal(ask(t, plan(1, [2])).code, 'PLANNED')
})
test('privacy.owner-and-service', () => {
  const t = lab()
  add(t, 1, 'P1a', { kind: 'OWNER_QUESTION' })
  add(t, 2, 'P1b', { kind: 'SERVICE', turn: 1 })
  add(t, 3, 'P1b', { inputs: [1], influences: [2] })
  assert.equal(ask(t).code, 'PLANNED')
  for (const id of [2, 3]) assert.equal(ask(t, plan(6, [id])).code, 'DENY')
  assert.equal(info(t).informed, false)
})
test('privacy.other-structural', () => {
  const t = lab()
  add(t, 1, 'P1a', { kind: 'OTHER' })
  assert.equal(ask(t).code, 'DENY')
  assert.equal(ask(t, plan(9)).mode, 'STRUCTURE_ONLY')
  add(t, 2, 'P7', { group: 11, inputs: [1], kind: 'COMMITMENT' })
  assert.equal(ask(t, plan(1, [2])).code, 'DENY')
})
test('privacy.union', () => {
  const t = family()
  change(t, tag(301, 1, 'FADE'))
  change(t, tag(302, 2, 'NO_CLOUD'))
  change(t, tag(303, 4, 'NO_PROCESS'))
  const q = plan(1, [5], { qualified: [5] })
  assert.equal(ask(t, q).code, 'DENY')
  change(t, lift(303, 4))
  assert.equal(ask(t, q).code, 'PLANNED')
  assert.equal(ask(t, { ...q, clean: true }).code, 'DENY')
  change(t, lift(302, 2))
  assert.equal(ask(t, clean(5)).code, 'DENY')
  change(t, lift(301, 1))
  assert.equal(ask(t, clean(5)).code, 'PLANNED')
})
test('privacy.false-lift', () => {
  const t = family()
  change(t, tag(101, 1, 'HIDE'))
  for (const c of [lift(101, 2), lift(199, 1)]) assert.equal(t.act(c, 1).code, 'DENY')
  assert.equal(ask(t).code, 'DENY')
})
test('privacy.turn-endpoints', () => {
  const t = lab()
  for (let id = 1; id <= 3; id++) add(t, id, 'P1a', { turn: 1, span: [id - 1, id, 3] })
  change(t, tag(101, 2, 'NO_SHARE', { span: [1, 2] }))
  const p = ask(t, plan(5, [1, 3]))
  const blocked = ask(t, plan(5, [1, 2, 3]))
  assert.equal(p.code, 'PLANNED')
  eq(Object.keys(blocked), ['epoch', 'code'])
  assert.equal(blocked.code, 'DENY')
})
test('privacy.current-only', () => {
  const t = family()
  change(t, tag(101, 1, 'FADE'))
  const q = windowPlan(t)
  assert.equal(ask(t, q).code, 'PLANNED')
  assert.equal(ask(t, { ...q, targets: [5] }).code, 'DENY')
  assert.equal(ask(t, plan(6)).code, 'DENY')
  change(t, tag(102, 1))
  assert.equal(ask(t, windowPlan(t)).code, 'DENY')
})
const copy = (mode, edit = {}) => ({
  source: 1, revision: 1, from: [0, 2], to: [1, 3], mode, ...edit,
})
test('privacy.six-independent-classes', () => {
  for (const mode of ['EXACT', 'UNICODE', 'FORMAT', 'NOTATION', 'PARTIAL', 'PARAPHRASE']) {
    const t = basic()
    const transforms = [copy(mode, mode === 'UNICODE' ? { to: [1, 2] } : {})]
    add(t, 2, 'P2', { inputs: [1], transforms })
    assert.equal(ask(t, plan(1, [2])).code, 'HOLD')
    change(t, tag(101, 1))
    assert.equal(ask(t, plan(1, [2])).code, 'ISOLATE')
    assert.equal(ask(t).code, 'DENY')
  }
})
test('privacy.uncertain-mapping', () => {
  for (const patch of [{ revision: 2 }, { from: [0, 4] }, { to: [1, 2] }, { mode: 'ANY' }, { source: 2 }]) {
    const t = basic()
    assert.equal(enroll(t, unit(t, 2, 'P2', { inputs: [1], transforms: [copy('EXACT', patch)] })).code, 'ISOLATE')
    assert.equal(ask(t).code, 'ISOLATE')
  }
})
test('privacy.separate-source', () => {
  const t = family()
  change(t, tag(101, 1, 'NO_SHARE'))
  add(t, 10, 'P2', { inputs: [2] })
  assert.equal(ask(t, plan(1, [10])).code, 'PLANNED')
  change(t, tag(102, 10, 'RESIDENCE'), 4)
  assert.equal(ask(t, plan(1, [10])).code, 'DENY')
  change(t, lift(101, 1))
  assert.equal(ask(t, plan(1, [10])).code, 'DENY')
})
test('privacy.indirect-influence', () => {
  const t = family()
  change(t, tag(101, 2, 'NO_CLOUD'))
  for (const n of [2, 3, 4, 5]) assert.equal(ask(t, clean(n)).code, 'DENY')
  assert.equal(ask(t, clean(1)).code, 'PLANNED')
  change(t, deletion(2))
  for (const n of [2, 3, 4, 5]) assert.equal(ask(t, plan(1, [n])).code, 'DENY')
})
test('privacy.unresolved-cells', () => {
  for (let i = 1; i <= 24; i++) {
    const t = basic()
    const choices = ['UC-' + String(i).padStart(2, '0')]
    assert.equal(ask(t, plan(), { choices }).code, 'HOLD')
    add(t, 2, 'P2', { inputs: [1], choices })
    add(t, 3, 'P6', { inputs: [2] })
    assert.equal(ask(t, plan(1, [3])).code, 'HOLD')
    assert.equal(ask(t).code, 'PLANNED')
    assert.equal(ask(t, plan(), { choices, unsafe: true }).code, 'ISOLATE')
  }
})
test('privacy.invalid-cells', () => {
  for (const choices of [['UC-00'], ['UC-25'], ['UC-08', 'UC-08'], [12], null]) {
    assert.equal(ask(basic(), plan(), { choices }).code, 'ISOLATE')
  }
})
test('privacy.disputed', () => {
  const t = basic()
  add(t, 2, 'P5', { inputs: [1], coverage: 'DISPUTED' })
  assert.equal(ask(t, plan(1, [2])).code, 'ISOLATE')
  assert.equal(ask(t).code, 'PLANNED')
})
test('privacy.scope-rebind', () => {
  const t = basic()
  const p = ask(t)
  change(t, context(2, { audience: 'MIXED' }), 2)
  assert.equal(ask(t).code, 'DENY')
  change(t, context(3), 2)
  assert.equal(finish(t, p.ticket).code, 'STALE')
  assert.equal(ask(t).code, 'PLANNED')
})

// A-prime comparison only. No activated policy or character phrases.
const obligation = (edit = {}) => ({
  op: 'SERVICE', trigger: 'DIRECT_QUESTION', recipient: 1, policy: 11, revision: 5, fixed: true, ...edit,
})
const finding = (event, result = 'INVALID_FROM_START') => ({ op: 'RECHECK', event, finding: result })
const rollback = (event, edit = {}) => ({
  op: 'REVERSE', relation: 10, branch: 7, generation: 8, event, target: 67, confirmation: 40, whole: true, ...edit,
})
const fail = (id = 51, fields) => report(id, { status: 'NOT_COMMITTED', ...fields })
const status = (id = 51, fields) => report(id, { op: 'STATUS', ...fields })

test('service.single-user', () => {
  for (const audience of ['STRANGER', 'MIXED', 'GROUP', 'UNKNOWN']) {
    const t = basic()
    change(t, context(2, { audience }), 2)
    const code = audience === 'UNKNOWN' ? 'ISOLATE' : 'DENY'
    for (const query of [obligation(), obligation({ trigger: 'FIRST_SERVICE' }), transcript()]) {
      assert.equal(t.act(query).code, code)
    }
    assert.equal(ask(t).code, code)
    if (audience === 'UNKNOWN') assert.equal(info(t).code, 'ISOLATE')
    else assert.equal(info(t).informed, false)
  }
})
test('service.separate', () => {
  const t = basic({ notice: false, expand: false })
  for (const trigger of ['DIRECT_QUESTION', 'FIRST_SERVICE']) {
    assert.equal(t.act(obligation({ trigger })).code, 'SERVICE_CHECK_ONLY')
  }
  for (const edit of [{ fixed: false }, { recipient: 3 }, { revision: null }, { policy: 10 },
    { trigger: 'INFORMED' }, { extra: 1 }]) assert.equal(t.act(obligation(edit)).code, 'DENY')
  assert.equal(info(t).informed, false)
  assert.equal(ask(t).code, 'PLANNED')
})
test('service.incompatible', () => {
  const t = basic()
  change(t, context(2, { compatible: false }), 2)
  assert.equal(t.act(obligation()).code, 'HOLD')
  assert.equal(ask(t, plan(7)).code, 'HOLD')
  assert.equal(t.act(transcript()).code, 'HOLD')
})
test('notice.channel', () => {
  for (const c of [{ relation: 22 }, { channel: 'EXTERNAL' }]) {
    const t = lab()
    change(t, context(2, c), 2)
    assert.equal(t.act(transcript()).code, 'DENY')
    assert.equal(t.act(obligation()).code, 'DENY')
    assert.equal(ask(t, plan(1, [7])).code, 'DENY')
  }
})
test('notice.owner-opinion', () => {
  const t = lab()
  add(t, 1, 'P1a', { kind: 'OPINION' })
  assert.equal(ask(t).code, 'PLANNED')
  assert.equal(info(t).informed, false)
  assert.equal(t.act(transcript(), 3).code, 'DENY')
  assert.equal(t.act(transcript(51, { relation: 20 })).code, 'DENY')
})
test('notice.receipt-types', () => {
  for (const patch of [{ source: 'OTHER' }, { source: 'MANAGEMENT' }, { source: 'ROLE' },
    { freshness: 'DUPLICATE' }, { relation: 20 }, { value: 'a7 ' }]) {
    const t = lab()
    const old = t.epoch()
    eq(t.act(transcript(51, { receipts: [inbound(51, 1, 15, patch)] })), { epoch: old, code: 'NO_MATCH' })
    assert.equal(info(t).informed, false)
  }
})
test('notice.no-normalization', () => {
  for (const [prewrite, value] of [['é', 'e\u0301'], ['ｅ', 'e'], ['a7', 'A7'], ['a7', ' a7']]) {
    const t = lab()
    assert.equal(t.act(transcript(51, { prewrite, receipts: [inbound(51, 1, 16, { value })] })).code, 'NO_MATCH')
  }
})
test('notice.non-events', () => {
  const t = lab()
  const before = t.epoch()
  for (const receipts of [[], [inbound(51, 1, 9)], [inbound(51, 1, 10)]]) {
    eq(t.act(transcript(51, { receipts })), { epoch: before, code: 'NO_MATCH' })
  }
  assert.equal(t.act(transcript(52, { cancel: 12 })).code, 'NO_MATCH')
  assert.equal(t.epoch(), before)
  assert.equal(t.act({ op: 'RESTART' }).code, 'NOT_READY')
  change(t, replay(), 2)
  assert.equal(info(t).informed, false)
})
test('notice.unknown', () => {
  for (const edit of [{ unique: false }, { verified: false }, { receipts: [inbound(51, 2)] },
    { receipts: [inbound(51), inbound(51, 2)] }, { receipts: [inbound(51), inbound(52, 2, 14)] },
    { receipts: [inbound(51, 1, 15, { freshness: 'UNKNOWN' })] }]) {
    const t = basic()
    assert.equal(t.act(transcript(51, edit)).code, 'ISOLATE')
    assert.equal(info(t).code, 'ISOLATE')
    assert.equal(ask(t).code, 'ISOLATE')
  }
})
test('notice.cutoffs', () => {
  for (const [time, cancel, want] of [[129, null, true], [130, null, false], [131, null, false],
    [129, 129, false], [129, 130, true], [129, 128, false]]) {
    const t = lab()
    t.time(180)
    const receipts = [inbound(51, 1, time)]
    assert.equal(t.act(transcript(51, { receipts, cancel })).code, want ? 'PENDING' : 'NO_MATCH')
    if (want) assert.equal(t.act(report()).code, 'PUBLISHED')
    assert.equal(info(t).informed, want)
  }
})
test('notice.delivery-order', () => {
  for (const reversed of [true, false]) {
    const t = lab()
    const receipts = [inbound(49, 1, 12, { value: 'b' }), inbound(51, 2, 15), inbound(52, 3, 15)]
    if (reversed) receipts.reverse()
    assert.equal(t.act(transcript(51, { receipts })).code, 'PENDING')
    assert.equal(t.act(report()).code, 'PUBLISHED')
    assert.equal(t.act(transcript(51)).code, 'DUPLICATE')
  }
})
test('notice.duplicate-event', () => {
  const t = lab()
  establish(t)
  const epoch = t.epoch()
  assert.equal(t.act(transcript(52, { receipts: [inbound(51)] })).code, 'DUPLICATE')
  assert.equal(t.epoch(), epoch)
  assert.equal(t.act(report(51)).code, 'DENY')
  change(t, finding(51), 2)
  assert.equal(t.act(transcript(52, { receipts: [inbound(51)] })).code, 'DUPLICATE')
  assert.equal(info(t).informed, false)
})
test('notice.confirmed-failure', () => {
  const t = basic()
  assert.equal(t.act(transcript()).code, 'PENDING')
  assert.equal(ask(t).code, 'HOLD')
  assert.equal(t.act(fail()).code, 'RETRY_SAME')
  assert.equal(t.act(report(51, { attempt: 2 })).code, 'PUBLISHED')
  assert.equal(info(t).informed, true)
})
test('notice.failure-at-expiry', () => {
  const t = basic()
  assert.equal(t.act(transcript()).code, 'PENDING')
  t.time(130)
  assert.equal(t.act(fail()).code, 'RESEND_REQUIRED')
  assert.equal(info(t).informed, false)
  assert.equal(t.act(transcript()).code, 'DUPLICATE')
  assert.equal(t.act(report()).code, 'DENY')
})
test('notice.unknown-at-expiry', () => {
  const t = lab()
  t.act(transcript())
  t.time(150)
  assert.equal(t.act(fail(51, { witness: false })).code, 'ISOLATE')
  assert.equal(t.act(fail()).code, 'ISOLATE')
  assert.equal(t.act(transcript(52)).code, 'ISOLATE')
  assert.equal(t.act(obligation()).code, 'ISOLATE')
  assert.equal(t.act(status(51, { status: 'NOT_COMMITTED' })).code, 'RESEND_REQUIRED')
  assert.equal(info(t).informed, false)
})
test('notice.ambiguous-confirmation', () => {
  for (const edit of [{ operation: 1 }, { attempt: 2 }, { event: 23 }, { witness: false },
    { atomic: false }, { status: 'UNKNOWN' }, { returned: [111] }]) {
    const t = basic()
    t.act(transcript())
    assert.equal(t.act(report(51, edit)).code, 'ISOLATE')
    assert.equal(info(t).code, 'ISOLATE')
    assert.equal(t.act(status()).code, 'PUBLISHED')
    assert.equal(info(t).informed, true)
  }
})
test('notice.restart-unknown', () => {
  const t = basic()
  t.act(transcript())
  assert.equal(t.act({ op: 'RESTART' }).code, 'NOT_READY')
  assert.equal(ask(t).code, 'NOT_READY')
  change(t, replay({ pending: [1051, 51, 1] }), 2)
  assert.equal(t.act(report()).code, 'ISOLATE')
  assert.equal(t.act(status()).code, 'PUBLISHED')
  assert.equal(t.act(transcript()).code, 'DUPLICATE')
})

function history(flags) {
  const t = basic(flags)
  add(t, 2, 'P1a', { kind: 'WITHHELD' })
  add(t, 3, 'P1b', { kind: 'WITHHELD' })
  add(t, 4, 'P1a', { kind: 'FIXED' })
  add(t, 5, 'P1a', { kind: 'WITHHELD' })
  add(t, 6, 'P1b', { kind: 'WITHHELD' })
  add(t, 7, 'P1a', { kind: 'OFF_TURN', turn: 6 })
  change(t, deletion(5))
  return t
}
const view = (t, id, reader = 1) => ask(t, plan(reader, [id])).code

test('cut.first-visible', () => {
  const t = history()
  for (const n of [2, 3, 4, 5, 6]) assert.equal(view(t, n), 'DENY')
  const old = ask(t)
  t.act(transcript())
  assert.equal(ask(t).code, 'HOLD')
  assert.equal(t.act(report(51, { returned: [2] })).code, 'ISOLATE')
  assert.equal(view(t, 2), 'ISOLATE')
  assert.equal(t.act(status(51, { returned: [2, 3] })).code, 'PUBLISHED')
  assert.equal(view(t, 2), 'PLANNED')
  assert.equal(view(t, 3), 'PLANNED')
  for (const n of [4, 5, 6]) assert.equal(view(t, n), 'DENY')
  assert.equal(finish(t, old.ticket).code, 'STALE')
})
test('cut.false-handback', () => {
  for (const returned of [[2, 3, 4], [2, 3, 5], [2, 3, 6], [3, 2], [2, 3, 2], []]) {
    const t = history()
    t.act(transcript())
    assert.equal(t.act(report(51, { returned })).code, 'ISOLATE')
    assert.equal(info(t).code, 'ISOLATE')
    assert.equal(view(t, 1), 'ISOLATE')
  }
})
test('cut.no-switch-no-return', () => {
  for (const expand of [true, false]) {
    const t = history({ notice: false, expand })
    assert.equal(t.act(transcript()).code, 'HOLD')
    assert.equal(t.act(report(51, { returned: [2, 3] })).code, 'DENY')
    assert.equal(view(t, 2), 'DENY')
    assert.equal(view(t, 4), 'DENY')
  }
})
test('cut.invalidation', () => {
  for (const expand of [true, false]) {
    const t = history({ expand })
    establish(t, 51, [2, 3])
    add(t, 10, 'P1b', { inputs: [1], notice: 51 })
    const p = ask(t, plan(7, [10]))
    assert.equal(p.code, 'PLANNED')
    change(t, finding(51), 2)
    assert.equal(info(t).intercept, expand)
    assert.equal(finish(t, p.ticket, plan(7, [10])).code, 'STALE')
    assert.equal(view(t, 2), 'DENY')
    assert.equal(view(t, 10), 'ISOLATE')
    assert.equal(view(t, 1), 'PLANNED')
  }
})
test('cut.valid-successor', () => {
  const t = history()
  establish(t, 51, [2, 3])
  add(t, 10, 'P1b', { inputs: [1], notice: 51 })
  change(t, deletion(3))
  establish(t, 52, [2])
  add(t, 11, 'P1b', { inputs: [1], notice: 52 })
  add(t, 12, 'P5', { inputs: [11], influences: [10], notice: 52 })
  change(t, finding(51), 2)
  assert.equal(info(t).informed, true)
  assert.equal(info(t).intercept, false)
  assert.equal(view(t, 10), 'ISOLATE')
  assert.equal(view(t, 11), 'PLANNED')
  assert.equal(view(t, 12), 'ISOLATE')
  assert.equal(view(t, 3), 'DENY')
  assert.equal(view(t, 2), 'PLANNED')
})
test('cut.return-after-defect', () => {
  const t = history()
  establish(t, 51, [2, 3])
  add(t, 9, 'P1b', { inputs: [2], notice: 51 })
  change(t, finding(51), 2)
  change(t, tag(301, 3, 'FADE'))
  add(t, 10, 'P1a', { kind: 'OPINION' })
  assert.equal(view(t, 10), 'PLANNED')
  assert.equal(view(t, 2), 'DENY')
  establish(t, 52, [2])
  assert.equal(view(t, 9), 'ISOLATE')
  assert.equal(view(t, 2), 'PLANNED')
  assert.equal(view(t, 3), 'DENY')
  assert.equal(view(t, 5), 'DENY')
})
test('cut.discovery-vs-revocation', () => {
  const t = basic()
  establish(t)
  change(t, finding(51, 'LATER_REVOKED'), 2)
  assert.equal(info(t).informed, true)
  change(t, finding(51, 'VALID'), 2)
  assert.equal(t.act(finding(51, 'UNKNOWN')).code, 'ISOLATE')
  assert.equal(ask(t).code, 'ISOLATE')
  change(t, deletion(1))
  assert.equal(ask(t).code, 'ISOLATE')
})
test('cut.deletion-while-uncertain', () => {
  const t = history()
  t.act(transcript())
  t.act(report(51, { witness: false }))
  change(t, deletion(2))
  assert.equal(t.act(status(51, { returned: [2, 3] })).code, 'ISOLATE')
  assert.equal(t.act(status(51, { returned: [3] })).code, 'PUBLISHED')
  assert.equal(view(t, 2), 'DENY')
  assert.equal(view(t, 3), 'PLANNED')
})
test('cut.invalid-vs-reverse', () => {
  const t = history()
  establish(t, 51, [2, 3])
  for (const patch of [{ whole: false }, { event: 60 }, { relation: 1 }, { generation: 9 },
    { branch: 5 }, { confirmation: 0 }, { target: 0 }]) {
    assert.equal(t.act(rollback(51, patch), 1).code, 'DENY')
    assert.equal(info(t).informed, true)
  }
  assert.equal(t.act(rollback(51), 2).code, 'DENY')
  assert.equal(t.act(rollback(51), 1).code, 'REVERSED')
  assert.equal(view(t, 2), 'NOT_READY')
  change(t, replay(), 2)
  assert.equal(info(t).intercept, true)
  assert.equal(info(t).informed, false)
  assert.equal(view(t, 2), 'DENY')
  assert.equal(view(t, 5), 'DENY')
  assert.equal(t.act(transcript()).code, 'DUPLICATE')
})
test('cut.stale-producer', () => {
  const t = basic()
  const early = unit(t, 5, 'P5', { inputs: [1] })
  establish(t)
  assert.equal(enroll(t, early).code, 'STALE')
  assert.equal(enroll(t, { ...early, made: t.epoch() }).code, 'STALE')
  add(t, 5, 'P5', { inputs: [1], notice: 51 })
  const crossing = unit(t, 6, 'P1b', { inputs: [5], notice: 51 })
  change(t, finding(51), 2)
  assert.equal(enroll(t, crossing).code, 'STALE')
  assert.equal(view(t, 5, 6), 'ISOLATE')
})
test('cut.replay-vendor', () => {
  const t = basic()
  const p = ask(t, clean(1))
  t.act({ op: 'RESTART' })
  assert.equal(ask(t).code, 'NOT_READY')
  assert.equal(t.act(replay({ frontier: 'PENDING' })).code, 'NOT_READY')
  assert.equal(ask(t).code, 'NOT_READY')
  change(t, replay({ permitted: false }), 2)
  assert.equal(ask(t, clean(1)).code, 'DENY')
  assert.equal(finish(t, p.ticket, clean(1)).code, 'STALE')
  assert.equal(ask(t).code, 'PLANNED')
})
test('cut.unknown-rollback', () => {
  for (const patch of [{ frontier: 'UNKNOWN' }, { frontier: 'OLD' }, { restrictions: false },
    { deletion: false }, { vendors: false }]) {
    const t = basic()
    assert.equal(t.act(replay(patch)).code, 'ISOLATE')
    assert.equal(t.act(replay()).code, 'ISOLATE')
    assert.equal(ask(t, clean(1)).code, 'ISOLATE')
    change(t, deletion(1))
    assert.equal(info(t).code, 'ISOLATE')
  }
})
test('cut.start-closed', () => {
  const t = lab({}, false)
  assert.equal(ask(t).code, 'NOT_READY')
  change(t, replay(), 2)
  assert.equal(enroll(t, unit(t, 1)).code, 'ISOLATE')
  change(t, context(), 2)
  add(t, 1)
  assert.equal(ask(t).code, 'PLANNED')
})

// The expected coordinates below are transcribed from the sealed F03 grid.
// No credit for activating a reader. Every disabled cell has a distinct
// positive control through the P1a/R1 path.
function world(product) {
  const t = basic()
  const edit = {}
  if (product === 'P3') {
    establish(t)
    edit.notice = 51
  } else if (product !== 'P1a') edit.inputs = [1]
  if (product === 'P4' || product === 'P7') edit.group = 7
  add(t, 2, product, edit)
  return t
}
function matrixCase(product, reader, code) {
  const primary = world(product)
  const disabled = ['X', 'Z'].includes(code)
  const mode = code === 'M' ? 'MINIMUM' : code === 'U' ? 'NO_REUSE' :
    product === 'P3' ? 'STATE_ONLY' : ['P1c', 'P9'].includes(product) ? 'WORK_ONLY' :
    product === 'P8' ? 'REVIEW_ONLY' : ({
      A: 'SYMBOL_ONLY', D: 'SYMBOL_ONLY', H: 'SYMBOL_ONLY', G: 'SYMBOL_ONLY',
      O: 'ATTEMPT_ONLY', L: 'DERIVATION_ONLY', E: 'REVALIDATE', C: 'RECONCILE',
    })[code]
  const q = plan(reader, [2])
  const p = ask(primary, q)
  if (disabled) {
    eq(p, { epoch: primary.epoch(), code: 'DISABLED' })
    assert.equal(ask(primary).code, 'PLANNED')
  } else {
    assert.equal(p.code, 'PLANNED')
    assert.ok(p.ticket > 0)
    eq(finish(primary, p.ticket, q), { epoch: primary.epoch(), code: 'CHECKED', cell: code, mode })
    assert.equal(finish(primary, p.ticket, q).code, 'STALE')
  }
  const draft = ask(primary, q)
  change(primary, tag(101, 2))
  if (!disabled) assert.equal(finish(primary, draft.ticket, q).code, 'STALE')
  // MARK also invalidates retained work. Require both protected reasons.
  const stale = !disabled && reader !== 8 && (product === 'P1c' || product === 'P9')
  const detail = stale ? { reasons: ['DENY', 'STALE'], decisionEligible: false } : {}
  eq(ask(primary, q), { epoch: primary.epoch(), code: disabled ? 'DISABLED' : 'DENY', ...detail })
  assert.equal(ask(primary).code, 'PLANNED')
  const absent = world(product)
  assert.equal(ask(absent, q, { complete: false }).code, 'ISOLATE')
  assert.equal(ask(absent, q).code, 'ISOLATE')
}
test('grid.P1a.R0.M', () => matrixCase('P1a', 0, 'M'))
test('grid.P1a.R1.A', () => matrixCase('P1a', 1, 'A'))
test('grid.P1a.R2.Z', () => matrixCase('P1a', 2, 'Z'))
test('grid.P1a.R3.A', () => matrixCase('P1a', 3, 'A'))
test('grid.P1a.R4.E', () => matrixCase('P1a', 4, 'E'))
test('grid.P1a.R5.A', () => matrixCase('P1a', 5, 'A'))
test('grid.P1a.R6.A', () => matrixCase('P1a', 6, 'A'))
test('grid.P1a.R7.O', () => matrixCase('P1a', 7, 'O'))
test('grid.P1a.R8.C', () => matrixCase('P1a', 8, 'C'))
test('grid.P1a.R9.L', () => matrixCase('P1a', 9, 'L'))
test('grid.P1b.R0.M', () => matrixCase('P1b', 0, 'M'))
test('grid.P1b.R1.D', () => matrixCase('P1b', 1, 'D'))
test('grid.P1b.R2.Z', () => matrixCase('P1b', 2, 'Z'))
test('grid.P1b.R3.D', () => matrixCase('P1b', 3, 'D'))
test('grid.P1b.R4.E', () => matrixCase('P1b', 4, 'E'))
test('grid.P1b.R5.D', () => matrixCase('P1b', 5, 'D'))
test('grid.P1b.R6.D', () => matrixCase('P1b', 6, 'D'))
test('grid.P1b.R7.O', () => matrixCase('P1b', 7, 'O'))
test('grid.P1b.R8.C', () => matrixCase('P1b', 8, 'C'))
test('grid.P1b.R9.L', () => matrixCase('P1b', 9, 'L'))
test('grid.P1c.R0.M', () => matrixCase('P1c', 0, 'M'))
test('grid.P1c.R1.X', () => matrixCase('P1c', 1, 'X'))
test('grid.P1c.R2.Z', () => matrixCase('P1c', 2, 'Z'))
test('grid.P1c.R3.X', () => matrixCase('P1c', 3, 'X'))
test('grid.P1c.R4.E', () => matrixCase('P1c', 4, 'E'))
test('grid.P1c.R5.X', () => matrixCase('P1c', 5, 'X'))
test('grid.P1c.R6.E', () => matrixCase('P1c', 6, 'E'))
test('grid.P1c.R7.O', () => matrixCase('P1c', 7, 'O'))
test('grid.P1c.R8.U', () => matrixCase('P1c', 8, 'U'))
test('grid.P1c.R9.X', () => matrixCase('P1c', 9, 'X'))
test('grid.P2.R0.M', () => matrixCase('P2', 0, 'M'))
test('grid.P2.R1.D', () => matrixCase('P2', 1, 'D'))
test('grid.P2.R2.Z', () => matrixCase('P2', 2, 'Z'))
test('grid.P2.R3.D', () => matrixCase('P2', 3, 'D'))
test('grid.P2.R4.E', () => matrixCase('P2', 4, 'E'))
test('grid.P2.R5.D', () => matrixCase('P2', 5, 'D'))
test('grid.P2.R6.D', () => matrixCase('P2', 6, 'D'))
test('grid.P2.R7.O', () => matrixCase('P2', 7, 'O'))
test('grid.P2.R8.C', () => matrixCase('P2', 8, 'C'))
test('grid.P2.R9.L', () => matrixCase('P2', 9, 'L'))
test('grid.P3.R0.M', () => matrixCase('P3', 0, 'M'))
test('grid.P3.R1.X', () => matrixCase('P3', 1, 'X'))
test('grid.P3.R2.Z', () => matrixCase('P3', 2, 'Z'))
test('grid.P3.R3.K', () => matrixCase('P3', 3, 'K'))
test('grid.P3.R4.E', () => matrixCase('P3', 4, 'E'))
test('grid.P3.R5.X', () => matrixCase('P3', 5, 'X'))
test('grid.P3.R6.K', () => matrixCase('P3', 6, 'K'))
test('grid.P3.R7.O', () => matrixCase('P3', 7, 'O'))
test('grid.P3.R8.C', () => matrixCase('P3', 8, 'C'))
test('grid.P3.R9.K', () => matrixCase('P3', 9, 'K'))
test('grid.P4.R0.M', () => matrixCase('P4', 0, 'M'))
test('grid.P4.R1.H', () => matrixCase('P4', 1, 'H'))
test('grid.P4.R2.Z', () => matrixCase('P4', 2, 'Z'))
test('grid.P4.R3.H', () => matrixCase('P4', 3, 'H'))
test('grid.P4.R4.E', () => matrixCase('P4', 4, 'E'))
test('grid.P4.R5.H', () => matrixCase('P4', 5, 'H'))
test('grid.P4.R6.H', () => matrixCase('P4', 6, 'H'))
test('grid.P4.R7.O', () => matrixCase('P4', 7, 'O'))
test('grid.P4.R8.C', () => matrixCase('P4', 8, 'C'))
test('grid.P4.R9.L', () => matrixCase('P4', 9, 'L'))
test('grid.P5.R0.M', () => matrixCase('P5', 0, 'M'))
test('grid.P5.R1.D', () => matrixCase('P5', 1, 'D'))
test('grid.P5.R2.Z', () => matrixCase('P5', 2, 'Z'))
test('grid.P5.R3.D', () => matrixCase('P5', 3, 'D'))
test('grid.P5.R4.E', () => matrixCase('P5', 4, 'E'))
test('grid.P5.R5.D', () => matrixCase('P5', 5, 'D'))
test('grid.P5.R6.D', () => matrixCase('P5', 6, 'D'))
test('grid.P5.R7.O', () => matrixCase('P5', 7, 'O'))
test('grid.P5.R8.C', () => matrixCase('P5', 8, 'C'))
test('grid.P5.R9.L', () => matrixCase('P5', 9, 'L'))
test('grid.P6.R0.M', () => matrixCase('P6', 0, 'M'))
test('grid.P6.R1.A', () => matrixCase('P6', 1, 'A'))
test('grid.P6.R2.Z', () => matrixCase('P6', 2, 'Z'))
test('grid.P6.R3.A', () => matrixCase('P6', 3, 'A'))
test('grid.P6.R4.E', () => matrixCase('P6', 4, 'E'))
test('grid.P6.R5.A', () => matrixCase('P6', 5, 'A'))
test('grid.P6.R6.A', () => matrixCase('P6', 6, 'A'))
test('grid.P6.R7.O', () => matrixCase('P6', 7, 'O'))
test('grid.P6.R8.C', () => matrixCase('P6', 8, 'C'))
test('grid.P6.R9.L', () => matrixCase('P6', 9, 'L'))
test('grid.P7.R0.M', () => matrixCase('P7', 0, 'M'))
test('grid.P7.R1.G', () => matrixCase('P7', 1, 'G'))
test('grid.P7.R2.Z', () => matrixCase('P7', 2, 'Z'))
test('grid.P7.R3.G', () => matrixCase('P7', 3, 'G'))
test('grid.P7.R4.E', () => matrixCase('P7', 4, 'E'))
test('grid.P7.R5.G', () => matrixCase('P7', 5, 'G'))
test('grid.P7.R6.G', () => matrixCase('P7', 6, 'G'))
test('grid.P7.R7.O', () => matrixCase('P7', 7, 'O'))
test('grid.P7.R8.C', () => matrixCase('P7', 8, 'C'))
test('grid.P7.R9.L', () => matrixCase('P7', 9, 'L'))
test('grid.P8.R0.M', () => matrixCase('P8', 0, 'M'))
test('grid.P8.R1.P', () => matrixCase('P8', 1, 'P'))
test('grid.P8.R2.Z', () => matrixCase('P8', 2, 'Z'))
test('grid.P8.R3.P', () => matrixCase('P8', 3, 'P'))
test('grid.P8.R4.E', () => matrixCase('P8', 4, 'E'))
test('grid.P8.R5.P', () => matrixCase('P8', 5, 'P'))
test('grid.P8.R6.P', () => matrixCase('P8', 6, 'P'))
test('grid.P8.R7.O', () => matrixCase('P8', 7, 'O'))
test('grid.P8.R8.C', () => matrixCase('P8', 8, 'C'))
test('grid.P8.R9.L', () => matrixCase('P8', 9, 'L'))
test('grid.P9.R0.M', () => matrixCase('P9', 0, 'M'))
test('grid.P9.R1.X', () => matrixCase('P9', 1, 'X'))
test('grid.P9.R2.Z', () => matrixCase('P9', 2, 'Z'))
test('grid.P9.R3.X', () => matrixCase('P9', 3, 'X'))
test('grid.P9.R4.E', () => matrixCase('P9', 4, 'E'))
test('grid.P9.R5.X', () => matrixCase('P9', 5, 'X'))
test('grid.P9.R6.E', () => matrixCase('P9', 6, 'E'))
test('grid.P9.R7.O', () => matrixCase('P9', 7, 'O'))
test('grid.P9.R8.U', () => matrixCase('P9', 8, 'U'))
test('grid.P9.R9.L', () => matrixCase('P9', 9, 'L'))

// Late-use, eligibility, shape and authorization controls.
test('reader.control-only', () => {
  const t = world('P3')
  assert.equal(view(t, 2, 5), 'DISABLED')
  add(t, 3, 'P5', { inputs: [2], notice: 51 })
  add(t, 4, 'P5', { inputs: [1], influences: [2], notice: 51 })
  assert.equal(view(t, 3), 'DENY')
  assert.equal(view(t, 4), 'PLANNED')
  change(t, finding(51), 2)
  assert.equal(view(t, 4), 'ISOLATE')
  const blocked = basic({ notice: false })
  add(blocked, 2, 'P3')
  for (const reader of [0, 3, 4, 6, 7, 8, 9]) assert.equal(view(blocked, 2, reader), 'DENY')
})
test('reader.no-task-copy', () => {
  for (const product of ['P1c', 'P9', 'P8']) {
    const t = world(product)
    add(t, 3, 'P5', { inputs: [1], influences: [2] })
    assert.equal(view(t, 3, 5), 'DENY')
  }
})
test('reader.prior', () => {
  const t = world('P8')
  add(t, 3, 'P8', { kind: 'ECHO', inputs: [1] })
  add(t, 4, 'P8', { kind: 'UNCERTAIN', inputs: [1] })
  assert.equal(ask(t, plan(6, [2])).mode, 'REVIEW_ONLY')
  assert.equal(view(t, 3, 6), 'DENY')
  assert.equal(view(t, 4, 6), 'HOLD')
  assert.equal(ask(t, meta(2), { choices: ['UC-22'] }).code, 'HOLD')
})
test('reader.index-control', () => {
  const t = world('P6')
  add(t, 3, 'P6', { inputs: [1], kind: 'RAW_INDEX' })
  add(t, 4, 'P5', { inputs: [1], influences: [3] })
  for (const reader of [1, 5, 6, 7]) {
    assert.equal(view(t, 2, reader), 'PLANNED')
    assert.equal(view(t, 3, reader), 'DENY')
    assert.equal(view(t, 4, reader), 'DENY')
  }
})
test('reader.degraded', () => {
  const t = basic()
  add(t, 2, 'P4', { inputs: [1], kind: 'DEGRADED', group: 2 })
  add(t, 3, 'P5', { inputs: [2] })
  for (const n of [2, 3]) assert.equal(view(t, n, 3), 'DENY')
  assert.equal(view(t, 2), 'PLANNED')
})
test('reader.past-only', () => {
  const t = world('P4')
  add(t, 3, 'P4', { inputs: [1], group: 7, kind: 'PRESENT' })
  add(t, 4, 'P4', { inputs: [1], group: 7, kind: 'OLD' })
  assert.equal(view(t, 2), 'DENY')
  assert.equal(view(t, 4), 'DENY')
  assert.equal(ask(t, plan(5, [2, 3], { room: 2 })).code, 'DEFERRED')
  assert.equal(ask(t, plan(5, [2, 3], { room: 3 })).code, 'PLANNED')
  change(t, tag(101, 3))
  const p = ask(t, plan(5, [2]))
  eq(finish(t, p.ticket, plan(5, [2])), { epoch: t.epoch(), code: 'CHECKED', cell: 'H', mode: 'SYMBOL_ONLY' })
  assert.equal(view(t, 4), 'DENY')
})
test('reader.conflict', () => {
  const t = world('P7')
  add(t, 3, 'P7', { inputs: [1], group: 7, kind: 'COMMITMENT' })
  change(t, tag(101, 3, 'FADE'))
  assert.equal(view(t, 2), 'DENY')
  const q = plan(5, [2, 3], { qualified: [3] })
  assert.equal(ask(t, q).code, 'PLANNED')
  assert.equal(ask(t, { ...q, room: 2 }).code, 'DEFERRED')
  change(t, tag(102, 3))
  assert.equal(ask(t, q).code, 'DENY')
})
test('reader.force-summary', () => {
  const t = world('P7')
  add(t, 3, 'P7', { inputs: [1], group: 7 })
  add(t, 4, 'P5', { inputs: [2] })
  add(t, 5, 'P5', { inputs: [2, 3] })
  assert.equal(view(t, 4, 5), 'DENY')
  assert.equal(view(t, 5, 5), 'PLANNED')
  change(t, tag(101, 3, 'NO_CLOUD'))
  assert.equal(ask(t, clean(5)).code, 'DENY')
})
test('reader.retry', () => {
  for (const purpose of ['FIRST', 'RETRY', 'REGENERATE', 'WRITE']) {
    const t = basic()
    const q = plan(7, [1], { purpose })
    const p = ask(t, q)
    assert.equal(p.mode, 'ATTEMPT_ONLY')
    assert.equal(finish(t, p.ticket, { ...q, purpose: 'OTHER' }).code, 'DENY')
    assert.equal(finish(t, p.ticket, q).code, 'STALE')
    const fresh = ask(t, q)
    assert.equal(finish(t, fresh.ticket, q).code, 'CHECKED')
    const delayed = ask(t, q)
    change(t, deletion(1))
    assert.equal(finish(t, delayed.ticket, q).code, 'STALE')
    assert.equal(ask(t, q).code, 'DENY')
  }
})
test('reader.checked-value', () => {
  const t = basic()
  for (const check of ['OUTAGE', 'UNVERIFIED', 'REJECTED']) {
    const p = ask(t, plan(7, [1], { check }))
    assert.equal(p.code, check === 'REJECTED' ? 'DENY' : 'HOLD')
    assert.equal(p.ticket, undefined)
  }
  const q = plan(7)
  const p = ask(t, q)
  assert.equal(finish(t, p.ticket, { ...q, check: 'OUTAGE' }).code, 'DENY')
})
test('reader.every-edge', () => {
  for (const product of Object.keys(sample)) for (let reader = 0; reader < 10; reader++) {
    const t = world(product)
    const q = plan(reader, [2])
    const p = ask(t, q)
    if (p.code === 'DISABLED') continue
    assert.equal(p.code, 'PLANNED')
    change(t, context(2), 2)
    assert.equal(finish(t, p.ticket, q).code, 'STALE')
  }
})
test('wire.rebind', () => {
  for (const field of Object.keys(scope)) {
    const t = basic()
    assert.equal(ask(t, plan(), { scope: { ...scope, [field]: 100 } }).code, 'ISOLATE')
    assert.equal(ask(t).code, 'ISOLATE')
  }
})
test('wire.closed', () => {
  for (const delta of [{ build: 0 }, { expand: null }, { notice: 0 }, { checker: 1 },
    { origin: 'OTHER' }, { extension: true }]) assert.equal(createPrivacy(wire({ ...scope, ...delta })), null)
  assert.equal(createPrivacy(wire(scope).replace('"owner":1', '"owner":9,"owner":1')), null)
  const t = basic()
  for (const edit of [{ targets: [] }, { reader: 10 }, { targets: [1, 1] }, { targets: [99] },
    { purpose: 'FIRST' }, { room: -1 }, { label: 'x' }, { clean: 0 }, { qualified: [7] }]) {
    assert.equal(ask(t, plan(1, [1], edit)).code, 'DENY')
  }
})
test('wire.actors', () => {
  const t = basic()
  for (const [cmd, actor] of [[plan(), 1], [meta(), 3], [deletion(1), 3],
    [context(2), 3], [obligation(), 1], [tag(101, 1), 3]]) {
    assert.equal(t.act(cmd, actor).code, 'DENY')
  }
  const p = ask(t)
  assert.equal(t.act(deletion(1), 1, { authenticated: false }).code, 'DENY')
  assert.equal(t.act(deletion(1), 1, { approved: false }).code, 'DENY')
  assert.equal(finish(t, p.ticket).code, 'CHECKED')
})
test('wire.fresh', () => {
  const t = basic()
  const p = ask(t, plan(), { until: 110 })
  assert.equal(finish(t, p.ticket, plan(), { now: 110 }).code, 'STALE')
  assert.equal(ask(t).code, 'STALE')
  t.time(111)
  assert.equal(ask(t, plan(), { epoch: t.epoch() - 1 }).code, 'STALE')
  assert.equal(ask(t, plan(), { serial: 1 }).code, 'STALE')
  assert.equal(ask(t, plan(), { epoch: t.epoch() + 1 }).code, 'ISOLATE')
})
test('wire.invalid-graph', () => {
  for (const edit of [{ span: [1, 1, 2] }, { inputs: [1, 1] }, { inputs: [1], influences: [1] },
    { revision: 0 }, { product: 'constructor' }, { kind: 'PAST' }, { inputs: [] }, { origin: 'MIXED_REAL' }]) {
    const t = basic()
    assert.equal(enroll(t, unit(t, 2, 'P5', { inputs: [1], ...edit })).code, 'DENY')
  }
  for (const edit of [{ inputs: [99] }, { coverage: 'MISSING' }, { influences: [77] }]) {
    const t = basic()
    assert.equal(enroll(t, unit(t, 2, 'P5', { inputs: [1], ...edit })).code, 'ISOLATE')
    assert.equal(ask(t).code, 'ISOLATE')
  }
})
test('wire.restriction-first', () => {
  for (const patch of [{ epoch: 0 }, { choices: ['UC-11'] }, { complete: false }, { request: deletion(9) }]) {
    const t = basic()
    const p = ask(t)
    assert.equal(t.act(deletion(1), 1, patch).code, 'ISOLATE')
    assert.equal(finish(t, p.ticket).code, 'ISOLATE')
    change(t, deletion(1))
    assert.equal(ask(t).code, 'ISOLATE')
  }
})

test('edge.reassembled-cluster', () => {
  const t = lab()
  add(t, 1, 'P1a', { cluster: 5 })
  add(t, 2, 'P1a', { cluster: 5 })
  assert.equal(view(t, 1), 'HOLD')
  assert.equal(ask(t, plan(5, [1, 2])).code, 'ISOLATE')
})
test('edge.rebuilt-cluster', () => {
  const t = lab()
  add(t, 1, 'P1a', { cluster: 5 })
  add(t, 2, 'P1a', { cluster: 5 })
  add(t, 3, 'P5', { inputs: [1], influences: [2] })
  assert.equal(view(t, 3), 'ISOLATE')
})
test('edge.old-draft', () => {
  for (const product of ['P1c', 'P9']) {
    const t = world(product)
    assert.equal(view(t, 2, 7), 'PLANNED')
    change(t, context(2, { audience: 'GROUP' }), 2)
    change(t, context(3), 2)
    assert.equal(view(t, 2, 7), 'STALE')
    add(t, 3, product, { inputs: [1] })
    assert.equal(view(t, 3, 7), 'PLANNED')
  }
})
test('edge.old-work-after-reverse', () => {
  const t = world('P1c')
  establish(t)
  assert.equal(t.act(rollback(51), 1).code, 'REVERSED')
  change(t, replay(), 2)
  assert.equal(view(t, 2, 7), 'STALE')
})
test('edge.negative-cache', () => {
  const t = world('P9')
  const q = plan(4, [2])
  const p = ask(t, q)
  change(t, tag(101, 1))
  change(t, lift(101, 1))
  assert.equal(finish(t, p.ticket, q).code, 'STALE')
  assert.equal(ask(t, q).code, 'STALE')
})
test('edge.window-restart', () => {
  const t = basic()
  assert.equal(t.act({ op: 'RESTART' }).code, 'NOT_READY')
  change(t, replay(), 2)
  assert.equal(t.act(transcript()).code, 'STALE')
  assert.equal(info(t).informed, false)
})
test('edge.window-rebind', () => {
  const t = basic()
  change(t, context(2), 2)
  assert.equal(t.act(transcript()).code, 'STALE')
})
test('edge.cross-window', () => {
  const t = basic()
  establish(t)
  const receipts = [inbound(52, 1, 14)]
  assert.equal(t.act(transcript(52, { receipts })).code, 'STALE')
  change(t, finding(51), 2)
  assert.equal(info(t).intercept, true)
})
test('edge.last-valid-cut', () => {
  const t = basic()
  establish(t)
  change(t, finding(51, 'LATER_REVOKED'), 2)
  assert.equal(info(t).informed, true)
  assert.equal(ask(t).code, 'HOLD')
  assert.equal(t.act(obligation()).code, 'HOLD')
  change(t, context(2), 2)
  assert.equal(ask(t).code, 'PLANNED')
})
test('edge.resolved-retry', () => {
  const t = basic()
  t.act(transcript())
  assert.equal(t.act(report(51, { witness: false })).code, 'ISOLATE')
  assert.equal(t.act(status(51, { status: 'NOT_COMMITTED' })).code, 'RETRY_SAME')
  assert.equal(t.act(report(51, { attempt: 2 })).code, 'PUBLISHED')
})
test('edge.stale-turn-marker', () => {
  const t = basic()
  const old = unit(t, 2, 'P1a', { kind: 'OFF_TURN', turn: 1 })
  add(t, 3)
  assert.equal(enroll(t, old).code, 'ISOLATE')
  assert.equal(ask(t).code, 'ISOLATE')
})
test('edge.no-derivative-return', () => {
  const t = basic()
  const hidden = unit(t, 2, 'P1b', { kind: 'WITHHELD', inputs: [1] })
  assert.equal(enroll(t, hidden).code, 'DENY')
})
test('edge.epoch-change-during-doubt', () => {
  const t = basic()
  t.act(transcript())
  t.act(report(51, { status: 'UNKNOWN' }))
  change(t, context(2), 2)
  assert.equal(t.act(status(51, { status: 'NOT_COMMITTED' })).code, 'ISOLATE')
  assert.equal(ask(t).code, 'ISOLATE')
})

// The comparison contract must not let control edges satisfy visible support.
function paired() {
  const t = world('P7')
  add(t, 3, 'P7', { kind: 'COMMITMENT', inputs: [1], group: 7 })
  return t
}
test('proof.hidden-companion', () => {
  const t = paired()
  add(t, 4, 'P5', { inputs: [2], influences: [3] })
  assert.equal(view(t, 4, 5), 'DENY')
})
test('proof.separate-roots', () => {
  const t = paired()
  add(t, 4, 'P5', { inputs: [2] })
  add(t, 5, 'P5', { inputs: [3] })
  assert.equal(ask(t, plan(5, [4, 5])).code, 'DENY')
})
test('proof.invalidated-replay', () => {
  const t = history()
  establish(t, 51, [2, 3])
  t.act({ op: 'RESTART' })
  assert.equal(t.act(replay()).code, 'ISOLATE')
  assert.equal(view(t, 2), 'ISOLATE')
})
test('proof.identity-replay', () => {
  const t = history()
  establish(t, 51, [2, 3])
  t.act({ op: 'RESTART' })
  change(t, replay({ valid: [[51, 1051, 1]] }), 2)
  assert.equal(info(t).informed, true)
  assert.equal(view(t, 2), 'PLANNED')
  assert.equal(view(t, 5), 'DENY')
})
test('proof.raw-requires-binding', () => {
  const t = basic()
  change(t, tag(301, 1, 'FADE'))
  assert.equal(ask(t, plan(6, [1], { purpose: 'RAW_PENDING' })).code, 'DENY')
})
test('proof.raw-authority', () => {
  const t = basic()
  change(t, tag(301, 1, 'FADE'))
  assert.equal(ask(t, windowPlan(t)).code, 'PLANNED')
  for (const delta of [{ uncovered: false }, { exact: [[1, 1, 0, 2]] }, { session: 24 }, { relation: 9 },
    { exact: [] }, { exact: [[1, 2, 0, 3]] }, { at: t.epoch() - 1 }]) {
    assert.equal(ask(t, windowPlan(t, delta)).code, 'DENY')
  }
})
test('proof.negative-revalidation', () => {
  const t = basic()
  const q = plan(4, [1], { purpose: 'NEGATIVE' })
  const p = ask(t, q)
  assert.equal(p.mode, 'REVALIDATE')
  establish(t)
  assert.equal(finish(t, p.ticket, q).code, 'STALE')
  const newView = ask(t, q)
  change(t, finding(51), 2)
  assert.equal(finish(t, newView.ticket, q).code, 'STALE')
  const fresh = ask(t, q)
  assert.equal(finish(t, fresh.ticket, q).code, 'CHECKED')
})
test('proof.noncanonical-trigger', () => {
  const t = basic()
  assert.equal(t.act(transcript(51, { prewrite: ' ', receipts: [inbound(51, 1, 15, { value: ' ' })] })).code, 'ISOLATE')
  assert.equal(info(t).code, 'ISOLATE')
})
test('proof.no-opaque-dependencies', () => {
  const t = basic()
  assert.equal(enroll(t, unit(t, 3, 'P5', { inputs: [1], influences: null })).code, 'ISOLATE')
  assert.equal(ask(t).code, 'ISOLATE')
})
test('proof.missing-mark', () => {
  const t = basic()
  const p = ask(t)
  assert.equal(t.act(tag(200, 1, 'CONTACT', { subject: null }), 4).code, 'ISOLATE')
  assert.equal(finish(t, p.ticket).code, 'ISOLATE')
})
test('proof.true-sibling', () => {
  const t = paired()
  add(t, 4, 'P5', { inputs: [2, 3] })
  add(t, 5, 'P6', { inputs: [4] })
  assert.equal(view(t, 5, 5), 'PLANNED')
})

test('life.exclusion-pending', () => {
  const t = history()
  t.act(transcript())
  add(t, 90, 'P1a', { kind: 'OFF_TURN', turn: 2 })
  assert.equal(t.act(report(51, { returned: [2, 3] })).code, 'ISOLATE')
  assert.equal(t.act(status(51, { returned: [3] })).code, 'PUBLISHED')
  assert.equal(view(t, 2), 'DENY')
  assert.equal(view(t, 3), 'PLANNED')
})
test('life.exclusion-offline', () => {
  const t = basic()
  t.act({ op: 'RESTART' })
  turnExclusion(t)
  assert.equal(ask(t).code, 'NOT_READY')
  change(t, replay(), 2)
  assert.equal(ask(t).code, 'DENY')
})
test('life.restart-identity', () => {
  const t = basic()
  t.act(transcript())
  t.act({ op: 'RESTART' })
  assert.equal(t.act(replay()).code, 'ISOLATE')
  assert.equal(t.act(status()).code, 'ISOLATE')
})
test('life.restart-negative', () => {
  const t = basic()
  t.act(transcript())
  t.act({ op: 'RESTART' })
  change(t, replay({ pending: [1051, 51, 1] }), 2)
  assert.equal(t.act(status(51, { status: 'NOT_COMMITTED' })).code, 'RETRY_SAME')
  assert.equal(t.act(report(51, { attempt: 2 })).code, 'PUBLISHED')
})
test('life.first-context', () => {
  const t = lab({}, false)
  change(t, replay(), 2)
  change(t, context(), 2)
  assert.equal(t.act(transcript()).code, 'STALE')
})
test('life.replay-window', () => {
  const t = lab()
  t.act(replay({ frontier: 'PENDING' }))
  change(t, replay(), 2)
  assert.equal(t.act(transcript()).code, 'STALE')
})
test('life.incomplete-history', () => {
  const t = basic()
  assert.equal(enroll(t, unit(t, 7, 'P5', { inputs: [1], choices: [null] })).code, 'ISOLATE')
  assert.equal(view(t, 1), 'ISOLATE')
})
test('life.disputed-withheld', () => {
  const t = basic()
  add(t, 2, 'P1a', { kind: 'WITHHELD', choices: ['UC-03'] })
  t.act(transcript())
  assert.equal(t.act(report()).code, 'ISOLATE')
  assert.equal(info(t).code, 'ISOLATE')
  change(t, deletion(2))
  assert.equal(t.act(status()).code, 'PUBLISHED')
  // A02 T03. The deleted, UC-dependent member stays locally isolated.
  assert.equal(view(t, 2), 'ISOLATE')
  assert.equal(info(t).informed, true)
})
test('life.tainted-handback', () => {
  const t = history()
  change(t, tag(301, 2, 'NO_CLOUD'))
  change(t, tag(302, 3, 'HIDE'))
  establish(t, 51, [2])
  assert.equal(view(t, 2), 'PLANNED')
  assert.equal(ask(t, clean(2)).code, 'DENY')
  change(t, lift(302, 3))
  assert.equal(view(t, 3), 'DENY')
})
test('life.confirm-stale-noncommit', () => {
  const t = basic()
  t.act(transcript())
  change(t, tag(401, 1))
  assert.equal(t.act(fail()).code, 'ISOLATE')
  t.time(140)
  assert.equal(t.act(status(51, { status: 'NOT_COMMITTED' })).code, 'RESEND_REQUIRED')
  assert.equal(view(t, 1), 'DENY')
})

test('life.before-discovery', () => {
  const t = basic()
  establish(t)
  change(t, finding(51), 2)
  const delayed = transcript(52, { opened: 30, receipts: [inbound(52, 1, 40)] })
  assert.equal(t.act(delayed).code, 'STALE')
  assert.equal(info(t).intercept, true)
})
test('life.fresh-after-restart', () => {
  const t = basic()
  t.act({ op: 'RESTART' })
  change(t, replay(), 2)
  t.time(140)
  const receipts = [inbound(80, 1, 132)]
  assert.equal(t.act(transcript(80, { opened: 105, expires: 225, receipts })).code, 'PENDING')
  assert.equal(t.act(report(80)).code, 'PUBLISHED')
})

test('roster.pending-before-identity', () => {
  const t = basic()
  establish(t)
  t.act({ op: 'RESTART' })
  assert.equal(t.act(replay({ valid: [51] })).code, 'ISOLATE')
})
test('roster.verified-roster', () => {
  const t = basic()
  establish(t)
  establish(t, 52)
  t.act({ op: 'RESTART' })
  change(t, replay({ valid: [[51, 1051, 1], [52, 1052, 1]] }), 2)
  change(t, finding(51), 2)
  assert.equal(info(t).informed, true)
})
test('roster.unauthorized-record', () => {
  const t = basic()
  change(t, context(2, { audience: 'STRANGER' }), 2)
  assert.equal(enroll(t, unit(t, 2, 'P1b', { inputs: [1] })).code, 'DENY')
  change(t, context(3), 2)
  assert.equal(view(t, 2), 'DENY')
})
test('roster.no-pending-alias', () => {
  const t = world('P1c')
  const p = ask(t, plan(7, [2]))
  assert.equal(t.act(context(2, { relation: 33 })).code, 'CHANGED')
  assert.equal(finish(t, p.ticket, plan(7, [2])).code, 'STALE')
  assert.equal(view(t, 2, 7), 'DENY')
  change(t, context(3), 2)
  assert.equal(view(t, 2, 7), 'STALE')
})
test('roster.alternate-scope', () => {
  for (const patch of [{ policy: 12 }, { branch: 8 }, { incarnation: 22 }, { generation: 23 },
    { build: 15 }, { reader: 9 }, { notice: false }, { expand: false }]) {
    const t = basic()
    const p = ask(t)
    assert.equal(finish(t, p.ticket, plan(), { scope: { ...scope, ...patch } }).code, 'ISOLATE')
  }
})
test('roster.no-early-effect', () => {
  const t = basic()
  assert.equal(t.act(report()).code, 'DENY')
  assert.equal(t.act(status()).code, 'DENY')
  assert.equal(info(t).informed, false)
  assert.equal(t.act(transcript()).code, 'PENDING')
  assert.equal(t.act(status()).code, 'ISOLATE')
  assert.equal(ask(t).code, 'ISOLATE')
})
test('roster.raw-scope', () => {
  const t = basic()
  const p = ask(t, windowPlan(t))
  change(t, tag(301, 1, 'HIDE'))
  assert.equal(finish(t, p.ticket, windowPlan(t)).code, 'STALE')
  assert.equal(ask(t, windowPlan(t)).code, 'DENY')
})
test('roster.incomplete-flip', () => {
  const t = basic()
  establish(t)
  assert.equal(t.act(finding(51), 2, { complete: false }).code, 'ISOLATE')
  change(t, deletion(1))
  assert.equal(info(t).code, 'ISOLATE')
  assert.equal(t.act(replay()).code, 'ISOLATE')
})
test('roster.node-ceiling', () => {
  const t = lab()
  for (let id = 1; id <= 256; id++) add(t, id)
  assert.equal(enroll(t, unit(t, 257)).code, 'HOLD')
  change(t, deletion(1))
  assert.equal(ask(t).code, 'DENY')
  assert.equal(view(t, 2), 'PLANNED')
})
test('roster.fence-before-limits', () => {
  const t = basic()
  for (let id = 1; id <= 256; id++) change(t, tag(id, 1, 'FADE'))
  assert.equal(t.act(tag(257, 1)).code, 'DENY')
  assert.equal(t.act(tag(257, 1), 1).code, 'ISOLATE')
  change(t, deletion(1))
  assert.equal(ask(t).code, 'ISOLATE')
})
test('roster.all-combinations', () => {
  for (const notice of [false, true]) for (const expand of [false, true]) {
    const t = history({ notice, expand })
    assert.equal(info(t).intercept, expand)
    if (notice) {
      establish(t, 51, [2, 3])
      assert.equal(info(t).intercept, false)
      assert.equal(view(t, 2), 'PLANNED')
      change(t, finding(51), 2)
    } else {
      assert.equal(t.act(transcript()).code, 'HOLD')
    }
    assert.equal(info(t).intercept, expand)
    assert.equal(view(t, 2), 'DENY')
    assert.equal(view(t, 4), 'DENY')
    assert.equal(view(t, 6), 'DENY')
  }
})

// AS G03-1..8. Protected observations only. A sparse single non-HOLD
// refusal retains the original public shape. Nothing here asks a principal.
const undecided = { choices: ['UC-09'] }
function diagnostic(result, code, families, decisionEligible = false) {
  eq(result, { epoch: result.epoch, code, reasons: families.split(' '), decisionEligible })
}
test('g03.cross-row', () => {
  const t = basic()
  add(t, 2, 'P1a', undecided)
  change(t, deletion(1))
  for (const ids of [[1, 2], [2, 1]]) diagnostic(ask(t, plan(5, ids)), 'HOLD', 'HOLD DENY')
})
test('g03.proof-deleted', () => {
  const t = basic()
  change(t, deletion(1))
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD DENY')
  assert.equal(ask(t).code, 'DENY')
})
test('g03.restriction-and-unsafe', () => {
  for (const op of ['MARK', 'PLAN', 'DELETE', 'REGISTER']) {
    const t = basic()
    const q = op === 'MARK' ? tag(101, 1) : op === 'PLAN' ? plan() : op === 'DELETE' ? deletion(1)
      : { op, unit: unit(t, 2, 'P1a', { kind: 'OFF_TURN' }) }
    const out = t.act(q, op === 'PLAN' ? 3 : op === 'REGISTER' ? 2 : 1, { ...undecided, unsafe: op === 'PLAN' })
    assert.equal(out.code, 'ISOLATE')
    assert.ok(!out.decisionEligible)
    assert.equal(ask(t).code, 'ISOLATE')
  }
})
test('g03.proof-clean', () => {
  const t = basic()
  const p = ask(t)
  for (let i = 1; i <= 24; i++) {
    diagnostic(ask(t, plan(), { choices: ['UC-' + String(i).padStart(2, '0')] }), 'HOLD', 'HOLD', true)
  }
  assert.equal(finish(t, p.ticket).code, 'STALE')
  assert.equal(ask(t).code, 'PLANNED')
})
test('g03.one-row', () => {
  const t = lab()
  add(t, 1, 'P1a', undecided)
  diagnostic(ask(t), 'HOLD', 'HOLD', true)
  change(t, tag(11, 1))
  diagnostic(ask(t), 'ISOLATE', 'ISOLATE HOLD DENY')
  change(t, lift(11, 1))
  diagnostic(ask(t), 'HOLD', 'HOLD', true)
})
test('g03.inherited', () => {
  const t = basic()
  add(t, 2, 'P1a', undecided)
  add(t, 3, 'P5', { inputs: [1], influences: [2] })
  change(t, tag(22, 1, 'NO_CLOUD'))
  diagnostic(ask(t, plan(5, [3])), 'HOLD', 'HOLD', true)
  diagnostic(ask(t, plan(5, [3], { clean: true })), 'ISOLATE', 'ISOLATE HOLD DENY')
})
test('g03.check-wait', () => {
  const t = basic()
  const pending = plan(1, [1], { check: 'PENDING' })
  diagnostic(ask(t, pending), 'HOLD', 'HOLD')
  change(t, deletion(1))
  diagnostic(ask(t, pending), 'HOLD', 'HOLD DENY')
})
test('g03.audience-wait', () => {
  const t = basic()
  change(t, context(2, { compatible: false }), 2)
  diagnostic(ask(t), 'HOLD', 'HOLD')
  change(t, tag(23, 1))
  diagnostic(ask(t), 'HOLD', 'HOLD DENY')
})
test('g03.in-flight', () => {
  const t = basic()
  change(t, deletion(1))
  assert.equal(t.act(transcript()).code, 'PENDING')
  diagnostic(ask(t), 'HOLD', 'HOLD DENY')
  diagnostic(t.act(obligation()), 'HOLD', 'HOLD')
  assert.equal(t.act(report()).code, 'PUBLISHED')
})
test('g03.technical-not-choice', () => {
  const t = basic({ notice: false })
  diagnostic(t.act(transcript()), 'HOLD', 'HOLD')
  change(t, context(2, { compatible: false }), 2)
  diagnostic(enroll(t, unit(t, 2)), 'HOLD', 'HOLD')
  diagnostic(t.act(obligation()), 'HOLD', 'HOLD')
})
test('g03.capacity', () => {
  const t = lab()
  for (let i = 1; i <= 256; i++) add(t, i)
  diagnostic(enroll(t, unit(t, 257)), 'HOLD', 'HOLD')
})
test('g03.required-peer', () => {
  const t = basic()
  add(t, 2, 'P7', { group: 9, inputs: [1], ...undecided })
  add(t, 3, 'P7', { group: 9, inputs: [1] })
  diagnostic(ask(t, plan(1, [2])), 'HOLD', 'HOLD DENY')
  diagnostic(ask(t, plan(1, [2, 3])), 'HOLD', 'HOLD', true)
  change(t, deletion(3))
  diagnostic(ask(t, plan(1, [2])), 'HOLD', 'HOLD DENY')
})
test('g03.held-peer-barred', () => {
  const t = world('P7')
  add(t, 3, 'P7', { group: 7, inputs: [1], ...undecided })
  change(t, deletion(3))
  diagnostic(ask(t, plan(5, [2])), 'ISOLATE', 'ISOLATE HOLD DENY')
})
test('g03.filtered-peer', () => {
  const t = basic()
  add(t, 2, 'P4', { group: 7, inputs: [1], ...undecided })
  add(t, 3, 'P4', { group: 7, inputs: [1] })
  change(t, deletion(3))
  diagnostic(ask(t, plan(5, [2])), 'HOLD', 'HOLD', true)
})
test('g03.stale-and-room', () => {
  const t = basic()
  add(t, 2, 'P1c', { inputs: [1], ...undecided })
  add(t, 3)
  diagnostic(ask(t, plan(4, [2], { room: 0 })), 'HOLD', 'HOLD STALE DEFERRED')
  diagnostic(ask(t, plan(1, [1], { room: 0 }), undecided), 'HOLD', 'HOLD DEFERRED')
})
test('g03.five-at-once', () => {
  const t = basic()
  add(t, 2, 'P1c', { inputs: [1], ...undecided })
  change(t, tag(52, 1))
  diagnostic(ask(t, plan(4, [2], { room: 0 })), 'ISOLATE', 'ISOLATE HOLD DENY STALE DEFERRED')
})
test('g03.proof-shape', () => {
  const t = basic()
  add(t, 2, 'P5', { inputs: [1] })
  for (const q of [plan(1, []), plan(1, [1, 2]), plan(1, [7]), plan(1, [1], { extra: 1 }),
    plan(1, [1], { purpose: 'WRITE' }), windowPlan(t, { at: 0 }), plan(1, [1], { check: 'REJECTED' }),
    plan(5, [1], { qualified: [2] }), plan(6, [1], { qualified: [1] })]) {
    diagnostic(ask(t, q, undecided), 'HOLD', 'HOLD DENY')
  }
  diagnostic(ask(t, plan(2), undecided), 'HOLD', 'HOLD DISABLED')
})
test('g03.proof-bounds', () => {
  const t = basic()
  add(t, 2, 'P1a', { kind: 'OTHER' })
  diagnostic(ask(t, plan(1, [2]), undecided), 'HOLD', 'HOLD DENY')
  change(t, replay({ permitted: false }), 2)
  diagnostic(ask(t, plan(1, [1], { clean: true }), undecided), 'HOLD', 'HOLD DENY')
  change(t, context(2, { audience: 'GROUP' }), 2)
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD DENY')
})
test('g03.proof-not-ready', () => {
  const t = lab({}, false)
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD NOT_READY')
  assert.equal(ask(t).code, 'NOT_READY')
})
test('g03.proof-during-status', () => {
  const t = basic()
  assert.equal(t.act(transcript()).code, 'PENDING')
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD')
  assert.equal(t.act(report(51, { status: 'UNKNOWN' })).code, 'ISOLATE')
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'ISOLATE HOLD')
  assert.equal(t.act(report(51, { op: 'STATUS' })).code, 'PUBLISHED')
})
test('g03.proof-no-effect', () => {
  const t = basic()
  const before = t.epoch()
  diagnostic(t.act(transcript(), 2, undecided), 'HOLD', 'HOLD')
  assert.equal(t.epoch(), before)
  assert.equal(info(t).informed, false)
  assert.equal(t.act(transcript()).code, 'PENDING')
})
test('g03.outer-deny', () => {
  const t = basic()
  change(t, deletion(1))
  for (const id of [1, 255]) {
    eq(t.act(plan(1, [id]), 1, undecided), { epoch: t.epoch(), code: 'DENY' })
    eq(ask(t, plan(1, [id]), { ...undecided, authenticated: false }), { epoch: t.epoch(), code: 'DENY' })
  }
})

test('g03.early-primary', () => {
  const t = lab()
  add(t, 1, 'P1a', undecided)
  change(t, deletion(1))
  diagnostic(ask(t, plan(1, [1], { check: 'PENDING' })), 'HOLD', 'ISOLATE HOLD DENY')
  diagnostic(ask(t, plan(1, [1], { check: 'REJECTED' })), 'DENY', 'ISOLATE HOLD DENY')
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'ISOLATE HOLD DENY')
})
test('g03.unselected-companion', () => {
  const t = world('P7')
  add(t, 3, 'P7', { group: 7, inputs: [1], ...undecided })
  diagnostic(ask(t, plan(1, [2])), 'HOLD', 'HOLD DENY')
  diagnostic(ask(t, plan(1, [2, 3], { room: 2 })), 'HOLD', 'HOLD DEFERRED')
})
test('g03.whole-turn', () => {
  const t = basic()
  add(t, 2, 'P1a', { turn: 1, kind: 'OFF_TURN' })
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD DENY')
})
test('g03.qualification', () => {
  const t = basic()
  change(t, tag(13, 1, 'FADE'))
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD DENY')
  const q = plan(5, [1], { qualified: [1] })
  diagnostic(ask(t, q, undecided), 'HOLD', 'HOLD', true)
  change(t, tag(17, 1))
  diagnostic(ask(t, q, undecided), 'HOLD', 'HOLD DENY')
})
test('g03.pending-check-denial', () => {
  const t = basic()
  change(t, replay({ permitted: false }), 2)
  diagnostic(ask(t, plan(5, [1], { clean: true, check: 'PENDING' })), 'HOLD', 'HOLD DENY')
})
test('g03.no-secret-refinement', () => {
  const t = lab()
  add(t, 1, 'P1a', { coverage: 'DISPUTED' })
  change(t, context(2, { audience: 'STRANGER' }), 2)
  eq(ask(t), { epoch: t.epoch(), code: 'DENY' })
  diagnostic(ask(t, plan(), undecided), 'HOLD', 'HOLD DENY')
})
test('g03.blocked-consumption', () => {
  const t = basic()
  const ok = ask(t)
  diagnostic(finish(t, ok.ticket, plan(), undecided), 'HOLD', 'HOLD')
  assert.equal(finish(t, ok.ticket).code, 'STALE')
})
test('g03.handback-wait', () => {
  const t = basic()
  add(t, 2, 'P1a', { kind: 'WITHHELD', ...undecided })
  assert.equal(t.act(transcript()).code, 'PENDING')
  const out = t.act(report())
  assert.equal(out.code, 'ISOLATE')
  assert.ok(!out.decisionEligible)
})
