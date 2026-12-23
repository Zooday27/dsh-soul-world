/**
 * One disconnected lifecycle comparison. No IO, real jobs, model access,
 * clock, credentials, callbacks or publishable state. The trusted synthetic
 * controller supplies independent observations and exact command authority.
 */
import { bindingOK, count, decode, disposition, eligible, eventOK, fields, frontier, replay,
  id, same, tipOK } from './frontier.js'

const proofKeys = ['binding', 'serial', 'now', 'until', 'approved', 'choices',
  'authority', 'confirmation', 'management', 'job']

// Adapter for the published Option A projection. Positions in the lifecycle
// stream exclude ordinary writes. Lift references are durable F positions.
export function publishedMarks(rows) {
  const refs = new Map()
  const events = rows.map(({ seq, kind, target, ref }, i) => {
    const event = { id: i + 1, previous: i, kind, target, issuer: 1,
      channel: 1, purpose: 1, ref: ref ? refs.get(ref) : 0, stamp: 0 }
    refs.set(seq, event.id)
    return event
  })
  const rules = replay({ channel: 1, purpose: 1 }, events)
  if (!rules || rules.notice) throw new Error('ISOLATE')
  return rules.marks.map(e => ({ ...e, seq: rows[e.id - 1].seq }))
}
const choices = Array.from({ length: 24 }, (_, i) => 'UC-' + String(i + 1).padStart(2, '0'))
const claimKeys = ['id', 'kind', 'slot', 'key', 'keyRevision', 'writer', 'lease', 'registry', 'finding', 'prior', 'handle']
const jobKinds = ['CREATE', 'VERIFY', 'EXPORT', 'PURGE', 'REPAIR', 'SNAPSHOT']
const jobOps = ['START', 'BEGIN', 'CANCEL', 'CLEAN', 'PUBLISH']
const jobEvidence = ['claim', 'exclusive', 'accessible', 'own', 'vacant', 'cancelled', 'fresh', 'validKey']

function projection(cmd, a, view) {
  return cmd.candidate === a.inventory.id && same(cmd.original, a.inventory.rows) &&
    same(cmd.projected, view.projected)
}

function transition(cmd, p, view, used) {
  const { confirmation: conf, authority: a } = p
  const { active, inventory } = a
  const target = cmd.target
  if (!fields(cmd, ['op', 'confirmation', 'candidate', 'target', 'original', 'projected']) ||
      !projection(cmd, a, view) || !tipOK(target) || used.has(target.branch) ||
      target.parent !== active.branch || target.generation !== active.generation + 1 ||
      target.incarnation <= active.incarnation || target.publication <= active.publication ||
      target.lease <= active.lease || target.policy !== active.policy || target.owner !== active.owner ||
      target.candidate !== cmd.candidate || target.candidate === active.candidate ||
      !fields(conf, ['id', 'kind', 'relation', 'active', 'target', 'through', 'notice']) ||
      !id(conf.id) || conf.id !== cmd.confirmation || view.rules.confirmations.has(conf.id) ||
      conf.relation !== p.binding.relation || !same(conf.active, active) ||
      !same(conf.target, target) || conf.through !== view.log.length) return false

  // No replay of notice, handback or a superseded predecessor. Only a
  // confirmed whole-store comparison can prepare an actual reversal.
  const current = view.rules.notice
  if (inventory.notice === current) return conf.kind === 'ORDINARY' && conf.notice === current
  return current !== 0 && inventory.notice === 0 && conf.kind === 'WHOLE' && conf.notice === current
}

export function createLifecycle(bindingWire) {
  const binding = decode(bindingWire)
  if (!bindingOK(binding)) return null
  let serial = 0
  let clock = 0
  let state = 'NOT_READY'
  let handle = 0
  let isolated = false
  let unsequenced = false
  let known = []
  let active
  let serving
  let prepared
  let switched
  let lastConfirmation = 0
  const used = new Set()
  const inventories = new Map()
  const copyIds = new Map()
  const occupied = new Set()
  let adopted
  const requests = new Map()
  const accepted = new Set()
  let scratch
  let lastJob = 0
  let begun = 0
  let jobs = 0

  function stats() {
    return Object.freeze({ state, handle, isolated, pending: !!scratch,
      requests: requests.size, accepted: accepted.size, begun, jobs, effects: 0 })
  }

  function revoke() {
    handle = 0
    serving = undefined
    prepared = undefined
    if (scratch) scratch.phase = 'RESIDUE'
    state = isolated ? 'LOCKED' : 'NOT_READY'
  }

  function isolate() {
    isolated = true
    revoke()
    return 'ISOLATE'
  }

  // A trusted deletion request immediately fences old use. Even during
  // witness outage or L04, the separate local intake can still accept it.
  function restrict(cmd, p) {
    const e = cmd.event
    if (!fields(cmd, ['op', 'event']) || !eventOK(e, binding) || e.kind !== 'DELETE' ||
        e.ref || e.stamp) return 'DENY'
    revoke()
    // A scoped request outside this model's sequence cannot earn a receipt.
    // Stop ordinary work without misclassifying this as a lineage failure.
    if (e.id > 128 || e.previous !== e.id - 1) {
      unsequenced = true
      return 'UNCONFIRMED'
    }
    const prior = requests.get(e.id) ?? known[e.id - 1]
    if (prior && !same(prior, e)) return isolate()
    requests.set(e.id, e)
    if (accepted.has(e.id)) return 'ALREADY_ACCEPTED'
    const m = p.management
    const route = binding.option === 'A' ? 'FILE' : 'PRIMARY'
    if (!fields(m, ['path', 'accepted', 'local', 'durable']) ||
        ![route, 'ALTERNATE'].includes(m.path) || !same(m.accepted, e) ||
        m.local !== true || m.durable !== true) return 'UNCONFIRMED'
    accepted.add(e.id)
    return 'ACCEPTED_LOCAL'
  }

  function observe(a) {
    const view = frontier(binding, a, known)
    if (!view) return isolate()
    known = view.log
    for (const [n, e] of requests) {
      if (n <= known.length && !same(known[n - 1], e)) return isolate()
    }
    if (view.status !== 'CURRENT' || unsequenced) {
      revoke()
      return view.status === 'CURRENT' ? 'PENDING' : view.status
    }
    // Pin authenticated cut metadata within this synthetic comparison.
    // Key availability can change, key identity and original inventory cannot.
    const { keyState, ...cut } = a.inventory
    if (inventories.has(cut.id)) {
      if (!same(inventories.get(cut.id), cut)) return isolate()
    } else {
      if (inventories.size >= 128) return isolate()
      inventories.set(cut.id, cut)
    }
    for (const n of requests.keys()) {
      if (!accepted.has(n) || n > known.length) {
        revoke()
        return 'PENDING'
      }
    }
    if (switched) {
      const { target, receipt, inventory, through } = switched
      if (!same(a.active, target) || !same(a.inventory, inventory)) return isolate()
      if (receipt) {
        const applied = known[through]
        if (!applied || applied.kind !== 'REVERSE' || applied.stamp !== receipt) return isolate()
      }
      active = target
      adopted = target.candidate
      switched = undefined
    }
    if (active && (a.active.branch !== active.branch || a.active.parent !== active.parent ||
        a.active.generation !== active.generation || a.active.incarnation < active.incarnation ||
        a.active.publication < active.publication || a.active.lease < active.lease ||
        (a.active.owner !== active.owner && a.active.lease === active.lease) ||
        a.active.policy < active.policy || a.active.candidate !== active.candidate)) return isolate()
    active = a.active
    used.add(active.branch)
    used.add(active.parent)
    if ((serving && !same(serving, a)) || (prepared && !same(prepared.authority, a))) revoke()
    return view
  }

  function boot(cmd, a, view) {
    revoke()
    if (adopted !== a.inventory.id && (a.inventory.branch !== active.branch ||
        a.inventory.generation !== active.generation)) return 'DENY'
    if (scratch || !fields(cmd, ['op', 'candidate', 'original', 'projected']) ||
        a.active.candidate !== cmd.candidate || a.inventory.notice !== view.rules.notice ||
        !projection(cmd, a, view)) return 'DENY'
    state = 'VERIFIED_CURRENT'
    serving = a
    handle = serial
    return state
  }

  function restore(cmd, p, view) {
    if (scratch || !transition(cmd, p, view, used)) {
      revoke()
      return 'DENY'
    }
    const c = p.confirmation
    if (cmd.op === 'PREPARE') {
      revoke()
      if (c.id <= lastConfirmation) return 'DENY'
      lastConfirmation = c.id
      prepared = { authority: p.authority, confirmation: c }
      return 'PREPARED'
    }
    if (!prepared || !same(prepared.confirmation, c)) {
      revoke()
      return 'DENY'
    }
    // Swap is not release. A new independently observed active tip and
    // current projection are mandatory before any new mock handle exists.
    switched = { target: c.target, through: c.through, inventory: p.authority.inventory,
      receipt: c.kind === 'WHOLE' ? c.id : 0 }
    revoke()
    return 'SWITCHED'
  }

  // Symbolic ordering only. A job represents a single owned, unpublished
  // reservation. Losing authority leaves visible cleanup debt, never a file.
  function job(cmd, p) {
    const { claim: c, op } = cmd
    const j = p.job
    const matching = scratch && same(c, scratch.claim)
    if (!fields(cmd, ['op', 'claim']) || !fields(c, claimKeys) ||
        !fields(j, jobEvidence) || !same(j.claim, c) || !jobKinds.includes(c.kind) ||
        !claimKeys.every(k => k === 'kind' || id(c[k])) || c.registry !== binding.registry ||
        j.own !== true || j.accessible !== true || j.exclusive !== true) {
      if (matching) scratch.phase = 'RESIDUE'
      return 'DENY'
    }
    if (op === 'CLEAN') {
      if (!matching || scratch.phase !== 'RESIDUE' ||
          j.fresh !== true || j.vacant !== true) return 'DENY'
      scratch = undefined
      return 'DISCARDED'
    }
    if (op === 'CANCEL') {
      if (!matching) return 'DENY'
      scratch.phase = 'RESIDUE'
      return 'CANCELLED'
    }
    if (!handle || c.handle !== handle || occupied.has(c.slot) ||
        j.cancelled !== false || j.vacant !== true || j.fresh !== true ||
        j.validKey !== true || c.key !== serving.inventory.key || c.writer !== active.owner ||
        c.lease !== active.lease) {
      if (matching) scratch.phase = 'RESIDUE'
      return 'DENY'
    }
    if (op === 'START') {
      if (scratch || c.id <= lastJob || occupied.size >= 128) return 'DENY'
      lastJob = c.id
      scratch = { claim: c, phase: 'RESERVED' }
      return 'RESERVED'
    }
    if (!matching) return 'DENY'
    if (op === 'BEGIN' && scratch.phase === 'RESERVED') {
      begun++
      scratch.phase = 'IN_FLIGHT'
      return 'IN_FLIGHT'
    }
    if (op !== 'PUBLISH' || scratch.phase !== 'IN_FLIGHT') return 'DENY'
    if (['CREATE', 'EXPORT', 'SNAPSHOT'].includes(c.kind)) occupied.add(c.slot)
    scratch = undefined
    jobs++
    return 'RECORDED'
  }

  function step(commandWire, proofWire) {
    const cmd = decode(commandWire)
    const p = decode(proofWire)
    if (!fields(p, proofKeys) || !same(p.binding, binding) || !id(p.serial) ||
        p.serial <= serial || !count(p.now) || p.now < clock || !id(p.until)) {
      revoke()
      return 'DENY'
    }
    serial = p.serial
    clock = p.now
    if (clock >= p.until || !cmd || !same(p.approved, cmd)) {
      revoke()
      return 'DENY'
    }
    // Even a cancellation or interruption can observe a newer cutoff.
    // RESTRICT uses a separate local path: no dependency on remote health.
    if (cmd.op === 'RESTRICT') return restrict(cmd, p)
    const view = isolated ? 'LOCKED' : observe(p.authority)
    if (cmd.op === 'INTERRUPT' && fields(cmd, ['op'])) {
      revoke()
      return 'STOPPED'
    }
    if (cmd.op === 'ACCOUNT' && fields(cmd, ['op', 'receipt']) && accepted.has(cmd.receipt)) {
      const e = requests.get(cmd.receipt)
      const witnessed = view.status === 'CURRENT' && same(view.log[e.id - 1], e)
      return disposition(binding, p.management, e, witnessed, copyIds, !!scratch)
    }
    if (cmd.op === 'CLEAN' || cmd.op === 'CANCEL') return job(cmd, p)
    if (typeof view === 'string') return view
    if (!fields(p.choices, choices) || Object.values(p.choices).some(v =>
      v !== 'REQUIRED' && v !== 'IRRELEVANT')) return isolate()
    if (Object.values(p.choices).includes('REQUIRED')) {
      revoke()
      return 'HOLD'
    }
    if (cmd.op === 'BOOT') return boot(cmd, p.authority, view)
    if (cmd.op === 'PREPARE' || cmd.op === 'SWITCH') return restore(cmd, p, view)
    // No independent redaction or scoped export proof exists here.
    if (jobOps.includes(cmd.op)) {
      if (view.rules.marks.some(e => ['ACCESS', 'INVALID', 'FADE', 'NO_CLOUD', 'VENDOR'].includes(e.kind))) return 'DENY'
      return job(cmd, p)
    }
    if (cmd.op === 'PROBE' && handle) return eligible(cmd, p.authority, view, handle)
    return 'NOT_READY'
  }

  return Object.freeze({ step, stats })
}
