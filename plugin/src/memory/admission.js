/**
 * G1-A, one offline synthetic selector. All authority-side records must come from
 * independent, trusted issuers at one observation cut. We compare plain data
 * only. This module cannot authenticate descriptors, advance a cursor, persist
 * restrictions, or authorize a subsequent effect.
 *
 * The caller may supply only request. Only selection is for the selector.
 * control is protected, ephemeral evidence. Never turn HOLD into an automatic
 * decision request, even less so if an independent bar is present (AK G-03).
 */

// Order is the order of the frozen A02 table, independent of traversal order.
const outcomes = [
  ['ISOLATE', 'FRONTIER'], ['ISOLATE', 'EVIDENCE'], ['ISOLATE', 'DISPUTED'],
  ['HOLD', 'DECISION'], ['DENY', 'STALE'], ['DENY', 'EXCLUDED'],
  ['DENY', 'ORIGIN'], ['DENY', 'SPAN'], ['DENY', 'POLICY'],
  ['HOLD', 'TRANSITION'], ['ALLOW', 'EXACT'], ['ISOLATE', 'UNCLASSIFIED'],
]

function result(disposition, reasons, fragment) {
  const control = Object.freeze({ disposition, reason: reasons[0], reasons: Object.freeze(reasons) })
  const selection = disposition === 'ALLOW' ? Object.freeze({ fragment }) : null
  return Object.freeze({ selection, control })
}

const intentKeys = ['consumer', 'operation', 'purpose', 'channel', 'fragment',
  'principal', 'recipient', 'subject', 'relation', 'audience', 'request', 'attempt']
const frontKeys = ['cut', 'store', 'branch', 'generation', 'incarnation', 'publication',
  'verifier', 'endpoint', 'deletion', 'restriction', 'vendor']
const versionKeys = [...frontKeys, 'policy', 'audience', 'consent', 'classification',
  'registry', 'coverage', 'switches', 'labels', 'evidence', 'rules', 'proof']
const targetKeys = ['id', 'revision', 'event', 'turn', 'speaker', 'subject', 'relation']
const atomKeys = ['fragment', 'parent', 'revision', 'map', 'seal', 'start', 'end']
const cells = Array.from({ length: 24 }, (_, i) => 'UC-' + String(i + 1).padStart(2, '0'))
cells.push('J-04', 'C05')
const localPermissions = ['local', 'grant', 'purpose', 'recipient', 'audience', 'coverage', 'fade', 'consent']
const flags = ['attested', 'expanded', 'needs42', 'needs43', 'published', ...localPermissions]
const isNat = v => Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0)
const isId = v => Number.isSafeInteger(v) && v > 0
const isFragment = v => typeof v === 'string' && /^f[0-9a-f]{8}$/.test(v)
const same = (a, b, keys) => keys.every(k => a[k] === b[k])
const valid = (obj, fields, predicate) => fields.every(k => predicate(obj[k]))
const isFlag = v => typeof v === 'boolean'

// Copy own data properties once. Reject accessors, hidden keys, symbols, extra
// fields and coercion. Exotic objects (including proxies) are outside this API.
function record(value, keys, allowMissingBlocks = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const proto = Object.getPrototypeOf(value)
  if (proto !== null && proto !== Object.prototype) return null
  const own = Reflect.ownKeys(value)
  if (allowMissingBlocks ? own.some(k => !keys.includes(k)) : own.length !== keys.length) return null
  const copy = Object.create(null)
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(value, key)
    if (!desc && allowMissingBlocks) continue
    if (!desc?.enumerable || !Object.hasOwn(desc, 'value')) return null
    copy[key] = desc.value
  }
  return copy
}

function envelope(value) {
  const e = record(value, intentKeys)
  if (!e || e.consumer !== 'SYNTHETIC_SELECTOR' || e.operation !== 'COMPARE_ID' ||
      e.purpose !== 'STRUCTURE' || e.channel !== 'LOCAL' || !isFragment(e.fragment) ||
      !valid(e, intentKeys.slice(5), isId)) return null
  return e
}

function idRecord(value, keys) {
  const obj = record(value, keys)
  return obj && valid(obj, keys, isId) ? obj : null
}

function boundTo(effect, request) {
  const captured = envelope(effect)
  return captured !== null && same(captured, request, intentKeys)
}

function atom(value) {
  const obj = record(value, atomKeys)
  return obj && isFragment(obj.fragment) && valid(obj, ['parent', 'map', 'revision', 'seal'], isId) &&
    isNat(obj.start) && isNat(obj.end) ? obj : null
}

function checkFrontier(value, current, request, bars) {
  const f = record(value, [...frontKeys, 'effect', 'status', 'unique', 'independent', 'continuous', 'replay', 'l04'])
  if (!f || !boundTo(f.effect, request) || !valid(f, frontKeys, isId) || f.unique !== true || f.independent !== true ||
      f.continuous !== true || f.l04 !== 'KNOWN' ||
      !['CURRENT', 'SUPERSEDED', 'PENDING'].includes(f.status) ||
      !(f.replay === 'COMPLETE' || (f.status === 'PENDING' && f.replay === 'PENDING')) ||
      (current && !same(f, current, frontKeys))) {
    // Includes unknown L04. No reclassification as a temporary wait.
    bars.add('FRONTIER')
    return
  }
  if (f.status === 'SUPERSEDED') bars.add('STALE')
  if (f.status === 'PENDING') bars.add('TRANSITION')
}

function checkUse(value, cut, request, bars) {
  const use = record(value, ['cut', 'effect', 'from', 'until', 'now', 'cancelled', 'status'])
  if (!use || !boundTo(use.effect, request) || use.cut !== cut || !valid(use, ['from', 'until', 'now'], isNat) ||
      use.from >= use.until || !isFlag(use.cancelled) || typeof use.status !== 'string') {
    bars.add('EVIDENCE')
    return
  }
  if (use.cancelled || use.now < use.from || use.now >= use.until) bars.add('STALE')
  if (use.status === 'PENDING') bars.add('TRANSITION')
  else if (use.status !== 'READY') bars.add('UNCLASSIFIED')
}

function checkSource(value, cut, target, id, bars) {
  const source = record(value, ['cut', 'key', 'fragment', 'registered', 'classification'])
  const key = idRecord(source?.key, targetKeys)
  if (!key || source.cut !== cut || !isFlag(source.registered) || !isFragment(source.fragment)) {
    bars.add('EVIDENCE')
    return
  }
  if (!source.registered || source.fragment !== id || !same(key, target, targetKeys)) bars.add('ORIGIN')
  if (['PENDING', 'LEGACY'].includes(source.classification)) bars.add('TRANSITION')
  else if (source.classification !== 'CURRENT') bars.add('EVIDENCE')
}

function checkSpan(value, cut, expected, bars) {
  const s = record(value, ['cut', 'atom', 'size', 'unit', 'trusted', 'aligned', 'single', 'visible'])
  const candidate = atom(s?.atom)
  if (!candidate || s.cut !== cut || s.trusted !== true || !isNat(s.size) ||
      typeof s.unit !== 'string' || !valid(s, ['aligned', 'single', 'visible'], isFlag)) {
    bars.add('EVIDENCE')
    return
  }
  // Half-open byte coordinates on the protected revision. No cropping or join.
  if (!same(candidate, expected, atomKeys) || candidate.start >= candidate.end ||
      candidate.end > s.size || s.unit !== 'UTF8' || !s.aligned || !s.single || !s.visible) {
    bars.add('SPAN')
  }
}

// Bound work on a proof, never truncate a graph into an apparently valid one.
const maxNodes = 128
function list(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > maxNodes || Reflect.ownKeys(value).length !== value.length + 1) return null
  const items = []
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i)
    if (!desc?.enumerable || !Object.hasOwn(desc, 'value')) return null
    items.push(desc.value)
  }
  return items
}

// Every edge (data or control) is relevant. A unique root and a complete
// topological traversal exclude disconnected components and cycles.
function graph(value, target) {
  const entries = list(value)
  if (!entries?.length) return null
  const byId = new Map()
  const incoming = new Map()
  for (const entry of entries) {
    const e = record(entry, ['id', 'revision', 'parents'])
    const parents = list(e?.parents)
    if (!parents || !isId(e.id) || !isId(e.revision) || byId.has(e.id) ||
        !parents.every(isId) || new Set(parents).size !== parents.length) return null
    byId.set(e.id, { revision: e.revision, parents })
    for (const p of parents) incoming.set(p, (incoming.get(p) ?? 0) + 1)
  }
  if (byId.get(target.id)?.revision !== target.revision || incoming.has(target.id)) return null
  const queue = [target.id]
  for (const id of queue) {
    const entry = byId.get(id)
    if (!entry) return null
    for (const p of entry.parents) {
      incoming.set(p, incoming.get(p) - 1)
      if (incoming.get(p) === 0) queue.push(p)
    }
  }
  return queue.length === byId.size ? byId : null
}

function validatedLineage(value, cut, target, fragment) {
  const l = record(value, ['cut', 'complete', 'reverse', 'scope', 'manifest', 'nodes'])
  if (!l || l.cut !== cut || l.scope !== fragment || l.complete !== true || l.reverse !== true) return null
  const expected = graph(l.manifest, target)
  if (!expected) return null
  const values = list(l.nodes)
  if (values?.length !== expected.size) return null
  const nodes = []
  for (const raw of values) {
    const n = record(raw, ['id', 'revision', 'origin', 'deletion', 'turnExcluded', 'kind',
      'local', 'noCloud', 'vendor', 'invalidating'])
    if (!n || !isId(n.id) || !isId(n.revision) || expected.get(n.id)?.revision !== n.revision) return null
    expected.delete(n.id)
    nodes.push(n)
  }
  return nodes
}

function checkNode(n, bars) {
  if (['UNREGISTERED', 'SELF', 'UNKNOWN_ORIGIN', 'MIXED_REAL', 'REAL'].includes(n.origin)) bars.add('ORIGIN')
  else if (n.origin !== 'REGISTERED') bars.add('EVIDENCE')
  if (['ACCEPTED', 'CLEARED'].includes(n.deletion)) bars.add('EXCLUDED')
  else if (n.deletion !== 'NONE') bars.add('EVIDENCE')
  if (['DISALLOWED', 'SERVICE', 'PERMANENT'].includes(n.kind)) bars.add('EXCLUDED')
  else if (n.kind !== 'COGNITIVE') bars.add('EVIDENCE')
  if (!valid(n, ['turnExcluded', 'local', 'noCloud', 'invalidating'], isFlag) ||
      !['CURRENT', 'REVOKED'].includes(n.vendor)) bars.add('EVIDENCE')
  if (n.turnExcluded === true) bars.add('EXCLUDED')
  if (n.local === false) bars.add('POLICY')
  if (n.invalidating === true) bars.add('TRANSITION')
  // ANY cloud bar survives. Even a fully clean graph yields no outbound right.
}

function checkPolicy(value, version, request, mixed, bars) {
  const p = record(value, ['cut', 'rule', 'scope', 'effect', 'cells', 'notice', 'switch42', 'switch43',
    'judgment', 'validity', ...flags])
  if (!p || !boundTo(p.effect, request) || p.attested !== true || p.cut !== version.cut ||
      p.rule !== version.rules || p.scope !== request.fragment) {
    bars.add('EVIDENCE')
    return
  }
  if (!valid(p, flags, isFlag)) bars.add('EVIDENCE')
  if (localPermissions.some(k => p[k] === false)) bars.add('POLICY')
  if (p.published === false) bars.add('TRANSITION')
  if (p.validity === 'INVALID') bars.add('EXCLUDED')
  else if (p.validity !== 'VALID') bars.add('EVIDENCE')

  const dependencies = record(p.cells, cells)
  let open = p.needs42 === true || p.needs43 === true || p.judgment === 'MISSING'
  if (!['IRRELEVANT', 'MISSING'].includes(p.judgment)) bars.add('EVIDENCE')
  if (!dependencies) bars.add('EVIDENCE')
  else for (const key of cells) {
    const link = dependencies[key]
    if (link === 'UNSAFE') bars.add('DISPUTED')
    else if (link === 'REQUIRED') open = true
    else if (link !== 'IRRELEVANT') bars.add('EVIDENCE')
  }

  // AK G-02: check an already observed guard state, never activate it. Both
  // invalidation and a confirmed C-19 reversion restore pre-notice coverage.
  if (!['OFF', 'ON'].includes(p.switch42) || !['OFF', 'ON'].includes(p.switch43) ||
      !['PRE', 'INFORMED', 'REVERSED', 'INVALIDATED'].includes(p.notice) ||
      (p.switch42 === 'OFF' && p.notice !== 'PRE')) {
    bars.add('EVIDENCE')
  } else if (isFlag(p.expanded) && p.expanded !== (p.switch43 === 'ON' && p.notice !== 'INFORMED')) {
    bars.add('POLICY')
  }
  // No determination of a notice window or role meaning. G-04 remains open.
  if (open && !bars.has('DISPUTED')) bars.add(mixed || bars.has('EXCLUDED') ? 'DISPUTED' : 'DECISION')
}

function assess(evidence, binding, request) {
  // A missing block is handled by its own check. Preserve independent bars
  // from the remaining trusted blocks whenever the scope is still established.
  const s = record(evidence, ['intent', 'source', 'span', 'lineage', 'policy', 'frontier', 'use'], true)
  if (!s) return result('ISOLATE', ['FRONTIER'])
  const bars = new Set()
  const intent = record(s.intent, ['envelope', 'version'])
  const current = idRecord(intent?.version, versionKeys)
  const bound = idRecord(binding.version, versionKeys)
  const now = envelope(intent?.envelope)
  const target = idRecord(binding.target, targetKeys)
  const expected = atom(binding.atom)
  checkFrontier(s.frontier, current, request, bars)
  if (!current || !bound || !now || !target || !expected ||
      target.subject !== request.subject || target.relation !== request.relation ||
      expected.fragment !== request.fragment || expected.parent !== target.id || expected.revision !== target.revision) {
    bars.add('EVIDENCE')
  } else {
    if (!same(current, bound, versionKeys) || !same(now, request, intentKeys)) bars.add('STALE')
    checkUse(s.use, current.cut, request, bars)
    checkSource(s.source, current.cut, target, request.fragment, bars)
    checkSpan(s.span, current.cut, expected, bars)
    const nodes = validatedLineage(s.lineage, current.cut, target, request.fragment)
    if (!nodes) bars.add('EVIDENCE')
    else for (const n of nodes) checkNode(n, bars)
    checkPolicy(s.policy, current, request, nodes?.some(n => n.origin === 'MIXED_REAL'), bars)
  }
  if (!bars.size) return result('ALLOW', ['EXACT'], request.fragment)
  const matches = outcomes.filter(([, reason]) => bars.has(reason))
  if (matches.length !== bars.size) return result('ISOLATE', ['UNCLASSIFIED'])
  return result(matches[0][0], matches.map(([, reason]) => reason))
}

export function compareFragment(request, registration, evidence) {
  let scoped = false
  try {
    const req = envelope(request)
    const binding = record(registration, ['registered', 'envelope', 'version', 'target', 'atom'])
    const registered = envelope(binding?.envelope)
    if (!req || !registered || binding.registered !== true || !same(req, registered, intentKeys)) {
      return result('DENY', ['SCOPE'])
    }
    scoped = true
    return assess(evidence, binding, req)
  } catch {
    // Never reflect unexpected exception strings, IDs or user-supplied metadata.
    return scoped ? result('ISOLATE', ['EVIDENCE']) : result('DENY', ['SCOPE'])
  }
}
