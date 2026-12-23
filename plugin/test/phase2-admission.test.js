import test from 'node:test'
import assert from 'node:assert/strict'
import { compareFragment } from '../src/memory/admission.js'

// M1 synthetic, metadata only. Numeric references have no external meaning.
const choices = Array.from({ length: 24 }, (_, i) => 'UC-' + String(i + 1).padStart(2, '0'))
choices.push('J-04', 'C05')

function node(id) {
  return {
    id, revision: 2, origin: 'REGISTERED', deletion: 'NONE', turnExcluded: false,
    kind: 'COGNITIVE', local: true, noCloud: false, vendor: 'CURRENT', invalidating: false,
  }
}

function fixture(fragment = 'f00000001', start = 0, end = 3) {
  const request = {
    consumer: 'SYNTHETIC_SELECTOR', operation: 'COMPARE_ID', purpose: 'STRUCTURE',
    channel: 'LOCAL', principal: 1, recipient: 2, subject: 3, relation: 4, audience: 5,
    request: 6, attempt: 1, fragment,
  }
  const version = {
    cut: 10, store: 1, branch: 2, generation: 3, incarnation: 4, publication: 5,
    verifier: 6, endpoint: 7, deletion: 8, restriction: 9, policy: 10, audience: 11,
    consent: 12, classification: 13, registry: 14, coverage: 15, switches: 16,
    vendor: 17, labels: 18, evidence: 19, rules: 20, proof: 21,
  }
  const target = { id: 11, revision: 2, event: 7, turn: 8, speaker: 9, subject: 3, relation: 4 }
  const atom = { fragment, parent: 11, revision: 2, map: 1, seal: 9, start, end }
  const binding = { registered: true, envelope: { ...request }, version, target, atom }
  const state = {
    intent: { envelope: { ...request }, version: { ...version } },
    source: { cut: 10, key: { ...target }, fragment, registered: true, classification: 'CURRENT' },
    span: { cut: 10, atom: { ...atom }, size: 8, unit: 'UTF8', trusted: true, aligned: true, single: true, visible: true },
    lineage: {
      cut: 10, complete: true, reverse: true, scope: fragment,
      // 11 depends on 12 for content and 13 for control. Both depend on 14.
      manifest: [
        { id: 11, revision: 2, parents: [12, 13] }, { id: 12, revision: 2, parents: [14] },
        { id: 13, revision: 2, parents: [14] }, { id: 14, revision: 2, parents: [] },
      ],
      nodes: [11, 12, 13, 14].map(node),
    },
    policy: {
      cut: 10, rule: 20, scope: fragment, effect: { ...request }, attested: true,
      cells: Object.fromEntries(choices.map(id => [id, 'IRRELEVANT'])),
      notice: 'PRE', switch42: 'OFF', switch43: 'OFF', expanded: false, needs42: false, needs43: false,
      judgment: 'IRRELEVANT', validity: 'VALID', published: true,
      local: true, grant: true, purpose: true, recipient: true, audience: true, coverage: true, fade: true, consent: true,
    },
    frontier: {
      cut: 10, effect: { ...request }, status: 'CURRENT', unique: true, independent: true, continuous: true,
      replay: 'COMPLETE', l04: 'KNOWN', store: 1, branch: 2, generation: 3,
      incarnation: 4, publication: 5, verifier: 6, endpoint: 7, deletion: 8, restriction: 9, vendor: 17,
    },
    use: { cut: 10, effect: { ...request }, from: 8, until: 12, now: 10, cancelled: false, status: 'READY' },
  }
  return { request, binding, state }
}

function check(f, disposition, reason, reasons = [reason]) {
  const actual = compareFragment(f.request, f.binding, f.state)
  const selection = disposition === 'ALLOW' ? { fragment: f.request.fragment } : null
  assert.deepEqual(actual, { selection, control: { disposition, reason, reasons } })
  return actual
}

const exact = f => check(f, 'ALLOW', 'EXACT')
const deny = (f, reason) => check(f, 'DENY', reason)
const missing = f => check(f, 'ISOLATE', 'EVIDENCE')

test('exact.one-id', () => {
  const f = fixture()
  const before = JSON.stringify(f)
  const a = exact(f)
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.selection))
  assert.ok(Object.isFrozen(a.control) && Object.isFrozen(a.control.reasons))
  assert.notEqual(a, exact(f))
  assert.equal(JSON.stringify(f), before)
})

test('exact.frozen', () => {
  function freeze(x) {
    if (x && typeof x === 'object') {
      for (const value of Object.values(x)) freeze(value)
      Object.freeze(x)
    }
    return x
  }
  exact(freeze(fixture()))
})

test('scope.operation', () => {
  for (const op of ['READ', 'TEXT', 'SEARCH', 'WRITE', 'SEND', 'RETRY', 'COVER', 'AUTHORIZE']) {
    const f = fixture()
    f.request.operation = f.binding.envelope.operation = op
    deny(f, 'SCOPE')
  }
})

test('scope.actor-and-purpose', () => {
  for (const k of Object.keys(fixture().request)) {
    const f = fixture()
    const orig = f.request[k]
    f.request[k] = typeof orig === 'number' ? orig + 1 : 'f00000002'
    deny(f, 'SCOPE')
    delete f.request[k]
    deny(f, 'SCOPE')
  }
  for (const field of ['consumer', 'purpose', 'channel']) {
    const f = fixture()
    f.request[field] = f.binding.envelope[field] = 'OTHER'
    deny(f, 'SCOPE')
  }
})

test('scope.substitution', () => {
  for (const key of ['start', 'end', 'text', 'issuer', 'frontier', 'noCloud', Symbol('x')]) {
    const f = fixture()
    f.request[key] = 1
    deny(f, 'SCOPE')
  }
  const f = fixture()
  f.binding.registered = false
  deny(f, 'SCOPE')
  f.binding = null
  deny(f, 'SCOPE')
})

test('scope.no-lookup', () => {
  let reads = 0
  const f = fixture()
  f.request.channel = 'REMOTE'
  f.state = new Proxy({}, { ownKeys() { reads++ }, getPrototypeOf() { reads++ } })
  deny(f, 'SCOPE')
  assert.equal(reads, 0)
})

test('scope.opaque-only', () => {
  for (const x of ['', 'a', 'f00000001\n', ' f00000001', 1, {}, null, 'f00000001.more']) {
    const f = fixture(x)
    deny(f, 'SCOPE')
  }
})

test('shape.no-coercion', () => {
  for (const bad of [null, NaN, Infinity, -1, 0, 0.5, 2 ** 53, '1', true, {}]) {
    const f = fixture()
    f.request.principal = f.binding.envelope.principal = bad
    deny(f, 'SCOPE')
  }
})

test('shape.accessor', () => {
  const f = fixture()
  let calls = 0
  Object.defineProperty(f.state.policy, 'grant', { get() { calls++; return true } })
  missing(f)
  Object.defineProperty(f.request, 'subject', { get() { calls++; return 3 } })
  deny(f, 'SCOPE')
  assert.equal(calls, 0)
})

test('shape.plain-and-closed', () => {
  for (const altered of [Object.create(fixture().request), [], undefined, null, 1, () => {}]) {
    const f = fixture()
    f.request = altered
    deny(f, 'SCOPE')
  }
  const f = fixture()
  Object.defineProperty(f.state.use, 'extra', { value: true })
  missing(f)
})

test('shape.seven-blocks', () => {
  for (const key of Object.keys(fixture().state)) {
    const f = fixture()
    delete f.state[key]
    if (key === 'frontier') check(f, 'ISOLATE', 'FRONTIER')
    else missing(f)
  }
  const f = fixture()
  f.state = null
  check(f, 'ISOLATE', 'FRONTIER')
})

test('frontier.unknown', () => {
  for (const patch of [
    { status: 'CONFLICT' }, { status: 'UNKNOWN' }, { status: 'invented' },
    { l04: 'UNKNOWN' }, { independent: false }, { unique: false }, { continuous: false },
    { replay: 'GAP' }, { status: 'PENDING', continuous: false }, { endpoint: null },
  ]) {
    const f = fixture()
    Object.assign(f.state.frontier, patch)
    check(f, 'ISOLATE', 'FRONTIER')
  }
})

test('frontier.internal-fork', () => {
  for (const [k, v] of Object.entries(fixture().state.frontier)) {
    if (typeof v !== 'number') continue
    const f = fixture()
    f.state.frontier[k]++
    check(f, 'ISOLATE', 'FRONTIER')
  }
})

test('frontier.transitions', () => {
  const f = fixture()
  f.state.frontier.status = 'PENDING'
  f.state.frontier.replay = 'PENDING'
  check(f, 'HOLD', 'TRANSITION')
  f.state.frontier.status = 'CURRENT'
  check(f, 'ISOLATE', 'FRONTIER')
  f.state.frontier.replay = 'COMPLETE'
  f.state.frontier.status = 'SUPERSEDED'
  deny(f, 'STALE')
})

test('cut.all-epochs', () => {
  for (const field of Object.keys(fixture().binding.version)) {
    const f = fixture()
    f.binding.version[field]++
    deny(f, 'STALE')
    delete f.binding.version[field]
    missing(f)
  }
})

test('cut.authority-blocks', () => {
  for (const field of ['policy', 'source', 'span', 'lineage', 'use']) {
    const f = fixture()
    f.state[field].cut++
    missing(f)
  }
})

test('cut.intent-change', () => {
  for (const key of ['request', 'recipient', 'principal', 'relation', 'subject', 'audience', 'attempt']) {
    const f = fixture()
    f.state.intent.envelope[key]++
    deny(f, 'STALE')
  }
})

test('use.half-open', () => {
  const f = fixture()
  f.state.use.now = 8
  exact(f)
  for (const time of [7, 12, 13]) {
    f.state.use.now = time
    deny(f, 'STALE')
  }
  f.state.use.now = 10
  f.state.use.cancelled = true
  deny(f, 'STALE')
})

test('use.contradiction', () => {
  for (const patch of [{ now: NaN }, { now: -1 }, { until: 8 }, { until: 7 }, { cancelled: 0 }]) {
    const f = fixture()
    Object.assign(f.state.use, patch)
    missing(f)
  }
})

test('use.unclassified', () => {
  const f = fixture()
  f.state.use.status = 'UNSUPPORTED'
  check(f, 'ISOLATE', 'UNCLASSIFIED')
})

test('source.identity', () => {
  for (const k of Object.keys(fixture().binding.target)) {
    const f = fixture()
    f.state.source.key[k]++
    deny(f, 'ORIGIN')
  }
  const f = fixture()
  f.state.source.fragment = 'f00000002'
  deny(f, 'ORIGIN')
})

test('source.registration', () => {
  const f = fixture()
  f.state.source.registered = false
  deny(f, 'ORIGIN')
  f.state.source.registered = 'true'
  missing(f)
  f.state.source.registered = true
  f.binding.target.subject++
  missing(f)
})

test('source.provenance', () => {
  for (const origin of ['SELF', 'UNREGISTERED', 'REAL', 'MIXED_REAL', 'UNKNOWN_ORIGIN']) {
    for (const leaf of [0, 1, 2, 3]) {
      const f = fixture()
      f.state.lineage.nodes[leaf].origin = origin
      deny(f, 'ORIGIN')
    }
  }
})

test('source.known-vs-unknown', () => {
  const f = fixture()
  f.state.lineage.nodes[0].origin = 'UNKNOWN'
  missing(f)
  f.state.lineage.nodes[0].origin = 'REGISTERED'
  f.state.source.classification = 'UNVERIFIED'
  missing(f)
})

test('source.pending', () => {
  for (const state of ['PENDING', 'LEGACY']) {
    const f = fixture()
    f.state.source.classification = state
    check(f, 'HOLD', 'TRANSITION')
  }
})

test('exclude.turn', () => {
  for (const f of [fixture(), fixture('f00000003', 4, 8)]) {
    f.state.lineage.nodes[0].turnExcluded = true
    deny(f, 'EXCLUDED')
  }
})

test('exclude.pending-and-cleared', () => {
  for (const deletion of ['ACCEPTED', 'CLEARED']) {
    for (const i of [0, 1, 2, 3]) {
      const f = fixture()
      f.state.lineage.nodes[i].deletion = deletion
      deny(f, 'EXCLUDED')
    }
  }
})

test('exclude.origin-class', () => {
  for (const kind of ['SERVICE', 'PERMANENT', 'DISALLOWED']) {
    const f = fixture()
    f.state.lineage.nodes[1].kind = kind
    deny(f, 'EXCLUDED')
  }
})

test('span.rounding', () => {
  for (const [start, end] of [[1, 3], [0, 2], [2, 2], [3, 2], [0, 9]]) {
    const f = fixture()
    Object.assign(f.state.span.atom, { start, end })
    deny(f, 'SPAN')
  }
})

test('span.invalid-data', () => {
  for (const v of [-1, null, NaN, 1.5, 2 ** 53, '1']) {
    const f = fixture()
    f.state.span.atom.start = v
    missing(f)
  }
  const f = fixture()
  f.state.span.trusted = false
  missing(f)
})

test('span.identity', () => {
  for (const key of ['map', 'seal', 'revision']) {
    const f = fixture()
    f.state.span.atom[key]++
    deny(f, 'SPAN')
  }
  const f = fixture()
  f.state.span.atom.fragment = 'f00000002'
  deny(f, 'SPAN')
  const g = fixture()
  g.state.span.unit = 'UTF16'
  deny(g, 'SPAN')
})

test('span.alignment', () => {
  for (const flag of ['visible', 'aligned', 'single']) {
    const f = fixture()
    f.state.span[flag] = false
    deny(f, 'SPAN')
  }
})

test('span.hidden-middle', () => {
  exact(fixture())
  const gap = fixture('f00000002', 3, 4)
  gap.state.span.visible = false
  deny(gap, 'SPAN')
  const union = fixture('f00000004', 0, 8)
  union.state.span.single = false
  deny(union, 'SPAN')
  exact(fixture('f00000003', 4, 8))
})

test('deps.root-alone', () => {
  const f = fixture()
  const l = f.state.lineage
  l.nodes.length = l.manifest.length = 1
  l.manifest[0].parents = []
  exact(f)
  l.complete = false
  missing(f)
})

test('deps.unordered', () => {
  const f = fixture()
  f.state.lineage.nodes.reverse()
  f.state.lineage.manifest[0].parents.reverse()
  f.state.lineage.manifest.reverse()
  exact(f)
  f.state.lineage.nodes[0].deletion = 'ACCEPTED'
  f.state.lineage.nodes[1].local = false
  check(f, 'DENY', 'EXCLUDED', ['EXCLUDED', 'POLICY'])
  f.state.lineage.nodes.reverse()
  check(f, 'DENY', 'EXCLUDED', ['EXCLUDED', 'POLICY'])
})

test('deps.unproven', () => {
  for (const patch of [{ complete: false }, { reverse: false }, { nodes: [] }, { manifest: [] }, { scope: 'f00000003' }]) {
    const f = fixture()
    Object.assign(f.state.lineage, patch)
    missing(f)
  }
})

test('deps.dangling-revision', () => {
  for (const mutate of [
    l => l.nodes.pop(), l => l.nodes[2].revision++, l => l.nodes[0].id++,
    l => l.manifest[0].parents.push(99), l => l.manifest[0].parents.push(12),
    l => l.manifest[3].parents.push(11), l => l.manifest[2].parents.push(13),
    l => l.manifest[0].parents.pop(), l => l.manifest[2].id++,
    l => { l.nodes[0].revision++; l.manifest[0].revision++ },
  ]) {
    const f = fixture()
    mutate(f.state.lineage)
    missing(f)
  }
})

test('deps.invalid-array', () => {
  for (const mutate of [
    l => { delete l.nodes[1] }, l => { l.nodes.extra = 1 },
    l => { l.manifest[1].parents.length = 65536 },
    l => { l.nodes.length = 65536 },
    l => { Object.defineProperty(l.nodes, '1', { get() { throw Error() } }) },
  ]) {
    const f = fixture()
    mutate(f.state.lineage)
    missing(f)
  }
})

test('deps.no-unrelated-effect', () => {
  const f = fixture()
  // Unreconciled extra material must not contribute a diagnosis about that item.
  f.state.lineage.nodes.push({ ...node(20), deletion: 'CLEARED' })
  f.state.lineage.manifest.push({ id: 20, revision: 2, parents: [] })
  missing(f)
  const unrelated = fixture('f00000005')
  exact(unrelated)
})

test('deps.cloud-only', () => {
  const f = fixture()
  f.state.lineage.nodes[2].noCloud = true
  f.state.lineage.nodes[3].vendor = 'REVOKED'
  exact(f)
  f.state.lineage.nodes[2].local = false
  deny(f, 'POLICY')
  f.state.lineage.nodes[2].local = true
  delete f.state.lineage.nodes[3].noCloud
  missing(f)
})

test('deps.uncertain', () => {
  for (const key of Object.keys(node(1))) {
    const f = fixture()
    delete f.state.lineage.nodes[1][key]
    missing(f)
  }
  const f = fixture()
  f.state.lineage.nodes[2].invalidating = true
  check(f, 'HOLD', 'TRANSITION')
})

test('policy.local-bars', () => {
  for (const k of ['local', 'grant', 'purpose', 'recipient', 'audience', 'coverage', 'fade', 'consent']) {
    const f = fixture()
    f.state.policy[k] = false
    deny(f, 'POLICY')
    f.state.policy[k] = 1
    missing(f)
    delete f.state.policy[k]
    missing(f)
  }
})

test('policy.rule-binding', () => {
  for (const patch of [{ attested: false }, { rule: 19 }, { scope: 'f00000002' }, { validity: 'UNKNOWN' }]) {
    const f = fixture()
    Object.assign(f.state.policy, patch)
    missing(f)
  }
  const f = fixture()
  f.state.policy.validity = 'INVALID'
  deny(f, 'EXCLUDED')
})

test('policy.judgment', () => {
  const f = fixture()
  f.state.policy.judgment = 'MISSING'
  check(f, 'HOLD', 'DECISION')
  f.state.policy.judgment = 'INFERRED'
  missing(f)
  f.state.policy.judgment = 'IRRELEVANT'
  f.state.policy.published = false
  check(f, 'HOLD', 'TRANSITION')
})

test('policy.all-open-cells', () => {
  for (const cell of choices) {
    const f = fixture()
    f.state.policy.cells[cell] = 'REQUIRED'
    check(f, 'HOLD', 'DECISION')
    f.state.policy.cells[cell] = 'UNSAFE'
    check(f, 'ISOLATE', 'DISPUTED')
    f.state.policy.cells[cell] = 'RESOLVED'
    missing(f)
    delete f.state.policy.cells[cell]
    missing(f)
  }
})

test('policy.disputed-priority', () => {
  const f = fixture()
  f.state.policy.cells['UC-01'] = 'REQUIRED'
  f.state.policy.cells.C05 = 'UNSAFE'
  check(f, 'ISOLATE', 'DISPUTED')
  f.state.frontier.unique = false
  check(f, 'ISOLATE', 'FRONTIER', ['FRONTIER', 'DISPUTED'])
})

test('switch.four-combinations', () => {
  for (const a of ['ON', 'OFF']) {
    for (const b of ['ON', 'OFF']) {
      const f = fixture()
      Object.assign(f.state.policy, { switch42: a, switch43: b, expanded: b === 'ON' })
      exact(f)
      f.state.policy.expanded = b !== 'ON'
      deny(f, 'POLICY')
    }
  }
})

test('switch.c19-and-invalidation', () => {
  for (const notice of ['REVERSED', 'INVALIDATED']) {
    const f = fixture()
    Object.assign(f.state.policy, { switch42: 'ON', switch43: 'ON', notice: 'INFORMED' })
    exact(f)
    f.state.policy.notice = notice
    deny(f, 'POLICY')
    f.state.policy.expanded = true
    exact(f)
    f.state.lineage.nodes[0].deletion = 'ACCEPTED'
    deny(f, 'EXCLUDED')
  }
})

test('switch.no-activation', () => {
  for (const key of ['needs42', 'needs43']) {
    const f = fixture()
    f.state.policy[key] = true
    check(f, 'HOLD', 'DECISION')
  }
  for (const patch of [{ switch42: null }, { switch43: 'OPEN' }, { notice: 'INFORMED' }, { notice: 'UNKNOWN' }, { expanded: undefined }]) {
    const f = fixture()
    Object.assign(f.state.policy, patch)
    missing(f)
  }
})

test('order.decision-with-independent-bars', () => {
  const f = fixture()
  f.state.policy.cells['UC-14'] = 'REQUIRED'
  f.state.policy.local = false
  check(f, 'HOLD', 'DECISION', ['DECISION', 'POLICY'])
  f.state.source.registered = false
  check(f, 'HOLD', 'DECISION', ['DECISION', 'ORIGIN', 'POLICY'])
  f.state.lineage.nodes[0].turnExcluded = true
  check(f, 'ISOLATE', 'DISPUTED', ['DISPUTED', 'EXCLUDED', 'ORIGIN', 'POLICY'])
})

test('order.full', () => {
  const f = fixture()
  f.state.frontier.status = 'CONFLICT'
  f.state.policy.cells['UC-04'] = 'REQUIRED'
  f.state.policy.validity = 'INVALID'
  f.state.use.cancelled = true
  f.state.source.registered = false
  f.state.span.visible = false
  f.state.policy.grant = false
  f.state.policy.published = false
  check(f, 'ISOLATE', 'FRONTIER', ['FRONTIER', 'DISPUTED', 'STALE', 'EXCLUDED', 'ORIGIN', 'SPAN', 'POLICY', 'TRANSITION'])
})

test('order.deny-before-pending', () => {
  const f = fixture()
  f.state.frontier.status = 'PENDING'
  f.state.lineage.nodes[1].local = false
  check(f, 'DENY', 'POLICY', ['POLICY', 'TRANSITION'])
})

test('order.stale-choice', () => {
  const f = fixture()
  f.binding.version.branch++
  f.state.policy.cells['UC-17'] = 'REQUIRED'
  check(f, 'HOLD', 'DECISION', ['DECISION', 'STALE'])
  f.state.policy.cells['UC-17'] = 'UNSAFE'
  check(f, 'ISOLATE', 'DISPUTED', ['DISPUTED', 'STALE'])
})

test('bind.same-cut-reuse', () => {
  for (const field of ['principal', 'request', 'attempt', 'recipient', 'audience']) {
    const f = fixture()
    // New registered request at the same cut. The three old proofs must not follow it.
    for (const e of [f.request, f.binding.envelope, f.state.intent.envelope]) e[field]++
    check(f, 'ISOLATE', 'FRONTIER', ['FRONTIER', 'EVIDENCE'])
  }
})

test('bind.wrong-parent', () => {
  const f = fixture()
  f.binding.target.id = f.state.source.key.id = 101
  f.state.lineage.nodes[0].id = f.state.lineage.manifest[0].id = 101
  missing(f)
})

test('order.unsafe-mixed', () => {
  const f = fixture()
  f.state.policy.cells['UC-12'] = 'REQUIRED'
  f.state.lineage.nodes[2].origin = 'MIXED_REAL'
  check(f, 'ISOLATE', 'DISPUTED', ['DISPUTED', 'ORIGIN'])
})

test('order.missing-block-known-bar', () => {
  const f = fixture()
  delete f.state.span
  f.state.policy.audience = false
  f.state.lineage.nodes[0].deletion = 'ACCEPTED'
  check(f, 'ISOLATE', 'EVIDENCE', ['EVIDENCE', 'EXCLUDED', 'POLICY'])
})

test('bind.single-proof-change', () => {
  for (const block of ['policy', 'use', 'frontier']) {
    for (const key of Object.keys(fixture().request)) {
      const f = fixture()
      const effect = f.state[block].effect
      effect[key] = typeof effect[key] === 'number' ? effect[key] + 1 : 'f00000002'
      if (block === 'frontier') check(f, 'ISOLATE', 'FRONTIER')
      else missing(f)
    }
  }
})

test('bind.swap-between-attempts', () => {
  const first = fixture()
  const next = fixture()
  for (const e of [next.request, next.binding.envelope, next.state.intent.envelope,
    next.state.frontier.effect, next.state.policy.effect, next.state.use.effect]) e.attempt++
  exact(next)
  next.state.use = first.state.use
  missing(next)
  next.state.policy = first.state.policy
  missing(next)
})

test('span.transplanted-atom', () => {
  const f = fixture()
  f.state.span.atom.parent++
  deny(f, 'SPAN')
  f.state.span.atom.parent = f.binding.atom.parent
  exact(f)
})

test('deps.bound', () => {
  const f = fixture()
  const l = f.state.lineage
  l.nodes = []
  l.manifest = []
  for (let i = 0; i < 128; i++) {
    const id = i + 11
    l.nodes.push(node(id))
    l.manifest.push({ id, revision: 2, parents: i === 127 ? [] : [id + 1] })
  }
  exact(f)
  l.nodes[127].turnExcluded = true
  deny(f, 'EXCLUDED')
  l.manifest[127].parents.push(139)
  l.manifest.push({ id: 139, revision: 2, parents: [] })
  l.nodes.push(node(139))
  missing(f)
})

test('order.no-implicit-request', () => {
  for (const key of choices) {
    const f = fixture()
    f.state.policy.cells[key] = 'REQUIRED'
    f.state.lineage.nodes[1].local = false
    f.state.lineage.nodes[3].deletion = 'ACCEPTED'
    check(f, 'ISOLATE', 'DISPUTED', ['DISPUTED', 'EXCLUDED', 'POLICY'])
  }
})
