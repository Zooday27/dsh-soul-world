/**
 * G1-F. Closed synthetic comparison for one scope and one incarnation.
 * No integration, external effects, actual notices or activation. Policy
 * switches and attested observations are explicit hypothetical inputs.
 */
import { annotation, audience, bit, choices, evaluate, handback, id, list, nat, parse, register,
  refusal, same, shape } from './privacy-filter.js'

function scopeOK(s) {
  return shape(s, 'origin branch generation incarnation relation session owner controller reader checker policy build notice expand') &&
    s.origin === 'SYNTHETIC' && Object.values(s).slice(1, 12).every(id) &&
    new Set([s.owner, s.controller, s.reader, s.checker]).size === 4 && bit(s.notice) && bit(s.expand)
}
function setAudience(g, c) {
  if (!shape(c, 'op version audience relation channel compatible') || !id(c.version) || !id(c.relation) ||
      !['OWNER', 'STRANGER', 'GROUP', 'MIXED', 'UNKNOWN'].includes(c.audience) ||
      !['DSH', 'EXTERNAL'].includes(c.channel) || !bit(c.compatible) ||
      (g.context && c.version <= g.context.version)) return 'ISOLATE'
  g.floor = g.observed
  g.reauth = false
  g.context = c
  return 'CHANGED'
}

// Only a transient transcript enters this comparator. Inbound registration,
// identity, completeness, operation IDs, ticks and novelty are witnessed
// elsewhere. The supplied duration is never inferred or saved as policy.
const symbol = s => typeof s === 'string' && /^[aAbB0-9é\u0301ｅeＥ ]{1,24}$/u.test(s)
function compareReceipt(g, c, now) {
  if (!g.scope.notice) return 'HOLD'
  const allowed = audience(g)
  if (allowed !== 'CLEAR') return allowed
  if (!shape(c, 'op operation relation opened expires unique verified prewrite cancel receipts') ||
      !id(c.operation) || !id(c.opened) || !id(c.expires) || c.expires <= c.opened || c.opened > now ||
      !(c.cancel === null || (id(c.cancel) && c.cancel >= c.opened && c.cancel <= now)) ||
      !list(c.receipts) || !symbol(c.prewrite) || !c.prewrite.trim() || c.verified !== true || c.unique !== true) return 'ISOLATE'
  if (c.relation !== g.scope.relation) return 'DENY'
  if (g.operations.has(c.operation)) return 'DUPLICATE'
  const prior = new Set()
  const ordered = c.receipts.slice()
  for (const item of ordered) {
    if (!shape(item, 'id index time relation source freshness value') || !id(item.id) || !id(item.index) ||
        !id(item.time) || item.time > now || !id(item.relation) || prior.has(item.id) || !symbol(item.value) ||
        !['OWNER', 'ROLE', 'MANAGEMENT', 'OTHER'].includes(item.source) ||
        !['NEW', 'DUPLICATE'].includes(item.freshness)) return 'ISOLATE'
    prior.add(item.id)
  }
  ordered.sort((a, b) => a.index - b.index)
  if (ordered.some((item, i) => item.index !== i + 1 || (i && ordered[i - 1].time > item.time))) return 'ISOLATE'
  for (const item of ordered) {
    if (item.time <= c.opened || item.time >= c.expires || (c.cancel !== null && c.cancel <= item.time)) continue
    if (item.relation !== c.relation || item.source !== 'OWNER' || item.freshness !== 'NEW') continue
    if (item.value !== c.prewrite) continue
    if (g.consumed.has(item.id)) return 'DUPLICATE'
    if (c.opened < g.floor) return 'STALE'
    if (g.consumed.size >= 128) return 'ISOLATE'
    g.operations.add(c.operation)
    g.floor = item.time
    g.consumed.add(item.id)
    g.pending = {
      event: item.id, operation: c.operation, attempt: 1, expires: c.expires,
      uncertain: false, version: g.context.version, epoch: g.epoch + 1,
    }
    return 'PENDING'
  }
  return c.opened < g.floor ? 'STALE' : 'NO_MATCH'
}

function uncertain(p) {
  p.uncertain = true
  return 'ISOLATE'
}

// Result and status are distinct authorities. An unconfirmed commit can
// neither authorize retransmission nor be downgraded into ordinary input.
function resolve(g, c, now) {
  const pending = g.pending
  if (!pending) return 'DENY'
  if (!shape(c, 'op operation event attempt status witness atomic returned') ||
      c.event !== pending.event || c.operation !== pending.operation || c.attempt !== pending.attempt ||
      pending.uncertain !== (c.op === 'STATUS') || c.witness !== true || c.atomic !== true ||
      !list(c.returned, 256) || !c.returned.every(id)) return uncertain(pending)
  if (c.status === 'NOT_COMMITTED') {
    if (c.returned.length) return uncertain(pending)
    if (now >= pending.expires) {
      g.pending = null
      return 'RESEND_REQUIRED'
    }
    if (g.context.version !== pending.version || !g.ready || audience(g) !== 'CLEAR' ||
        pending.epoch !== g.epoch) return uncertain(pending)
    pending.attempt++
    pending.epoch++
    pending.uncertain = false
    return 'RETRY_SAME'
  }
  if (c.status !== 'COMMITTED' || !g.ready || audience(g) !== 'CLEAR' ||
      g.context.version !== pending.version) return uncertain(pending)
  const eligible = handback(g)
  if (!eligible || !same(eligible, c.returned)) return uncertain(pending)
  // Single synthetic visibility cut. No API can observe a half-published
  // event or trigger a second delivery. No prewrite or body is persisted.
  g.valid.set(pending.event, {
    operation: pending.operation, version: pending.version, returned: new Set(eligible),
  })
  g.current = pending.event
  g.pending = null
  return 'PUBLISHED'
}

function recheck(g, cmd) {
  if (!shape(cmd, 'op event finding') || !g.valid.has(cmd.event)) return 'ISOLATE'
  if (cmd.finding === 'LATER_REVOKED') {
    g.reauth = true
    return 'CHANGED'
  }
  if (cmd.finding === 'VALID') return 'CHANGED'
  if (cmd.finding !== 'INVALID_FROM_START') return 'ISOLATE'
  g.floor = g.observed
  g.valid.delete(cmd.event)
  g.current = [...g.valid.keys()].at(-1) ?? 0
  return 'CHANGED'
}

// Compare only the approved whole-store reversal exception, never import
// a snapshot. A new incarnation has to prove the frontier independently.
function reverse(g, cmd) {
  if (!shape(cmd, 'op relation branch generation event target confirmation whole') ||
      cmd.relation !== g.scope.relation || cmd.branch !== g.scope.branch ||
      cmd.generation !== g.scope.generation || !id(cmd.event) || cmd.event !== g.current ||
      !id(cmd.target) || !id(cmd.confirmation) || cmd.whole !== true ||
      g.confirmations.has(cmd.confirmation) || g.pending) return 'DENY'
  g.confirmations.add(cmd.confirmation)
  g.floor = g.observed
  g.valid.clear()
  g.current = 0
  g.ready = false
  return 'REVERSED'
}

function service(g, cmd) {
  const a = audience(g)
  if (a !== 'CLEAR') return a
  if (!shape(cmd, 'op trigger recipient policy revision fixed') ||
      !['FIRST_SERVICE', 'DIRECT_QUESTION'].includes(cmd.trigger) ||
      cmd.recipient !== g.scope.owner || cmd.policy !== g.scope.policy ||
      !id(cmd.revision) || cmd.fixed !== true) return 'DENY'
  return 'SERVICE_CHECK_ONLY'
}

function permitted(s, actor, op, cmd) {
  if (op === 'MARK' || op === 'LIFT') return actor === s.owner || actor === s.checker
  if (['DELETE', 'REVERSE', 'STATE'].includes(op)) return actor === s.owner
  if (op === 'PLAN' || op === 'USE') {
    const reader = op === 'PLAN' ? cmd.reader : cmd.query?.reader
    return actor === (reader === 0 ? s.owner : s.reader)
  }
  return actor === s.controller && ['REPLAY', 'CONTEXT', 'RECHECK', 'RESTART', 'REGISTER',
    'COMPARE', 'RESULT', 'STATUS', 'SERVICE'].includes(op)
}

export function createPrivacy(scopeWire) {
  const scope = parse(scopeWire)
  if (!scopeOK(scope)) return null
  const g = {
    scope, epoch: 0, ready: false, locked: false, permitted: false, context: null,
    floor: 0, observed: 0, reauth: false, current: 0, pending: null, valid: new Map(), operations: new Set(),
    consumed: new Set(), confirmations: new Set(), nodes: new Map(), excluded: new Set(),
    labels: new Map(), retired: new Set(), deleted: new Set(),
  }
  let draft = null
  let serial = 0
  let clock = 0
  function outcome(code, detail = {}) {
    // Operational HOLD defaults to a non-decision wait. Only a protected
    // PLAN evaluation can positively establish decision eligibility.
    if (code === 'HOLD' && !detail.reasons) return { epoch: g.epoch, ...refusal(code) }
    return { epoch: g.epoch, code, ...detail }
  }
  function changed(code) {
    draft = null
    g.epoch++
    return outcome(code)
  }
  function isolate() {
    g.locked = true
    g.ready = false
    return changed('ISOLATE')
  }
  function record(code) {
    if (code === 'ISOLATE') return isolate()
    return code === 'CHANGED' || code === 'PENDING' || code === 'REVERSED' ? changed(code) : outcome(code)
  }
  function reader(cmd, proof) {
    if (cmd.op === 'PLAN') {
      const result = evaluate(g, cmd)
      if (result.code !== 'PLANNED') return outcome(result.code, result)
      draft = { ticket: proof.serial, epoch: g.epoch, expires: proof.until, cmd, result }
      return outcome(result.code, { cell: result.cell, mode: result.mode, ticket: draft.ticket })
    }
    if (!shape(cmd, 'op ticket query') || !draft || draft.ticket !== cmd.ticket ||
        draft.epoch !== g.epoch || clock >= draft.expires) return outcome('STALE')
    const saved = draft
    draft = null
    if (!same(saved.cmd, cmd.query) || !same(saved.result, evaluate(g, cmd.query))) return outcome('DENY')
    return outcome('CHECKED', { cell: saved.result.cell, mode: saved.result.mode })
  }

  // A held request must never spend a ticket, open a window, modify a
  // label or advance a pending result. Reuse only the pure PLAN comparison.
  function held(cmd, choice) {
    if (g.locked || g.pending?.uncertain) return outcome('HOLD', refusal('HOLD', ['ISOLATE']))
    if (!g.ready) return outcome('HOLD', refusal('HOLD', ['NOT_READY']))
    if (cmd.op !== 'PLAN') return outcome('HOLD')
    const result = evaluate(g, cmd, choice, !!g.pending)
    return outcome('HOLD', result)
  }

  function step(cmd, p) {
    if (p?.authenticated !== true || !p.request || typeof p.request.op !== 'string') return outcome('DENY')
    const op = p.request.op
    if (!permitted(scope, p.actor, op, p.request)) return outcome('DENY')
    const covered = op === 'REGISTER' && p.request.unit?.kind === 'OFF_TURN'
    const restriction = (covered || ['DELETE', 'MARK', 'CONTEXT', 'RECHECK', 'RESTART', 'REPLAY'].includes(op)) &&
      p.approved === true
    if (restriction) draft = null
    if (!shape(p, 'scope actor serial now until epoch authenticated approved complete choices unsafe request') ||
        !same(scope, p.scope) || !id(p.serial) || !id(p.now) || !id(p.until) ||
        !nat(p.epoch) || p.epoch > g.epoch || !bit(p.unsafe) || !choices(p.choices) ||
        p.complete !== true) return isolate()
    const late = p.epoch < g.epoch || p.now < clock || p.now >= p.until || p.serial <= serial
    clock = Math.max(clock, p.now)
    g.observed = clock
    serial = Math.max(serial, p.serial)
    if (draft && clock >= draft.expires) draft = null
    if (late) return restriction ? isolate() : outcome('STALE')
    if (p.approved !== true || !same(cmd, p.request)) return restriction ? isolate() : outcome('DENY')
    if (p.choices.length || p.unsafe) {
      draft = null
      return restriction || p.unsafe ? isolate() : held(cmd, true)
    }
    // Protective deletion remains possible in quarantine. It cannot lift it.
    if (op === 'DELETE') return record(annotation(g, cmd, p.actor))
    if (g.locked) return outcome('ISOLATE')
    // Covered turns are restrictions, including during startup or an
    // ambiguous match. Store only their structural control marker.
    if (covered) {
      if (!shape(cmd, 'op unit') || register(g, cmd.unit) !== 'CHANGED') return isolate()
      return changed('CHANGED')
    }
    if (op === 'RESTART') {
      if (!shape(cmd, 'op')) return isolate()
      g.floor = clock
      if (g.pending) {
        g.pending.uncertain = true
        if (g.pending.epoch === g.epoch) g.pending.epoch++
      }
      g.ready = false
      return changed('NOT_READY')
    }
    if (op === 'REPLAY') {
      const p0 = g.pending
      const identity = p0 ? [p0.operation, p0.event, p0.attempt] : null
      const roster = [...g.valid].map(([event, record]) => [event, record.operation, record.version])
      if (!shape(cmd, 'op frontier restrictions deletion vendors permitted valid pending') ||
          !same(cmd.pending, identity) || !same(cmd.valid, roster) ||
          !bit(cmd.permitted) || cmd.restrictions !== true || cmd.deletion !== true ||
          cmd.vendors !== true || !['CURRENT', 'PENDING'].includes(cmd.frontier)) return isolate()
      g.floor = clock
      if (p0) {
        p0.uncertain = true
        if (p0.epoch === g.epoch && g.permitted === cmd.permitted) p0.epoch++
      }
      g.permitted = cmd.permitted
      g.ready = cmd.frontier === 'CURRENT'
      return changed(g.ready ? 'CHANGED' : 'NOT_READY')
    }
    if (op === 'CONTEXT') return record(setAudience(g, cmd))
    if (op === 'MARK') return record(annotation(g, cmd, p.actor))
    if (op === 'RECHECK') return record(recheck(g, cmd))
    if (!g.ready) return outcome('NOT_READY')
    if (op === 'RESULT' || op === 'STATUS') {
      const result = resolve(g, cmd, clock)
      // Uncertainty itself advances the comparison cut. Keep a status
      // inquiry possible without bridging any external change of scope.
      if (result === 'ISOLATE' && g.pending.epoch === g.epoch) g.pending.epoch++
      return result === 'DENY' ? outcome(result) : changed(result)
    }
    if (g.pending) return g.pending.uncertain ? outcome('ISOLATE') : held(cmd, false)
    switch (op) {
      case 'REVERSE': return record(reverse(g, cmd))
      case 'REGISTER': {
        const access = audience(g)
        if (access !== 'CLEAR') return outcome(access)
        return shape(cmd, 'op unit') ? record(register(g, cmd.unit)) : outcome('DENY')
      }
      case 'LIFT': return record(annotation(g, cmd, p.actor))
      case 'COMPARE': return record(compareReceipt(g, cmd, clock))
      case 'SERVICE': return outcome(service(g, cmd))
      case 'STATE':
        if (!shape(cmd, 'op')) return outcome('DENY')
        return outcome('STATE_ONLY', { informed: !!g.current, intercept: !g.current && scope.expand })
      case 'PLAN':
      case 'USE': return reader(cmd, p)
      default: return outcome('DENY')
    }
  }
  function run(commandWire, proofWire) {
    try {
      return step(parse(commandWire), parse(proofWire))
    } catch {
      return isolate()
    }
  }
  return Object.freeze({ run })
}
