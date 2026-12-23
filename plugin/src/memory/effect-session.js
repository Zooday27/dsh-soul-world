/**
 * One authoritative synthetic task in one isolated realm. No durable state.
 * Each step takes canonical command bytes and an independently supplied
 * observation. The proof input belongs to a trusted controller, not the caller.
 * A returned status is never a credential, delivery receipt or access grant.
 */
import { acceptance, charge, complete, count, decode, equal, fields, id, scopeStatus, sourceStatus } from './effect-policy.js'

// Actual request bytes, unlike the synthetic comparison wire, may contain
// Unicode. Bind the ordered request and every source before the queue wait.
// consume runs under the publication lock, once per dispatch reservation.
export const RELEASE_BYTES = 65536
export function bindRelease(world, epoch, sources, request, deadline) {
  const bytes = JSON.stringify(request)
  const sourceCut = JSON.stringify(sources)
  if (sourceStatus(sources) !== 'OK' || Buffer.byteLength(bytes) > RELEASE_BYTES) return null
  let spent = false
  return function consume(current, actualSources, actual, now, approved) {
    if (spent || approved !== true || !count(now) || !id(deadline) || now >= deadline ||
        current.world !== world || current.epoch !== epoch || current.revoked ||
        sourceStatus(actualSources) !== 'OK' || sourceCut !== JSON.stringify(actualSources) ||
        bytes !== JSON.stringify(actual)) return false
    spent = true
    return true
  }
}

const resources = ['bytes', 'output', 'cost']
const approvalKeys = ['epoch', 'serial', 'approved', 'processing', 'localCheck',
  'beforeDispatch', 'write', 'outcome', 'review', 'inspection', 'delivery']
const proofKeys = ['epoch', 'serial', 'now', 'scope', 'approval']
const rootKeys = ['store', 'branch', 'generation', 'incarnation', 'target', 'principal', 'subject', 'relation']

function nextAttempt(a, last) {
  if (!last) return a.id === 1 && a.kind === 'FIRST' && a.inner === 1 && a.outer === 1
  if (a.id !== last.id + 1) return false
  if (a.kind === 'REGEN') return a.outer === last.outer + 1 && a.inner === 1
  return (a.kind === 'RETRY' || a.kind === 'HELPER') && a.outer === last.outer && a.inner === last.inner + 1
}

// AM-02. Only the management half can read this bounded outcome index.
// It has no reference to the task, grants, candidate, ticket or payload.
function managementIndex(owner) {
  let serial = 0
  let clock = 0
  const ledger = new Map()
  const fieldsOfProof = ['manager', 'registry', 'task', 'serial', 'now', 'until',
    'independent', 'current', 'authorized', 'request']

  function remember(key, outcome) {
    ledger.set(JSON.stringify(key), outcome)
  }

  function query(requestWire, proofWire, taskClock) {
    const request = decode(requestWire)
    const proof = decode(proofWire)
    if (!fields(request, ['key', 'outcome']) || !fields(proof, fieldsOfProof) ||
        proof.manager !== owner.manager || proof.registry !== owner.registry ||
        proof.task !== owner.task || !id(proof.serial) || proof.serial <= serial ||
        !count(proof.now) || proof.now < Math.max(clock, taskClock) ||
        !id(proof.until) || proof.current !== true ||
        proof.authorized !== true || proof.independent !== true ||
        !equal(proof.request, request)) return 'DENY'
    serial = proof.serial
    clock = proof.now
    // An expired observation still establishes a lower bound on time.
    if (clock >= proof.until) return 'DENY'
    const { key, outcome } = request
    const recorded = ledger.get(JSON.stringify(key))
    if (!recorded) return 'DENY'
    if (outcome === 'STATUS') return recorded
    const allowed = key.sink === 'RELEASE' ? ['CONFIRMED', 'FAILED'] : ['COMMITTED', 'ROLLED_BACK']
    if (!allowed.includes(outcome)) return 'DENY'
    if (recorded !== 'UNRESOLVED') return outcome === recorded ? recorded : 'DENY'
    remember(key, outcome)
    return outcome
  }
  return { remember, query }
}

export function createManagedEffectSession(limitsWire, custodyWire) {
  const owner = decode(custodyWire)
  if (!fields(owner, ['manager', 'registry', 'task']) ||
      !Object.values(owner).every(id) || owner.task !== decode(limitsWire)?.task) return null
  return openTask(limitsWire, managementIndex(owner))
}

export function createEffectSession(limitsWire) {
  return openTask(limitsWire, null)
}

function openTask(limitsWire, management) {
  const limits = decode(limitsWire)
  const keys = ['task', 'deadline', 'releases', ...resources]
  if (!fields(limits, keys) || !keys.every(k => id(limits[k]))) return null

  let state = 'NOT_READY'
  let serial = 0
  let clock = 0
  let epoch = 0
  let scope
  let last
  let queued
  let flight
  let call
  let ticket
  let quarantined = false
  let lastTicket = 0
  let revision = 0
  const charged = { releases: 0, bytes: 0, output: 0, cost: 0 }
  const receipts = new Map()
  const applied = new Set()
  const totals = { writes: 0, displays: 0, staged: 0, deferred: 0 }

  function reference(release, effect, number = 0) {
    const { store, branch, generation, incarnation } = scope
    return {
      store, branch, generation, incarnation, epoch, sink: effect?.sink ?? 'RELEASE',
      release, ticket: number, operation: effect?.operation ?? 0, target: effect?.target ?? 0,
    }
  }

  function stats() {
    return Object.freeze({
      state, reserved: queued ? 1 : 0, released: charged.releases,
      bytes: charged.bytes, output: charged.output, cost: charged.cost,
      uncertain: quarantined || !!(flight?.unknown || ticket?.unknown), revision, ...totals,
    })
  }

  // Reconciliation requires the same authority. After losing it, keep only
  // the accounting and a sticky uncertainty flag. No implicit restart.
  function invalidate() {
    // Pending claims enter the management index only on irrevocable quarantine.
    if (flight) management?.remember(reference(flight.id), 'UNRESOLVED')
    if (ticket?.unknown) management?.remember(ticket.ref, 'UNRESOLVED')
    if (flight || ticket?.unknown) quarantined = true
    queued = undefined
    call = undefined
    flight = undefined
    ticket = undefined
    receipts.clear()
    if (quarantined) {
      scope = undefined
      state = 'LOCKED'
    }
    return quarantined
  }

  function lock() {
    invalidate()
    scope = undefined
    state = 'LOCKED'
    return 'ISOLATE'
  }

  function observe(p) {
    if (!fields(p, proofKeys) || !id(p.serial) || p.serial <= serial || !count(p.now) ||
        p.now < clock || !id(p.epoch) || p.epoch < epoch) return lock()
    if (epoch === p.epoch && !equal(scope, p.scope)) return lock()
    serial = p.serial
    clock = p.now
    const verdict = scopeStatus(p.scope, limits.task, clock)
    if (verdict === 'ISOLATE') return lock()
    if (epoch !== p.epoch) {
      // The prior is the authority's starting point for this epoch. A fresh
      // epoch must account for all locally committed changes before reuse.
      if (scope && rootKeys.some(key => p.scope[key] !== scope[key])) return lock()
      if (revision && p.scope.prior !== revision) return lock()
      if (invalidate()) return 'ISOLATE'
      epoch = p.epoch
      scope = p.scope
    }
    if (clock >= limits.deadline || verdict !== 'OK') {
      if (invalidate()) return 'ISOLATE'
      state = 'NOT_READY'
      return clock >= limits.deadline ? 'STALE' : verdict
    }
    if (!revision) revision = scope.prior
    state = 'READY'
    return 'OK'
  }

  function fits(cost) {
    return charged.releases < limits.releases &&
      resources.every(key => cost[key] <= limits[key] - charged[key])
  }

  function reserve(a) {
    if (queued || flight || ticket) return 'BLOCKED'
    const cost = charge(a, scope)
    if (!cost || !nextAttempt(a, last)) return 'DENY'
    if (!fits(cost)) return 'BUDGET'
    last = { id: a.id, outer: a.outer, inner: a.inner }
    queued = { attempt: a, epoch }
    return 'RESERVED'
  }

  function release(a, approval) {
    if (!queued || queued.epoch !== epoch || !equal(queued.attempt, a)) return 'DENY'
    const cost = charge(a, scope)
    if (!cost || !fits(cost) || approval.beforeDispatch !== 'ALLOW') return 'DENY'
    const check = approval.inspection
    if (!fields(check, ['serial', 'epoch', 'detector', 'id', 'bytes', 'verdict']) ||
        check.serial !== serial || check.epoch !== epoch || check.detector !== scope.detector ||
        check.id !== a.id || check.bytes !== a.bytes || check.verdict !== 'CLEAR') return 'DENY'
    // Synchronous mock handoff. The exact queued wire is the only payload.
    // No callbacks or scheduling between final comparison, spend and sink.
    const request = queued.attempt
    charged.releases++
    for (const key of resources) charged[key] += cost[key]
    flight = { id: request.id, bytes: request.bytes, epoch, unknown: false }
    queued = undefined
    call = undefined
    receipts.clear()
    return 'RELEASED'
  }

  function finish(action, observed) {
    if (!flight || flight.id !== action.id || flight.epoch !== epoch ||
        flight.unknown !== (action.op === 'RESOLVE_RELEASE')) return 'DENY'
    if (!fields(action, ['op', 'id', 'status', 'candidate'])) {
      flight.unknown = true
      return 'ISOLATE'
    }
    if (action.status === 'UNKNOWN' && action.candidate === null) {
      flight.unknown = true
      return 'UNKNOWN'
    }
    // An independently observed mock destination must agree with the exact
    // handoff. A missing or transformed observation is never a safe retry.
    if (!fields(observed, ['id', 'bytes', 'route', 'provider', 'model', 'recipient']) ||
        observed.id !== flight.id || observed.bytes !== flight.bytes ||
        observed.route !== scope.route || observed.provider !== scope.provider ||
        observed.model !== scope.model || observed.recipient !== scope.recipient) {
      flight.unknown = true
      return 'ISOLATE'
    }
    if (action.status === 'FAILED' && action.candidate === null) {
      management?.remember(reference(flight.id), 'FAILED')
      flight = undefined
      return 'FAILED'
    }
    if (action.status !== 'STOP' || !complete(action.candidate, scope)) {
      flight.unknown = true
      return 'ISOLATE'
    }
    management?.remember(reference(flight.id), 'CONFIRMED')
    call = { id: flight.id, candidate: action.candidate }
    flight = undefined
    return 'COMPLETED'
  }

  function write(action, proof) {
    if (!fields(action, ['op', 'ticket', 'effect']) || !call || flight || queued) return 'BLOCKED'
    const e = action.effect
    const previous = receipts.get(action.ticket)
    const prior = previous?.prior ?? revision
    const verdict = acceptance(proof, action, call, prior)
    // An adverse or indeterminate check is terminal for this candidate.
    // A later grant or outage cannot reclassify it. Keep uncertain spends.
    if (verdict === 'REJECTED' || verdict === 'ISOLATE') {
      invalidate()
      return verdict === 'REJECTED' ? 'DENY' : 'ISOLATE'
    }
    if (verdict !== 'OK' && verdict !== 'DEGRADED') return verdict
    const fingerprint = JSON.stringify([epoch, action.ticket, e, proof.approval.review])
    if (previous) {
      return action.op === 'COMMIT' && previous.binding === fingerprint ? 'ALREADY_COMMITTED' : 'DENY'
    }
    if (action.op === 'ISSUE') {
      if (ticket || action.ticket <= lastTicket || applied.has(e.operation) ||
          applied.has(e.sink + '/' + e.release)) return 'DENY'
      lastTicket = action.ticket
      ticket = { binding: fingerprint, unknown: false, ref: reference(e.release, e, action.ticket) }
      return 'ISSUED'
    }
    if (!ticket || ticket.binding !== fingerprint ||
        ticket.unknown !== (action.op === 'RESOLVE_WRITE')) return 'DENY'
    const outcome = proof.approval.outcome
    if (outcome === 'ROLLED_BACK') {
      ticket = undefined
      return 'ROLLED_BACK'
    }
    if (outcome !== 'COMMITTED') {
      ticket.unknown = true
      return 'UNKNOWN'
    }
    if (e.sink === 'WRITE' && !id(revision + 1)) return 'DENY'
    // One synchronous visibility boundary for a single mock sink. No durable
    // write, automatic publication, display text or externally reusable receipt.
    receipts.set(action.ticket, { prior, binding: fingerprint })
    applied.add(e.operation)
    applied.add(e.sink + '/' + e.release)
    management?.remember(ticket.ref, 'COMMITTED')
    ticket = undefined
    if (verdict === 'DEGRADED') totals.deferred++
    if (e.sink === 'WRITE') {
      totals.writes++
      revision++
    } else if (e.sink === 'STAGE') totals.staged++
    else totals.displays++
    if (action.op === 'RESOLVE_WRITE') return 'RECONCILED'
    return e.sink === 'STAGE' ? 'STAGED' : 'COMMITTED'
  }

  function step(commandWire, proofWire) {
    if (state === 'LOCKED') return 'LOCKED'
    const proof = decode(proofWire)
    const gate = observe(proof)
    if (gate !== 'OK') return gate
    const action = decode(commandWire)
    const a = proof.approval
    if (!action || !fields(a, approvalKeys) || a.serial !== serial || a.epoch !== epoch ||
        a.processing !== true || a.localCheck !== true || !equal(action, a.approved)) {
      if (flight && action?.op === 'FINISH' && action.id === flight.id) flight.unknown = true
      return 'DENY'
    }
    switch (action.op) {
      case 'RESERVE':
      case 'RELEASE':
        if (!fields(action, ['op', 'attempt'])) return 'DENY'
        return action.op === 'RESERVE' ? reserve(action.attempt) : release(action.attempt, a)
      case 'CANCEL':
        if (!fields(action, ['op', 'id']) || !queued || queued.attempt.id !== action.id) return 'DENY'
        queued = undefined
        return 'CANCELLED'
      case 'FINISH':
      case 'RESOLVE_RELEASE':
        return finish(action, a.delivery)
      case 'ISSUE':
      case 'COMMIT':
      case 'RESOLVE_WRITE':
        return write(action, proof)
      default:
        return 'DENY'
    }
  }

  const task = Object.freeze({ step, stats })
  if (!management) return task
  const manage = (request, proof) => management.query(request, proof, clock)
  return Object.freeze({ task, manage })
}
