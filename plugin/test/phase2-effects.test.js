import test from 'node:test'
import assert from 'node:assert/strict'
import * as effects from '../src/memory/effect-session.js'

const { createEffectSession, createManagedEffectSession } = effects

// M1. All values are invented structural codes, not strings from a conversation.
const wire = JSON.stringify
const copy = x => JSON.parse(wire(x))
const limits = { task: 9, deadline: 100, releases: 4, bytes: 8000, output: 40, cost: 9000 }

function source(id, role, parents) {
  return {
    id, role, parents, revision: 1, start: 0, end: 2, token: id + 20,
    origin: 'REGISTERED', admitted: true, turnExcluded: false, erased: false, noCloud: false,
  }
}

function scope() {
  return {
    task: 9, principal: 1, subject: 2, speaker: 3, relation: 4, recipient: 5, audience: 6,
    channel: 7, purpose: 'MOCK_CONTEXT', provider: 10, model: 11, profile: 12, route: 13,
    credential: 14, policy: 15, consent: 16, serializer: 17, detector: 18,
    store: 19, branch: 20, generation: 21, incarnation: 22, publication: 23,
    deletion: 24, restriction: 25, witness: 26, grant: 27, owner: 28, lease: 29,
    generator: 30, checker: 31, rules: 32, writer: 33, target: 34, prior: 35,
    normalization: 36, classification: 37, event: 38, from: 1, until: 90,
    frontier: 'CURRENT', replay: true, independent: true, l04: 'KNOWN',
    sourceComplete: true, granted: true, contact: true, privateUse: false,
    cancelled: false, vendor: 'CONFIRMED', vendorUntil: 95, degradedAllowed: false,
    first: 'NONE_REQUIRED', direct: 'NONE_REQUIRED',
    choices: Object.fromEntries(Array.from({ length: 24 }, (_, i) => ['UC-' + String(i + 1).padStart(2, '0'), 'IRRELEVANT'])),
    judgment: 'IRRELEVANT', j04: 'IRRELEVANT', c05: 'IRRELEVANT',
    sources: [source(1, 'SYSTEM', [4]), source(2, 'USER', []), source(3, 'TOOL', [2]), source(4, 'CONTROL', [])],
  }
}

function notice(trigger) {
  return {
    provider: 10, policy: 15, recipient: 5, channel: 7, obligation: 2, textVersion: 3,
    method: 'FIXED', trigger, event: trigger === 'FIRST' ? 1 : 38, status: 'CONFIRMED',
  }
}

function packet() {
  return {
    task: 9, recipient: 5, audience: 6, purpose: 'MOCK_CONTEXT', provider: 10, model: 11,
    profile: 12, route: 13, credential: 14, serializer: 17, transport: 'ONE_SHOT',
    items: [[1, 'SYSTEM', 21], [2, 'USER', 22], [3, 'TOOL', 23]].map(([id, role, token]) =>
      ({ id, role, token, revision: 1, start: 0, end: 2 })),
    options: { maxOutput: 5, tool: 3 },
  }
}

const attempt = (id = 1, kind = 'FIRST') => ({ id, outer: 1, inner: id, kind, bytes: wire(packet()) })
const reserve = a => ({ op: 'RESERVE', attempt: a })
const release = a => ({ op: 'RELEASE', attempt: a })
const result = () => ({ revision: 41, original: 42, projection: 43, decoded: 44, normalization: 36, speaker: 3, classification: 37 })
const finish = (id = 1, status = 'STOP') => ({ op: 'FINISH', id, status, candidate: status === 'STOP' ? result() : null })
const effect = (sink = 'WRITE') => ({
  operation: 51, release: 1, sink, target: 34, prior: 35, writer: 33, recipient: 5,
  value: 44, transform: 52, kind: 'STRUCTURAL', batch: 0, preview: 0,
})
const issue = (ticket = 1, value = effect()) => ({ op: 'ISSUE', ticket, effect: value })
const commit = (ticket = 1, value = effect()) => ({ op: 'COMMIT', ticket, effect: value })

function review(command) {
  return {
    checker: 31, rules: 32, epoch: 1, ticket: command.ticket, effect: copy(command.effect), candidate: result(),
    local: true, rule: 'PASS', semantic: 'PASS', composition: 'BOTH', unavailable: false, deferred: false,
  }
}

function rig(change = {}, task = createEffectSession(wire({ ...limits, ...change }))) {
  const s = scope()
  let serial = 0
  function proof(command) {
    return {
      serial: ++serial, now: 5, epoch: 1, scope: copy(s),
      approval: {
        serial, epoch: 1, approved: copy(command), processing: true, localCheck: true,
        beforeDispatch: 'ALLOW', write: true, outcome: 'COMMITTED',
        inspection: command.op === 'RELEASE' ? {
          serial, epoch: 1, detector: 18, id: command.attempt.id,
          bytes: command.attempt.bytes, verdict: 'CLEAR',
        } : null,
        delivery: ['FINISH', 'RESOLVE_RELEASE'].includes(command.op) ? {
          id: command.id, bytes: wire(packet()), route: 13, provider: 10, model: 11, recipient: 5,
        } : null,
        review: command.effect ? review(command) : null,
      },
    }
  }
  function step(command, edit) {
    const p = proof(command)
    if (edit) edit(p)
    return task.step(wire(command), wire(p))
  }
  return { task, s, proof, step, stats: task.stats }
}

function sent() {
  const r = rig()
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt())), 'RELEASED')
  return r
}

function ready() {
  const r = sent()
  assert.equal(r.step(finish()), 'COMPLETED')
  return r
}

function stop(status) {
  assert.ok(['NOT_READY', 'ISOLATE', 'HOLD', 'DENY', 'STALE', 'BUDGET', 'LOCKED', 'BLOCKED'].includes(status))
}

function epoch(p) {
  p.epoch++
  p.approval.epoch++
  if (p.approval.inspection) p.approval.inspection.epoch++
  if (p.approval.review) p.approval.review.epoch++
}

test('boot.no-proof', () => {
  const { task, stats } = rig()
  assert.equal(stats().state, 'NOT_READY')
  stop(task.step(wire(reserve(attempt())), ''))
  assert.equal(stats().released, 0)
})

test('boot.continuous-pending', () => {
  const r = rig()
  assert.equal(r.step(reserve(attempt()), p => { p.scope.frontier = 'PENDING'; p.scope.replay = false }), 'NOT_READY')
  assert.equal(r.step(reserve(attempt()), epoch), 'RESERVED')
})

test('boot.l04-sticky', () => {
  for (const patch of [{ l04: 'UNKNOWN' }, { independent: false }, { frontier: 'CONFLICT' }, { replay: false }]) {
    const r = rig()
    assert.equal(r.step(reserve(attempt()), p => Object.assign(p.scope, patch)), 'ISOLATE')
    assert.equal(r.step(reserve(attempt()), epoch), 'LOCKED')
    assert.equal(r.stats().released, 0)
  }
})

test('boot.malformed-authority', () => {
  for (const value of [null, {}, true, [], undefined, '[]', '{}', '{"scope":null}', '{']) {
    const r = rig()
    stop(r.task.step(wire(reserve(attempt())), value))
    assert.equal(r.stats().state, 'LOCKED')
  }
})

test('scope.every-required-field', () => {
  for (const key of Object.keys(scope())) {
    const r = rig()
    stop(r.step(reserve(attempt()), p => { delete p.scope[key] }))
    assert.equal(r.stats().reserved, 0)
  }
})

test('scope.guard-inputs', () => {
  for (const patch of [{ task: 10 }, { contact: false }, { privateUse: true }, { granted: false },
    { cancelled: true }, { sourceComplete: false }, { audience: 0 }, { until: 5 },
    { from: 6 }, { until: '9' }, { credential: null }, { purpose: 'OTHER' }, { owner: false }]) {
    const r = rig()
    stop(r.step(reserve(attempt()), p => Object.assign(p.scope, patch)))
  }
})

test('scope.choices', () => {
  for (const key of Object.keys(scope().choices)) {
    for (const [state, status] of [['REQUIRED', 'HOLD'], ['UNSAFE', 'ISOLATE'], ['RESOLVED', 'ISOLATE']]) {
      assert.equal(rig().step(reserve(attempt()), p => { p.scope.choices[key] = state }), status)
    }
    stop(rig().step(reserve(attempt()), p => { delete p.scope.choices[key] }))
  }
  for (const field of ['judgment', 'j04', 'c05']) {
    assert.equal(rig().step(reserve(attempt()), p => { p.scope[field] = 'REQUIRED' }), 'HOLD')
    assert.equal(rig().step(reserve(attempt()), p => { p.scope[field] = 'RESOLVED' }), 'ISOLATE')
  }
})

test('scope.al03', () => {
  for (const origin of ['REAL', 'MIXED_REAL', 'SELF', 'UNREGISTERED', 'UNKNOWN_ORIGIN', 'INVENTED']) {
    for (const key of ['j04', 'c05', 'judgment', 'choices']) {
      const r = rig()
      r.s.sources[3].origin = origin
      if (key === 'choices') r.s.choices['UC-04'] = 'REQUIRED'
      else r.s[key] = 'REQUIRED'
      assert.equal(r.step(reserve(attempt())), 'ISOLATE')
      assert.equal(r.stats().reserved, 0)
    }
  }
})

test('scope.vendor', () => {
  for (const vendor of ['WITHDRAWN', 'UNKNOWN', 'INCOMPATIBLE', 'EXPIRED', true]) {
    stop(rig().step(reserve(attempt()), p => { p.scope.vendor = vendor }))
  }
  stop(rig().step(reserve(attempt()), p => { p.scope.vendorUntil = 5 }))
})

test('scope.notice-keys', () => {
  const r = rig()
  r.s.first = notice('FIRST')
  r.s.direct = notice('DIRECT')
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt())), 'RELEASED')
  for (const key of ['first', 'direct']) {
    for (const field of ['event', 'channel', 'provider', 'policy', 'recipient']) {
      const x = rig()
      x.s[key] = notice(key.toUpperCase())
      x.s[key][field]++
      stop(x.step(reserve(attempt())))
    }
    for (const status of ['AMBIGUOUS', 'INTENT', 'LOCAL', 'HANDED_OFF', 'REJECTED']) {
      const x = rig()
      x.s[key] = notice(key.toUpperCase())
      x.s[key].status = status
      stop(x.step(reserve(attempt())))
    }
  }
  const x = rig()
  x.s.direct = notice('FIRST')
  stop(x.step(reserve(attempt())))
})

test('scope.service-exclusion', () => {
  for (const field of ['SERVICE', 'HISTORY', 'DISPUTED']) {
    stop(rig().step(reserve(attempt()), p => { p.scope.sources[1].role = field }))
  }
})

test('scope.any-dependency', () => {
  for (let i = 0; i < 4; i++) {
    for (const patch of [{ noCloud: true }, { erased: true }, { turnExcluded: true }, { admitted: false }, { noCloud: 0 }]) {
      const r = rig()
      Object.assign(r.s.sources[i], patch)
      stop(r.step(reserve(attempt())))
      assert.equal(r.stats().released, 0)
    }
  }
  assert.equal(rig().step(reserve(attempt())), 'RESERVED')
})

test('scope.graph', () => {
  for (const mutate of [
    s => s.pop(), s => s[2].parents.push(99), s => s[1].parents.push(3),
    s => s[3].parents.push(4), s => s.push(source(8, 'CONTROL', [])),
    s => s[2].parents.push(2), s => { s[2].id = 1 }, s => { s[1].end = 0 },
    s => { s[3].start = -1 }, s => { delete s[3].noCloud },
  ]) {
    const r = rig()
    mutate(r.s.sources)
    stop(r.step(reserve(attempt())))
  }
})

test('dispatch.exact-shape', () => {
  const r = sent()
  assert.equal(r.stats().released, 1)
  assert.equal(r.stats().bytes, wire(packet()).length)
  assert.equal(r.stats().output, 5)
  assert.equal(r.stats().cost, wire(packet()).length + 5)
  assert.equal(r.stats().writes, 0)
})

test('dispatch.transformations', () => {
  for (const change of [
    p => p.items.reverse(), p => p.items.pop(), p => p.items.push(copy(p.items[1])),
    p => { p.items[1].token++ }, p => { p.items[0].role = 'USER' }, p => { p.items[2].end++ },
    p => { p.options.attachment = 1 }, p => { p.options.tool = 4 }, p => { p.transport = 'REDIRECT' },
    p => { p.credential++ }, p => { p.model++ }, p => { p.recipient++ }, p => { p.serializer++ },
    p => { p.key = 'x' }, p => { p.options.maxOutput = 0 }, p => { p.items[2].token = 'x' },
  ]) {
    const p = packet()
    change(p)
    stop(rig().step(reserve({ ...attempt(), bytes: wire(p) })))
  }
})

test('dispatch.wire-domain', () => {
  const s = wire(packet())
  for (const bytes of [s + ' ', s.replace('"task":9', '"task":9,"task":9'), s.replace('"task":9', '"task":9.0'),
    s.slice(1), s.replace('SYSTEM', 'SYSTÉM'), 'x'.repeat(65537), null, [], packet()]) {
    stop(rig().step(reserve({ ...attempt(), bytes })))
  }
  let calls = 0
  const r = rig()
  const evil = { toJSON() { calls++ } }
  stop(r.task.step(evil, wire(r.proof(reserve(attempt())))))
  assert.equal(calls, 0)
})

test('dispatch.approval-exact', () => {
  const r = rig()
  const a = attempt()
  assert.equal(r.step(reserve(a)), 'RESERVED')
  const p = packet()
  p.options.maxOutput++
  const alt = { ...a, bytes: wire(p) }
  stop(r.step(release(a), x => { x.approval.approved = release(alt) }))
  assert.equal(r.stats().released, 0)
  const t = rig()
  assert.equal(t.step(reserve(a)), 'RESERVED')
  stop(t.step(release(alt)))
  assert.equal(t.stats().released, 0)
})

test('dispatch.final-guard', () => {
  for (const flag of [false, null, undefined, 'ERROR', 'WAIT', 'LATE', true, {}, 'UNKNOWN']) {
    const r = rig()
    assert.equal(r.step(reserve(attempt())), 'RESERVED')
    stop(r.step(release(attempt()), p => { p.approval.beforeDispatch = flag }))
    assert.equal(r.stats().released, 0)
  }
})

test('dispatch.final-rights', () => {
  for (const field of ['localCheck', 'processing']) {
    const r = rig()
    assert.equal(r.step(reserve(attempt())), 'RESERVED')
    stop(r.step(release(attempt()), p => { p.approval[field] = false }))
    assert.equal(r.stats().released, 0)
  }
})

test('dispatch.wait-and-revoke', () => {
  for (const patch of [{ cancelled: true }, { vendor: 'WITHDRAWN' }, { audience: 8 }, { lease: 32 },
    { policy: 33 }, { credential: 44 }, { generation: 55 }, { restriction: 66 }, { incarnation: 77 },
    { publication: 99 }, { consent: 8 }, { branch: 99 }, { checker: 58 }]) {
    const r = rig()
    assert.equal(r.step(reserve(attempt())), 'RESERVED')
    stop(r.step(release(attempt()), p => { epoch(p); Object.assign(p.scope, patch) }))
    assert.equal(r.stats().released, 0)
  }
  const r = rig()
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  stop(r.step(release(attempt()), p => { p.now = 90 }))
})

test('dispatch.same-epoch-drift', () => {
  const r = rig()
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt()), p => { p.scope.vendor = 'WITHDRAWN' }), 'ISOLATE')
  assert.equal(r.step(release(attempt())), 'LOCKED')
})

test('dispatch.aba', () => {
  const r = rig()
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  stop(r.step(release(attempt()), p => { epoch(p); p.scope.sources[3].noCloud = true }))
  stop(r.step(release(attempt()), p => { epoch(p); epoch(p) }))
  assert.equal(r.stats().released, 0)
})

test('dispatch.proof-replay', () => {
  const r = rig()
  const a = attempt()
  const p = r.proof(reserve(a))
  assert.equal(r.task.step(wire(reserve(a)), wire(p)), 'RESERVED')
  p.approval.approved = release(a)
  stop(r.task.step(wire(release(a)), wire(p)))
  assert.equal(r.stats().released, 0)
})

test('dispatch.clock-and-auth-serial', () => {
  for (const change of [p => { p.now-- }, p => { p.approval.epoch++ }, p => { p.approval.serial++ }]) {
    const r = rig()
    assert.equal(r.step(reserve(attempt())), 'RESERVED')
    stop(r.step(release(attempt()), change))
  }
})

test('budget.single-reservation', () => {
  const r = rig()
  const a = attempt()
  assert.equal(r.step(reserve(a)), 'RESERVED')
  stop(r.step(reserve(attempt(2, 'RETRY'))))
  assert.equal(r.stats().reserved, 1)
  assert.equal(r.step(release(a)), 'RELEASED')
  stop(r.step(release(a)))
  assert.equal(r.stats().released, 1)
})

test('budget.cancellation', () => {
  const r = rig({ releases: 1 })
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step({ op: 'CANCEL', id: 1 }), 'CANCELLED')
  stop(r.step(release(attempt())))
  stop(r.step(reserve(attempt())))
  assert.equal(r.stats().released, 0)
  const a = attempt(2, 'RETRY')
  assert.equal(r.step(reserve(a)), 'RESERVED')
  assert.equal(r.step(release(a)), 'RELEASED')
  stop(r.step({ op: 'CANCEL', id: 2 }))
  assert.equal(r.stats().released, 1)
})

test('budget.all-release-kinds', () => {
  const r = rig()
  const list = [attempt(), attempt(2, 'RETRY'), { ...attempt(3, 'REGEN'), outer: 2, inner: 1 },
    { ...attempt(4, 'HELPER'), outer: 2, inner: 2 }]
  for (const a of list) {
    assert.equal(r.step(reserve(a)), 'RESERVED')
    assert.equal(r.step(release(a)), 'RELEASED')
    assert.equal(r.step(finish(a.id, 'FAILED')), 'FAILED')
  }
  assert.equal(r.stats().released, 4)
  assert.equal(r.stats().output, 20)
  assert.equal(r.step(reserve({ ...attempt(5, 'RETRY'), outer: 2, inner: 3 })), 'BUDGET')
})

test('budget.wait-expires', () => {
  const r = rig({ deadline: 9 })
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  stop(r.step(release(attempt()), p => { p.now = 9 }))
  assert.equal(r.stats().released, 0)
})

test('budget.cost-and-output', () => {
  for (const x of [{ bytes: wire(packet()).length - 1 }, { cost: wire(packet()).length + 4 }, { output: 4 }]) {
    const r = rig(x)
    assert.equal(r.step(reserve(attempt())), 'BUDGET')
  }
  const r = rig({ bytes: wire(packet()).length, cost: wire(packet()).length + 5, output: 5 })
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt())), 'RELEASED')
  assert.equal(r.step(finish(1, 'FAILED')), 'FAILED')
  assert.equal(r.step(reserve(attempt(2, 'RETRY')), epoch), 'BUDGET')
})

test('budget.no-owner-reset', () => {
  const r = rig({ releases: 1 })
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt())), 'RELEASED')
  assert.equal(r.step(finish(1, 'FAILED')), 'FAILED')
  assert.equal(r.step(reserve(attempt(2, 'RETRY')), p => { epoch(p); p.scope.owner++ }), 'BUDGET')
})

test('budget.order', () => {
  for (const patch of [{ id: 0 }, { outer: 2 }, { inner: 2 }, { kind: 'HELPER' }, { kind: 'HIDDEN' }]) {
    stop(rig().step(reserve({ ...attempt(), ...patch })))
  }
  const r = sent()
  assert.equal(r.step(finish(1, 'FAILED')), 'FAILED')
  stop(r.step(reserve(attempt(2, 'FIRST'))))
  stop(r.step(reserve({ ...attempt(2, 'RETRY'), inner: 1 })))
})

test('budget.retry-rechecks', () => {
  const r = sent()
  assert.equal(r.step(finish(1, 'FAILED')), 'FAILED')
  const a = attempt(2, 'RETRY')
  assert.equal(r.step(reserve(a)), 'RESERVED')
  stop(r.step(release(a), p => { p.approval.beforeDispatch = 'OMITTED' }))
  assert.equal(r.stats().released, 1)
})

test('result.unknown-charged', () => {
  const r = sent()
  assert.equal(r.step(finish(1, 'UNKNOWN')), 'UNKNOWN')
  assert.equal(r.stats().uncertain, true)
  stop(r.step(finish()))
  stop(r.step(reserve(attempt(2, 'RETRY'))))
  stop(r.step(issue()))
  assert.equal(r.stats().released, 1)
  assert.equal(r.step({ ...finish(1, 'FAILED'), op: 'RESOLVE_RELEASE' }), 'FAILED')
  assert.equal(r.stats().uncertain, false)
  assert.equal(r.stats().released, 1)
})

test('result.late-and-wrong', () => {
  const r = sent()
  stop(r.step(finish(2)))
  stop(r.step(issue()))
  stop(r.step(finish(), p => { epoch(p); p.scope.lease++ }))
  stop(r.step(issue(), p => { epoch(p); p.scope.lease++ }))
  assert.equal(r.stats().writes, 0)
})

test('result.complete-shape', () => {
  for (const patch of [{ classification: 2 }, { normalization: 8 }, { speaker: 4 },
    { decoded: null }, { original: true }, { revision: 1.5 }, { projection: [] }, { identity: 1 }]) {
    const r = sent()
    stop(r.step({ ...finish(), candidate: { ...result(), ...patch } }))
    stop(r.step(issue()))
  }
})

test('result.no-persist-right', () => {
  const r = ready()
  assert.equal(r.stats().writes, 0)
  stop(r.step(commit()))
  stop(r.step(issue(), p => { p.approval.write = false }))
  assert.equal(r.stats().writes, 0)
})

test('result.fallback-held', () => {
  for (const kind of ['FALLBACK', 'NOTICE', 'HISTORICAL', 'SUBJECTIVE']) {
    const r = ready()
    stop(r.step(issue(1, { ...effect(), kind })))
    assert.equal(r.stats().writes, 0)
  }
})

test('review.independence', () => {
  for (const patch of [{ checker: 30 }, { checker: 99 }, { rules: 9 }, { epoch: 2 },
    { ticket: 2 }, { local: false }, { rule: 'UNKNOWN' }, { semantic: null },
    { candidate: null }, { composition: 'SELF' }, { unavailable: true }]) {
    const r = ready()
    stop(r.step(issue(), p => Object.assign(p.approval.review, patch)))
    stop(r.step(commit()))
  }
})

test('review.rejections', () => {
  for (const key of ['rule', 'semantic']) {
    const r = ready()
    assert.equal(r.step(issue(), p => { p.approval.review[key] = 'REJECT' }), 'DENY')
    stop(r.step(commit()))
  }
  for (const semantic of ['TIMEOUT', 'CONFLICT', 'ERROR', 'UNBOUND']) {
    assert.equal(ready().step(issue(), p => { p.approval.review.semantic = semantic }), 'ISOLATE')
  }
})

test('review.original-projection-write', () => {
  for (const field of Object.keys(result())) {
    const r = ready()
    stop(r.step(issue(), p => { p.approval.review.candidate[field]++ }))
  }
  for (const field of ['value', 'target', 'operation', 'prior', 'writer', 'release', 'transform', 'recipient']) {
    const r = ready()
    stop(r.step(issue(), p => { p.approval.review.effect[field]++ }))
  }
})

function unavailable(p) {
  Object.assign(p.approval.review, { semantic: 'UNAVAILABLE', composition: 'RULES_ONLY', unavailable: true, deferred: true })
}

test('review.degraded-bounded', () => {
  const r = rig()
  r.s.degradedAllowed = true
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt())), 'RELEASED')
  assert.equal(r.step(finish()), 'COMPLETED')
  assert.equal(r.step(issue(), unavailable), 'ISSUED')
  assert.equal(r.step(commit(), unavailable), 'COMMITTED')
  assert.equal(r.stats().deferred, 1)
  assert.equal(ready().step(issue(), unavailable), 'HOLD')
})

test('review.no-outage-promotion', () => {
  for (const patch of [{ deferred: false }, { unavailable: false }, { composition: 'BOTH' },
    { semantic: 'REJECT' }, { rule: 'REJECT' }, { semantic: 'TIMEOUT' }]) {
    const r = rig()
    r.s.degradedAllowed = true
    r.step(reserve(attempt()))
    r.step(release(attempt()))
    assert.equal(r.step(finish()), 'COMPLETED')
    stop(r.step(issue(), p => { unavailable(p); Object.assign(p.approval.review, patch) }))
  }
})

test('write.one-use', () => {
  const r = ready()
  assert.equal(r.step(issue()), 'ISSUED')
  assert.equal(r.stats().writes, 0)
  stop(r.step(issue(2)))
  assert.equal(r.step(commit()), 'COMMITTED')
  assert.equal(r.step(commit()), 'ALREADY_COMMITTED')
  stop(r.step(commit(1, { ...effect(), value: 77 })))
  stop(r.step(issue(2)))
  assert.equal(r.stats().writes, 1)
  assert.equal(r.stats().revision, 36)
})

test('write.stale-after-issue', () => {
  for (const patch of [{ lease: 3 }, { owner: 2 }, { vendor: 'WITHDRAWN' },
    { recipient: 4 }, { cancelled: true }, { policy: 8 }, { deletion: 87 }, { checker: 55 }]) {
    const r = ready()
    assert.equal(r.step(issue()), 'ISSUED')
    stop(r.step(commit(), p => { epoch(p); Object.assign(p.scope, patch) }))
    assert.equal(r.stats().writes, 0)
  }
})

test('write.exact-commit', () => {
  for (const patch of [{ prior: 36 }, { value: 99 }, { transform: 999 }, { sink: 'DISPLAY' },
    { recipient: 8 }, { writer: 9 }, { operation: 52 }, { target: 7 }]) {
    const r = ready()
    assert.equal(r.step(issue()), 'ISSUED')
    stop(r.step(commit(1, { ...effect(), ...patch })))
    assert.equal(r.stats().writes, 0)
  }
})

test('write.prior-and-binding', () => {
  for (const patch of [{ release: 2 }, { recipient: 1 }, { prior: 99 }, { value: 1 }, { target: 99 },
    { writer: 1 }, { preview: 7 }, { batch: 8 }, { sink: 'PUBLISH' }, { transform: null }]) {
    stop(ready().step(issue(1, { ...effect(), ...patch })))
  }
})

test('write.rollback-reissue', () => {
  const r = ready()
  assert.equal(r.step(issue()), 'ISSUED')
  assert.equal(r.step(commit(), p => { p.approval.outcome = 'ROLLED_BACK' }), 'ROLLED_BACK')
  assert.equal(r.stats().writes, 0)
  assert.equal(r.stats().revision, 35)
  stop(r.step(commit()))
  stop(r.step(issue()))
  assert.equal(r.step(issue(2)), 'ISSUED')
  assert.equal(r.step(commit(2)), 'COMMITTED')
  assert.equal(r.stats().writes, 1)
})

test('write.unknown-outcome', () => {
  const r = ready()
  assert.equal(r.step(issue()), 'ISSUED')
  assert.equal(r.step(commit(), p => { p.approval.outcome = 'UNKNOWN' }), 'UNKNOWN')
  assert.equal(r.stats().uncertain, true)
  stop(r.step(commit()))
  stop(r.step(issue(2)))
  stop(r.step(reserve(attempt(2, 'RETRY'))))
  const resolve = { ...commit(), op: 'RESOLVE_WRITE' }
  stop(r.step({ ...resolve, ticket: 2 }))
  assert.equal(r.step(resolve), 'RECONCILED')
  assert.equal(r.stats().uncertain, false)
  assert.equal(r.stats().writes, 1)
  assert.equal(r.step(commit()), 'ALREADY_COMMITTED')
  assert.equal(r.stats().writes, 1)
})

test('write.no-verdict-reuse', () => {
  for (const change of [p => { p.approval.review = null }, p => { p.approval.review.rule = 'REJECT' },
    p => { p.approval.write = false }, p => { p.approval.review.semantic = 'UNKNOWN' }]) {
    const r = ready()
    assert.equal(r.step(issue()), 'ISSUED')
    stop(r.step(commit(), change))
    assert.equal(r.stats().writes, 0)
  }
})

test('write.independent-sinks', () => {
  const r = ready()
  const display = effect('DISPLAY')
  assert.equal(r.step(issue(1, display)), 'ISSUED')
  stop(r.step(commit()))
  assert.equal(r.step(commit(1, display)), 'COMMITTED')
  assert.equal(r.stats().writes, 0)
  assert.equal(r.stats().displays, 1)
  const write = { ...effect(), operation: 52 }
  assert.equal(r.step(issue(2, write)), 'ISSUED')
  assert.equal(r.step(commit(2, write)), 'COMMITTED')
  assert.equal(r.stats().writes, 1)
})

test('write.invisible-stage', () => {
  const r = ready()
  stop(r.step(issue(1, effect('STAGE'))))
  const stage = { ...effect('STAGE'), batch: 88, preview: 90 }
  assert.equal(r.step(issue(1, stage)), 'ISSUED')
  stop(r.step(commit(1, { ...stage, preview: 99 })))
  assert.equal(r.step(commit(1, stage)), 'STAGED')
  assert.equal(r.stats().staged, 1)
  assert.equal(r.stats().writes, 0)
  assert.equal(r.stats().displays, 0)
  stop(r.step({ op: 'PUBLISH' }))
})

test('write.content-free-stats', () => {
  const r = ready()
  r.step(issue())
  assert.equal(r.step(commit()), 'COMMITTED')
  const report = r.stats()
  assert.ok(Object.isFrozen(report))
  assert.equal(Object.keys(report).sort().join(','), 'bytes,cost,deferred,displays,output,released,reserved,revision,staged,state,uncertain,writes')
  assert.ok(!wire(report).includes('SYSTEM'))
})

test('challenge.denial-terminal', () => {
  for (const field of ['rule', 'semantic']) {
    const r = ready()
    assert.equal(r.step(issue(), p => { p.approval.review[field] = 'REJECT' }), 'DENY')
    stop(r.step(issue(2)))
    stop(r.step(commit(2)))
    assert.equal(r.stats().writes, 0)
  }
})

test('challenge.rejection-then-outage', () => {
  const r = rig()
  r.s.degradedAllowed = true
  r.step(reserve(attempt()))
  r.step(release(attempt()))
  r.step(finish())
  assert.equal(r.step(issue()), 'ISSUED')
  assert.equal(r.step(commit(), p => { p.approval.review.semantic = 'REJECT' }), 'DENY')
  stop(r.step(commit()))
  stop(r.step(issue(2), unavailable))
  assert.equal(r.stats().writes, 0)
})

test('challenge.indeterminate-then-pass', () => {
  for (const label of ['TIMEOUT', 'UNBOUND', 'CONFLICT']) {
    const r = ready()
    assert.equal(r.step(issue(), p => { p.approval.review.semantic = label }), 'ISOLATE')
    stop(r.step(issue(2)))
  }
})

test('challenge.new-epoch-target', () => {
  const r = ready()
  function change(p) { epoch(p); p.scope.prior = 99 }
  const a = attempt(2, 'RETRY')
  r.step(reserve(a), change)
  r.step(release(a), change)
  r.step(finish(2), change)
  const stale = { ...effect(), release: 2 }
  stop(r.step(issue(1, stale), change))
  stop(r.step(commit(1, stale), change))
  assert.equal(r.stats().writes, 0)
})

test('challenge.inspection-required', () => {
  const r = rig()
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  stop(r.step(release(attempt()), p => { delete p.approval.inspection }))
  assert.equal(r.stats().released, 0)
})

test('challenge.delivery-required', () => {
  const r = sent()
  stop(r.step(finish(), p => { delete p.approval.delivery }))
  stop(r.step(issue()))
  assert.equal(r.stats().writes, 0)
})

test('inspection.single-change', () => {
  for (const patch of [{ serial: 1 }, { epoch: 0 }, { id: 2 }, { detector: 91 }, { bytes: '{}' },
    { verdict: 'UNKNOWN' }, { verdict: 'REJECT' }, { verdict: true }, { extra: 1 }]) {
    const r = rig()
    assert.equal(r.step(reserve(attempt())), 'RESERVED')
    stop(r.step(release(attempt()), p => Object.assign(p.approval.inspection, patch)))
    assert.equal(r.stats().released, 0)
  }
})

test('inspection.split-rebuild', () => {
  const r = rig()
  const amended = packet()
  amended.items[1].end = 1
  r.s.sources[1].end = 1
  const a = { ...attempt(), bytes: wire(amended) }
  assert.equal(r.step(reserve(a)), 'RESERVED')
  stop(r.step(release(a), p => { p.approval.inspection.bytes = wire(packet()) }))
  assert.equal(r.stats().released, 0)
  assert.equal(r.step(release(a)), 'RELEASED')
  assert.equal(r.step(finish(), p => { p.approval.delivery.bytes = a.bytes }), 'COMPLETED')
})

test('delivery.mismatch', () => {
  for (const patch of [{ id: 2 }, { route: 99 }, { bytes: '{}' }, { provider: 9 },
    { model: 12 }, { recipient: 8 }, { supplement: true }]) {
    const r = sent()
    assert.equal(r.step(finish(), p => Object.assign(p.approval.delivery, patch)), 'ISOLATE')
    assert.equal(r.stats().uncertain, true)
    assert.equal(r.stats().released, 1)
    stop(r.step(issue()))
    stop(r.step(finish()))
    stop(r.step(reserve(attempt(2, 'RETRY'))))
    assert.equal(r.step({ ...finish(), op: 'RESOLVE_RELEASE' }), 'COMPLETED')
  }
})

test('epoch.prior-reconciled', () => {
  const r = ready()
  assert.equal(r.step(issue()), 'ISSUED')
  assert.equal(r.step(commit()), 'COMMITTED')
  function approved(p) { epoch(p); p.scope.prior = 36 }
  const a = { ...attempt(2, 'REGEN'), outer: 2, inner: 1 }
  assert.equal(r.step(reserve(a), approved), 'RESERVED')
  assert.equal(r.step(release(a), approved), 'RELEASED')
  assert.equal(r.step(finish(2), approved), 'COMPLETED')
  const value = { ...effect(), operation: 52, release: 2, prior: 36 }
  assert.equal(r.step(issue(2, value), approved), 'ISSUED')
  assert.equal(r.step(commit(2, value), approved), 'COMMITTED')
  assert.equal(r.stats().revision, 37)
  assert.equal(r.stats().writes, 2)
})

test('epoch.replacement-root', () => {
  for (const field of ['branch', 'incarnation', 'store', 'generation', 'principal', 'target', 'subject', 'relation']) {
    const r = ready()
    assert.equal(r.step(reserve(attempt(2, 'RETRY')), p => { epoch(p); p.scope[field]++ }), 'ISOLATE')
    assert.equal(r.stats().state, 'LOCKED')
  }
})

test('review.fresh-generation-required', () => {
  const r = ready()
  assert.equal(r.step(issue(), p => { p.approval.review.rule = 'REJECT' }), 'DENY')
  const next = { ...attempt(2, 'REGEN'), outer: 2, inner: 1 }
  assert.equal(r.step(reserve(next)), 'RESERVED')
  assert.equal(r.step(release(next)), 'RELEASED')
  assert.equal(r.step(finish(2)), 'COMPLETED')
  const other = { ...effect(), operation: 52, release: 2 }
  assert.equal(r.step(issue(2, other)), 'ISSUED')
  assert.equal(r.step(commit(2, other)), 'COMMITTED')
  assert.equal(r.stats().released, 2)
})

test('approval.exact-true', () => {
  for (const value of [1, 'yes', 'false', {}, [], null]) {
    const r = ready()
    stop(r.step(issue(), p => { p.approval.write = value }))
  }
})

test('authority.inert-only', () => {
  const r = rig()
  const a = reserve(attempt())
  let calls = 0
  const input = { toJSON() { calls++; return r.proof(a) } }
  stop(r.task.step(wire(a), input))
  assert.equal(calls, 0)
  assert.equal(r.stats().state, 'LOCKED')
  for (const key of Object.keys(limits)) {
    for (const value of [0, -1, true, null, 1.5, 2 ** 53]) {
      assert.equal(createEffectSession(wire({ ...limits, [key]: value })), null)
    }
  }
})

test('recovery.missing-delivery', () => {
  const r = sent()
  stop(r.step(finish(), p => { delete p.approval.delivery }))
  assert.equal(r.stats().uncertain, true)
  stop(r.step(finish()))
  assert.equal(r.step({ ...finish(), op: 'RESOLVE_RELEASE' }), 'COMPLETED')
  assert.equal(r.stats().released, 1)
})

test('recovery.malformed-finish', () => {
  const r = sent()
  stop(r.step({ op: 'FINISH', id: 1, status: 'STOP' }))
  assert.equal(r.stats().uncertain, true)
  stop(r.step(finish()))
  assert.equal(r.step({ ...finish(1, 'FAILED'), op: 'RESOLVE_RELEASE' }), 'FAILED')
})

test('recovery.release-cut', () => {
  for (const change of [p => { epoch(p); p.scope.lease++ }, p => { p.now = 90 }]) {
    const r = sent()
    stop(r.step(finish(), change))
    assert.equal(r.stats().state, 'LOCKED')
    assert.equal(r.stats().uncertain, true)
    assert.equal(r.step({ ...finish(), op: 'RESOLVE_RELEASE' }), 'LOCKED')
    assert.equal(r.stats().released, 1)
    assert.equal(r.stats().writes, 0)
  }
})

test('recovery.write-cut', () => {
  const r = ready()
  assert.equal(r.step(issue()), 'ISSUED')
  assert.equal(r.step(commit(), p => { p.approval.outcome = 'UNKNOWN' }), 'UNKNOWN')
  stop(r.step({ ...commit(), op: 'RESOLVE_WRITE' }, p => { epoch(p); p.scope.owner++ }))
  assert.equal(r.stats().state, 'LOCKED')
  assert.equal(r.stats().uncertain, true)
  assert.equal(r.step(reserve(attempt(2, 'RETRY'))), 'LOCKED')
  assert.equal(r.stats().writes, 0)
  assert.equal(r.stats().revision, 35)
})

test('e3.stage-cuts', () => {
  const stage = { ...effect('STAGE'), batch: 88, preview: 90 }
  for (const edit of [
    p => { epoch(p); p.scope.deletion++ },
    p => { epoch(p); p.scope.lease++ },
    p => { epoch(p); p.scope.policy++ },
  ]) {
    const r = ready()
    assert.equal(r.step(issue(1, stage)), 'ISSUED')
    stop(r.step(commit(1, stage), edit))
    assert.equal(r.stats().staged, 0)
    assert.equal(r.stats().writes, 0)
  }
  const r = ready()
  assert.equal(r.step(issue(1, stage)), 'ISSUED')
  for (const patch of [{ batch: 89 }, { preview: 91 }, { writer: 7 }, { operation: 97 }]) {
    stop(r.step(commit(1, { ...stage, ...patch })))
    assert.equal(r.stats().staged, 0)
  }
  assert.equal(r.step(commit(1, stage)), 'STAGED')
  stop(r.step({ op: 'PUBLISH' }))
  assert.equal(r.stats().writes, 0)
})

test('e3.unproven-outcome', () => {
  for (const outcome of [null, false, 'FAILED', 'OK', 1, {}]) {
    const r = ready()
    assert.equal(r.step(issue()), 'ISSUED')
    assert.equal(r.step(commit(), p => { p.approval.outcome = outcome }), 'UNKNOWN')
    assert.equal(r.stats().writes, 0)
    stop(r.step(issue(2, { ...effect(), operation: 88 })))
    assert.equal(r.step({ ...commit(), op: 'RESOLVE_WRITE' }, p => {
      p.approval.outcome = 'ROLLED_BACK'
    }), 'ROLLED_BACK')
    stop(r.step(commit()))
    assert.equal(r.stats().revision, 35)
  }
})

test('e10.unsupported-split', () => {
  // No free-text serializer is authorized in this envelope. Even a valid
  // packet as a nested string or a split service control must stay outside.
  for (const item of ['T001', ['T0', '01'], { notice: ['T0', '01'] }, wire(packet())]) {
    const r = rig()
    const p = packet()
    p.items[0].token = item
    stop(r.step(reserve({ ...attempt(), bytes: wire(p) })))
    stop(r.step(reserve({ ...attempt(), bytes: wire(item) })))
    assert.equal(r.stats().reserved, 0)
  }
  const r = rig()
  r.s.sources[0].role = 'SERVICE'
  r.s.sources[2].role = 'SERVICE'
  stop(r.step(reserve(attempt())))
})

test('e10.no-partial-completion', () => {
  for (const status of ['', ' ', 'STREAM', 'TRUNCATED', 'STOP ', 'OTHER', null]) {
    const r = sent()
    stop(r.step({ ...finish(), status }))
    assert.equal(r.stats().uncertain, true)
    stop(r.step(issue()))
    assert.equal(r.stats().released, 1)
  }
  for (const candidate of ['', ' ', {}, null]) {
    const r = sent()
    stop(r.step({ ...finish(), candidate }))
    stop(r.step(issue()))
    assert.equal(r.stats().writes, 0)
  }
})

test('e15.wait-matrix', () => {
  const changes = [
    p => { p.now = 90 },
    p => { epoch(p); p.scope.contact = false },
    p => { epoch(p); p.scope.deletion++ },
    p => { epoch(p); p.scope.sources[1].token++ },
    p => { epoch(p); p.scope.model++ },
    p => { epoch(p); p.scope.audience++ },
    p => { epoch(p); p.scope.direct.textVersion++ },
    p => { epoch(p); p.scope.credential++ },
    p => { epoch(p); p.scope.policy++ },
    p => { epoch(p); p.scope.vendor = 'WITHDRAWN' },
    p => { epoch(p); p.scope.sources[3].noCloud = true },
    p => { epoch(p); p.scope.cancelled = true },
  ]
  for (const kind of ['FIRST', 'RETRY', 'REGEN', 'HELPER']) {
    for (const change of [...changes, null]) {
      const r = rig()
      r.s.direct = notice('DIRECT')
      let a = attempt()
      const spent = kind === 'FIRST' ? 0 : 1
      if (spent) {
        assert.equal(r.step(reserve(a)), 'RESERVED')
        assert.equal(r.step(release(a)), 'RELEASED')
        assert.equal(r.step(finish(1, 'FAILED')), 'FAILED')
        a = attempt(2, kind)
        if (kind === 'REGEN') Object.assign(a, { inner: 1, outer: 2 })
      }
      assert.equal(r.step(reserve(a)), 'RESERVED')
      const outcome = r.step(release(a), change)
      if (change) stop(outcome)
      else assert.equal(outcome, 'RELEASED')
      assert.equal(r.stats().released, spent + (change ? 0 : 1))
      assert.equal(r.stats().writes, 0)
    }
  }
})

test('e15.visibility-after-withdrawal', () => {
  for (const sink of ['DISPLAY', 'WRITE']) {
    const r = ready()
    const e = effect(sink)
    assert.equal(r.step(issue(1, e)), 'ISSUED')
    stop(r.step(commit(1, e), p => { epoch(p); p.scope.sources[3].noCloud = true }))
    assert.equal(r.stats().released, 1)
    assert.equal(r.stats().writes + r.stats().displays, 0)
  }
})

test('am01.isolate-either-order', () => {
  for (const fault of [v => { v.origin = 'REAL' }, v => { v.origin = 'UNKNOWN_ORIGIN' },
    v => { delete v.revision }, v => { v.parents = [99] }, v => { v.parents = [4] }]) {
    for (const reverse of [true, false]) {
      const r = rig()
      const status = r.step(reserve(attempt()), p => {
        p.scope.sources[1].role = 'INVALID'
        fault(p.scope.sources[3])
        if (reverse) p.scope.sources.reverse()
      })
      assert.equal(status, 'ISOLATE')
      assert.equal(r.stats().state, 'LOCKED')
      assert.equal(r.step(reserve(attempt()), epoch), 'LOCKED')
      assert.equal(r.stats().released, 0)
    }
  }
})

test('am01.required-and-clean-refusal', () => {
  for (const required of [true, false]) {
    const r = rig()
    const status = r.step(reserve(attempt()), p => {
      p.scope.sources[1].role = 'INVALID'
      if (required) {
        p.scope.sources[2].origin = 'REAL'
        p.scope.choices['UC-12'] = 'REQUIRED'
      }
    })
    assert.equal(status, required ? 'ISOLATE' : 'DENY')
    assert.equal(r.step(reserve(attempt()), epoch), required ? 'LOCKED' : 'RESERVED')
    assert.equal(r.stats().released, 0)
  }
})

const owner = { manager: 71, registry: 72, task: 9 }
const ref = (sink = 'RELEASE') => ({
  store: 19, branch: 20, generation: 21, incarnation: 22, epoch: 1,
  sink, release: 1, ticket: sink === 'RELEASE' ? 0 : 1,
  operation: sink === 'RELEASE' ? 0 : 51, target: sink === 'RELEASE' ? 0 : 34,
})

function managed(sink = 'RELEASE', settled = false) {
  assert.equal(typeof createManagedEffectSession, 'function')
  const m = createManagedEffectSession(wire(limits), wire(owner))
  const r = rig({}, m.task)
  let serial = 0
  function query(outcome = 'STATUS', edit, key = ref(sink)) {
    const request = { key, outcome }
    const grant = { ...owner, serial: ++serial, now: 7, until: 8,
      independent: true, current: true, authorized: true, request: copy(request) }
    if (edit) edit(grant)
    return m.manage(wire(request), wire(grant))
  }
  assert.equal(r.step(reserve(attempt())), 'RESERVED')
  assert.equal(r.step(release(attempt())), 'RELEASED')
  if (sink !== 'RELEASE') {
    assert.equal(r.step(finish()), 'COMPLETED')
    const e = effect(sink)
    if (sink === 'STAGE') Object.assign(e, { batch: 80, preview: 81 })
    assert.equal(r.step(issue(1, e)), 'ISSUED')
    assert.equal(r.step(commit(1, e), p => {
      if (!settled) p.approval.outcome = 'UNKNOWN'
    }), settled ? (sink === 'STAGE' ? 'STAGED' : 'COMMITTED') : 'UNKNOWN')
  }
  return { ...r, query }
}

test('am02.separate-handle', () => {
  assert.equal(typeof createManagedEffectSession, 'function')
  assert.equal(rig().task.manage, undefined)
  for (const opts of [{}, { ...owner, task: 11 }, { ...owner, registry: 0 }, { ...owner, extra: 1 }]) {
    assert.equal(createManagedEffectSession(wire(limits), wire(opts)), null)
  }
  const r = managed()
  assert.equal(r.task.manage, undefined)
  assert.equal(r.query('CONFIRMED'), 'DENY')
  assert.equal(r.step(finish()), 'COMPLETED')
  assert.equal(r.query(), 'CONFIRMED')
})

test('am02.late-flight', () => {
  for (const status of ['CONFIRMED', 'FAILED']) {
    const r = managed()
    stop(r.step(finish(), p => { epoch(p); p.scope.owner++ }))
    const snapshot = wire(r.stats())
    assert.equal(r.query(), 'UNRESOLVED')
    assert.equal(r.query('COMMITTED'), 'DENY')
    assert.equal(r.query(status), status)
    assert.equal(r.query(), status)
    assert.equal(r.query(status), status)
    assert.equal(r.query(status === 'FAILED' ? 'CONFIRMED' : 'FAILED'), 'DENY')
    assert.equal(r.step(finish()), 'LOCKED')
    assert.equal(r.step(reserve(attempt(2, 'RETRY'))), 'LOCKED')
    assert.equal(wire(r.stats()), snapshot)
    assert.equal(r.stats().released, 1)
  }
})

test('am02.late-sinks', () => {
  for (const sink of ['DISPLAY', 'WRITE', 'STAGE']) {
    for (const outcome of ['COMMITTED', 'ROLLED_BACK']) {
      const r = managed(sink)
      stop(r.step(commit(), p => { p.now = 91 }))
      const snapshot = wire(r.stats())
      const afterExpiry = p => { p.now = 95; p.until = 100 }
      assert.equal(r.query('STATUS', afterExpiry), 'UNRESOLVED')
      assert.equal(r.query('CONFIRMED', afterExpiry), 'DENY')
      assert.equal(r.query(outcome, afterExpiry), outcome)
      assert.equal(r.query('STATUS', afterExpiry), outcome)
      assert.equal(r.step({ ...commit(), op: 'RESOLVE_WRITE' }), 'LOCKED')
      assert.equal(r.step(issue(2)), 'LOCKED')
      assert.equal(wire(r.stats()), snapshot)
      assert.equal(r.stats().writes + r.stats().displays + r.stats().staged, 0)
    }
  }
})

test('am02.committed-after-cut', () => {
  const r = managed('WRITE', true)
  assert.equal(r.step(commit()), 'ALREADY_COMMITTED')
  assert.equal(r.step(commit(), p => { epoch(p); p.scope.prior++ }), 'BLOCKED')
  assert.equal(r.query(), 'COMMITTED')
  assert.equal(r.query('ROLLED_BACK'), 'DENY')
  assert.equal(r.query(), 'COMMITTED')
  assert.equal(r.stats().writes, 1)
  assert.equal(r.stats().revision, 36)
})

test('am02.management-proof', () => {
  for (const patch of [{ manager: 1 }, { registry: 8 }, { task: 66 }, { independent: false },
    { current: false }, { authorized: 1 }, { serial: 0 }, { now: 4 }, { until: 7 }, { content: 4 }]) {
    const r = managed('WRITE')
    stop(r.step(commit(), epoch))
    assert.equal(r.query('COMMITTED', p => Object.assign(p, patch)), 'DENY')
    assert.equal(r.query(), 'UNRESOLVED')
  }
  const r = managed('WRITE')
  stop(r.step(commit(), epoch))
  assert.equal(r.query(), 'UNRESOLVED')
  assert.equal(r.query('COMMITTED', p => { p.serial = 1 }), 'DENY')
  assert.equal(r.query('COMMITTED', p => { p.request.outcome = 'STATUS' }), 'DENY')
  assert.equal(r.query('COMMITTED', p => { p.now = 6 }), 'DENY')
  assert.equal(r.query(), 'UNRESOLVED')
})

test('am02.identity', () => {
  const r = managed('WRITE')
  stop(r.step(commit(), epoch))
  for (const field of Object.keys(ref('WRITE'))) {
    const key = ref('WRITE')
    key[field] = field === 'sink' ? 'DISPLAY' : key[field] + 1
    assert.equal(r.query('COMMITTED', null, key), 'DENY')
  }
  assert.equal(r.query('COMMITTED', null, { ...ref('WRITE'), payload: 9 }), 'DENY')
  assert.equal(r.query(), 'UNRESOLVED')
  assert.equal(r.query('COMMITTED'), 'COMMITTED')
  assert.equal(r.stats().state, 'LOCKED')
})

test('am02.expired-observation', () => {
  const r = managed('WRITE')
  stop(r.step(commit(), epoch))
  assert.equal(r.query('COMMITTED', p => { p.now = 91 }), 'DENY')
  assert.equal(r.query('COMMITTED'), 'DENY')
  const fresh = p => { p.now = 92; p.until = 93 }
  assert.equal(r.query('STATUS', fresh), 'UNRESOLVED')
  assert.equal(r.query('ROLLED_BACK', fresh), 'ROLLED_BACK')
  assert.equal(r.stats().state, 'LOCKED')
  assert.equal(r.stats().released, 1)
})
