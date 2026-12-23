/**
 * Standalone. Compare independently supplied synthetic authority records.
 * No issuer, semantic checker, transport, credential handling or data access.
 * A successful check has meaning only inside the current mock effect step.
 */

export const id = value => Number.isSafeInteger(value) && value > 0
export const count = value => Number.isSafeInteger(value) && value >= 0
export const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const flags = (value, keys) => keys.every(k => typeof value[k] === 'boolean')
const identifiers = (value, keys) => keys.every(k => id(value[k]))
const matches = (left, right, keys) => keys.every(k => left[k] === right[k])

// Only primitive strings cross the boundary. No getters, caller objects or
// callbacks. Exact ASCII JSON round-trip rejects duplicate keys, whitespace,
// escaped aliases and ambiguous number encodings. Object order is significant.
export function decode(wire) {
  if (typeof wire !== 'string' || wire.length > 65536 || /[^\x20-\x7e]/.test(wire)) return null
  try {
    const value = JSON.parse(wire)
    return JSON.stringify(value) === wire ? value : null
  } catch {
    return null
  }
}

export function fields(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
}

const refs = [
  'task', 'principal', 'subject', 'speaker', 'relation', 'recipient', 'audience', 'channel',
  'provider', 'model', 'profile', 'route', 'credential', 'policy', 'consent', 'serializer',
  'detector', 'store', 'branch', 'generation', 'incarnation', 'publication', 'deletion',
  'restriction', 'witness', 'grant', 'owner', 'lease', 'generator', 'checker', 'rules',
  'writer', 'target', 'prior', 'normalization', 'classification', 'event',
]
const switches = ['replay', 'independent', 'sourceComplete', 'granted', 'contact', 'privateUse', 'cancelled', 'degradedAllowed']
const scopeKeys = [...refs, ...switches, 'from', 'until', 'purpose', 'frontier', 'l04', 'vendor',
  'vendorUntil', 'first', 'direct', 'choices', 'judgment', 'j04', 'c05', 'sources']
const choices = Array.from({ length: 24 }, (_, i) => 'UC-' + String(i + 1).padStart(2, '0'))
const sourceKeys = ['id', 'role', 'parents', 'revision', 'start', 'end', 'token', 'origin',
  'admitted', 'turnExcluded', 'erased', 'noCloud']

function obligation(scope, trigger, receipt) {
  // Explicit inapplicability from the supplier authority, never a missing field.
  if (receipt === 'NONE_REQUIRED') return true
  return fields(receipt, ['provider', 'policy', 'recipient', 'channel', 'obligation',
    'textVersion', 'method', 'trigger', 'event', 'status']) &&
    matches(receipt, scope, ['provider', 'policy', 'recipient', 'channel']) &&
    receipt.trigger === trigger && receipt.method === 'FIXED' && receipt.status === 'CONFIRMED' &&
    receipt.event === (trigger === 'FIRST' ? 1 : scope.event) &&
    id(receipt.obligation) && id(receipt.textVersion)
}

export function sourceStatus(sources) {
  if (!Array.isArray(sources) || !sources.length || sources.length > 128) return 'ISOLATE'
  const edges = new Map()
  const roots = []
  let denied = false
  let isolate = false
  for (const s of sources) {
    if (!fields(s, sourceKeys) || !identifiers(s, ['id', 'revision', 'token', 'end']) ||
        !count(s.start) || s.start >= s.end || edges.has(s.id) ||
        !flags(s, ['admitted', 'turnExcluded', 'erased', 'noCloud']) ||
        !Array.isArray(s.parents) || s.parents.length > 128 || !s.parents.every(id) ||
        new Set(s.parents).size !== s.parents.length) {
      isolate = true
      continue
    }
    // A role refusal must not hide a later isolation fault (including a bad edge).
    if (s.origin !== 'REGISTERED') isolate = true
    if (!['SYSTEM', 'USER', 'TOOL', 'CONTROL'].includes(s.role)) denied = true
    if (!s.admitted || s.turnExcluded || s.erased || s.noCloud) denied = true
    edges.set(s.id, s.parents)
    if (s.role !== 'CONTROL') roots.push(s.id)
  }
  // Closure includes ordering, selection and other control-only parents.
  // The depth is bounded by the number of distinct registered nodes.
  const visiting = new Set()
  const done = new Set()
  function visit(key) {
    if (done.has(key)) return true
    if (visiting.has(key) || !edges.has(key)) return false
    visiting.add(key)
    if (!edges.get(key).every(visit)) return false
    visiting.delete(key)
    done.add(key)
    return true
  }
  if (isolate || !roots.every(visit) || done.size !== edges.size) return 'ISOLATE'
  return denied ? 'DENY' : 'OK'
}

export function scopeStatus(s, task, now) {
  if (!fields(s, scopeKeys) || !identifiers(s, refs) || !flags(s, switches) ||
      s.task !== task || !count(s.from) || !id(s.until) || s.from >= s.until ||
      !id(s.vendorUntil) || !s.independent || s.l04 !== 'KNOWN') return 'ISOLATE'
  if (s.frontier === 'PENDING') return 'NOT_READY'
  if (s.frontier !== 'CURRENT' || !s.replay || !s.sourceComplete) return 'ISOLATE'
  const origin = sourceStatus(s.sources)
  if (origin === 'ISOLATE' || !fields(s.choices, choices)) return 'ISOLATE'
  const cells = [...Object.values(s.choices), s.j04, s.c05, s.judgment]
  if (cells.some(v => v !== 'IRRELEVANT' && v !== 'REQUIRED')) return 'ISOLATE'
  const excluded = origin === 'DENY' || s.privateUse || !s.contact || !s.granted ||
    s.cancelled || s.purpose !== 'MOCK_CONTEXT' || s.vendor !== 'CONFIRMED' ||
    now < s.from || now >= s.until || now >= s.vendorUntil ||
    !obligation(s, 'FIRST', s.first) || !obligation(s, 'DIRECT', s.direct)
  if (cells.includes('REQUIRED')) return excluded ? 'ISOLATE' : 'HOLD'
  return excluded ? 'DENY' : 'OK'
}

const packetBinding = ['task', 'recipient', 'audience', 'purpose', 'provider', 'model',
  'profile', 'route', 'credential', 'serializer']
const itemBinding = ['id', 'role', 'token', 'revision', 'start', 'end']

// Fixed mock shape. The byte count follows from ASCII. No real pricing model.
// Each release is charged its complete reserved output, even on lost replies.
export function charge(attempt, scope) {
  if (!fields(attempt, ['id', 'outer', 'inner', 'kind', 'bytes']) ||
      !identifiers(attempt, ['id', 'outer', 'inner'])) return null
  const p = decode(attempt.bytes)
  if (!fields(p, [...packetBinding, 'transport', 'items', 'options']) ||
      !matches(p, scope, packetBinding) || p.transport !== 'ONE_SHOT' ||
      !fields(p.options, ['maxOutput', 'tool']) || !id(p.options.maxOutput) ||
      !id(p.options.tool) || !Array.isArray(p.items)) return null
  const ordered = scope.sources.filter(s => s.role !== 'CONTROL')
  if (ordered.length !== p.items.length || ordered[0]?.role !== 'SYSTEM' ||
      ordered.filter(s => s.role === 'SYSTEM').length !== 1 ||
      !ordered.some(s => s.role === 'USER') ||
      !ordered.some(s => s.role === 'TOOL' && s.id === p.options.tool)) return null
  if (!p.items.every((v, i) => fields(v, itemBinding) && matches(v, ordered[i], itemBinding))) return null
  const bytes = attempt.bytes.length
  const output = p.options.maxOutput
  const cost = bytes + output
  return id(cost) ? { bytes, output, cost } : null
}

const resultKeys = ['revision', 'original', 'projection', 'decoded', 'normalization', 'speaker', 'classification']
export function complete(value, scope) {
  return fields(value, resultKeys) && identifiers(value, resultKeys) &&
    matches(value, scope, ['normalization', 'speaker', 'classification'])
}

// Independent local mock attestations for exactly one sink. No B1 invocation
// or historical classification. No text can be supplied as a verdict.
export function acceptance(proof, command, call, prior) {
  const { scope, approval, epoch } = proof
  const { effect: e, ticket } = command
  const v = approval.review
  if (approval.write !== true || !id(ticket) ||
      !fields(e, ['operation', 'release', 'sink', 'target', 'prior', 'writer', 'recipient',
        'value', 'transform', 'kind', 'batch', 'preview']) ||
      !identifiers(e, ['operation', 'release', 'transform']) ||
      !matches(e, scope, ['writer', 'target', 'recipient']) ||
      e.prior !== prior || e.kind !== 'STRUCTURAL' || e.release !== call.id ||
      e.value !== call.candidate.decoded || !['DISPLAY', 'WRITE', 'STAGE'].includes(e.sink)) return 'DENY'
  if (e.sink === 'STAGE' ? !id(e.batch) || !id(e.preview) : e.batch !== 0 || e.preview !== 0) return 'DENY'
  if (!fields(v, ['checker', 'rules', 'epoch', 'ticket', 'effect', 'candidate', 'local',
    'rule', 'semantic', 'composition', 'unavailable', 'deferred']) ||
      v.checker !== scope.checker || v.checker === scope.generator || v.rules !== scope.rules ||
      v.local !== true || v.epoch !== epoch || v.ticket !== ticket ||
      !equal(v.candidate, call.candidate) || !equal(v.effect, e)) return 'ISOLATE'
  return reviewComposition(v, scope.degradedAllowed)
}

export function reviewComposition(v, degradedAllowed) {
  if (v.rule === 'REJECT' || v.semantic === 'REJECT') return 'REJECTED'
  if (v.rule !== 'PASS') return 'ISOLATE'
  if (v.semantic === 'PASS') {
    return v.composition === 'BOTH' && v.unavailable === false && v.deferred === false ? 'OK' : 'ISOLATE'
  }
  if (v.semantic !== 'UNAVAILABLE') return 'ISOLATE'
  if (v.unavailable !== true || v.composition !== 'RULES_ONLY' || v.deferred !== true) return 'HOLD'
  return degradedAllowed ? 'DEGRADED' : 'HOLD'
}
