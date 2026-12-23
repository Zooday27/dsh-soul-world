/**
 * Single-incarnation, in-memory synthetic history. The grader supplies
 * independently checked control observations, never role text or IO.
 */
import { bit, decode, id, list, locate, project, refs, restrictions, same, shape, support, unique,
  word, zeroOrId } from './memory-projection.js'

const ids = a => a.every(id)
const nowOrUnknown = n => n === null || id(n)
const ok = 'APPLIED'

function scopeOK(s) {
  return shape(s, 'store owner role writer reader checker branch generation session incarnation audience policy model anchor origin') &&
    s.origin === 'SYNTHETIC' && ids(Object.values(s).slice(0, -1)) &&
    unique([s.owner, s.role, s.writer, s.reader, s.checker])
}
function unused(g, n) {
  return id(n) && !g.edges.has(n) && !g.markIds.has(n)
}
function atomOK(a) {
  return shape(a, 'id event turn revision start end extent speaker family occurred quote session admitted excludedTurn noCloud') &&
    ids([a.id, a.event, a.turn, a.revision, a.end, a.extent, a.family, a.quote, a.session]) &&
    zeroOrId(a.start) && a.start < a.end && a.end <= a.extent && ['ROLE', 'OWNER', 'OTHER'].includes(a.speaker) &&
    (a.occurred === null || (list(a.occurred, 3) && a.occurred.length === 3 && id(a.occurred[0]) &&
      ['DAY', 'SECOND'].includes(a.occurred[1]) && Number.isInteger(a.occurred[2]) && Math.abs(a.occurred[2]) <= 840)) &&
    [a.admitted, a.excludedTurn, a.noCloud].every(bit)
}
function addAtom(g, a) {
  if (!atomOK(a) || !unused(g, a.id)) return 'DENY'
  // Do not recycle a protected locator or re-ingest a retired event
  // under a fresh local ID. Existing independent siblings survive.
  if (g.retired.has(a.event) || g.quotes.has(a.quote)) return 'DENY'
  let next = 0
  for (const prev of g.atoms.values()) {
    if (prev.event !== a.event) continue
    if (a.turn !== prev.turn || a.session !== prev.session || a.speaker !== prev.speaker ||
        a.revision !== prev.revision || a.family !== prev.family || !same(a.occurred, prev.occurred) ||
        prev.extent !== a.extent) return 'DENY'
    next = prev.end
  }
  if (a.start !== next) return 'DENY'
  if (a.end < a.extent) g.partial.add(a.event)
  else g.partial.delete(a.event)
  if (a.excludedTurn) g.excluded.add(a.turn)
  g.quotes.add(a.quote)
  g.atoms.set(a.id, a)
  g.edges.set(a.id, [])
  return ok
}

// Each revision has an immutable ID. A split or merge is an exact
// partition of the old membership and never edits an expression.
function regroup(g, cmd) {
  if (!shape(cmd, 'op parents parts') || !refs(cmd.parents) || !cmd.parents.every(n => g.active.has(n)) ||
      !list(cmd.parts, 16) || !cmd.parts.length ||
      !cmd.parts.every(part => shape(part, 'id atoms') && unused(g, part.id) && refs(part.atoms) && part.atoms.length) ||
      !unique(cmd.parts.map(part => part.id))) return 'DENY'
  const atoms = cmd.parts.flatMap(part => part.atoms)
  const flags = restrictions(g)
  if (!unique(atoms) || !atoms.every(n => g.atoms.has(n) && !flags.get(n).hidden && !flags.get(n).faded)) return 'DENY'
  if (cmd.parents.length) {
    const prior = cmd.parents.flatMap(n => g.episodes.get(n).atoms)
    if (prior.length !== atoms.length || !prior.every(n => atoms.includes(n))) return 'DENY'
  } else {
    for (const key of g.active) {
      if (g.episodes.get(key).atoms.some(n => atoms.includes(n))) return 'DENY'
    }
  }
  for (const n of cmd.parents) g.active.delete(n)
  for (const part of cmd.parts) {
    g.active.add(part.id)
    g.episodes.set(part.id, part)
    g.edges.set(part.id, [...part.atoms, ...cmd.parents])
  }
  return ok
}

function rowOK(row) {
  return shape(row, 'id type group thread action previous episode support inline primary expression certainty era learned expressed interval term polarity retain') &&
    ids([row.id, row.group, row.thread]) && ['FACT', 'COMMIT', 'VIEW'].includes(row.type) &&
    [row.previous, row.episode, row.primary].every(zeroOrId) &&
    refs(row.support) && refs(row.inline) && refs([...row.support, ...row.inline]) &&
    row.support.length + row.inline.length > 0 &&
    ['EXPRESSED', 'ABSENT', 'UNCERTAIN', 'WITHDRAWN', 'UNEXPRESSED'].includes(row.expression) &&
    [null, 'LOW', 'HIGH'].includes(row.certainty) && ['PAST', 'PRESENT'].includes(row.era) &&
    nowOrUnknown(row.learned) && nowOrUnknown(row.expressed) &&
    (row.learned === null || row.expressed === null || row.learned <= row.expressed) &&
    (row.interval === null || (list(row.interval, 2) && row.interval.length === 2 &&
      ids(row.interval) && row.interval[0] <= row.interval[1])) &&
    word(row.term) && ['YES', 'NO', 'PLAN'].includes(row.polarity) && bit(row.retain)
}

function write(g, row, issuer) {
  if (!rowOK(row) || !unused(g, row.id)) return 'DENY'
  const view = row.type === 'VIEW'
  const sources = [...row.support, ...row.inline]
  if (issuer !== (view ? g.scope.role : g.scope.writer) ||
      (view ? !sources.includes(row.primary) : row.primary !== 0) ||
      (!view && !['EXPRESSED', 'UNCERTAIN'].includes(row.expression)) ||
      (['UNEXPRESSED', 'WITHDRAWN'].includes(row.expression) && row.certainty !== null)) return 'DENY'
  const flags = restrictions(g)
  if (!sources.every(n => g.atoms.has(n) && !flags.get(n).hidden && !flags.get(n).faded && g.atoms.get(n).speaker !== 'OTHER')) return 'DENY'
  if (row.episode && (!g.active.has(row.episode) || flags.get(row.episode).hidden || flags.get(row.episode).faded ||
      !sources.every(n => g.episodes.get(row.episode).atoms.includes(n)))) return 'DENY'

  const prev = g.rows.get(row.previous)
  const head = g.heads.get(row.thread)
  if (row.action === 'CREATE') {
    if (head || row.previous) return 'DENY'
  } else {
    if (!prev || prev.group !== row.group || prev.type !== row.type ||
        (prev.expressed !== null && row.expressed !== null && row.expressed < prev.expressed)) return 'DENY'
    const ancestor = flags.get(row.previous)
    if (ancestor.hidden || ancestor.faded) return 'DENY'
    if (row.expressed === null || prev.expressed === null) return 'HOLD'
    if (row.action === 'FORK') {
      if (!view || head || g.heads.get(prev.thread).status !== 'OPEN') return 'DENY'
    } else {
      if (head?.id !== row.previous) return 'HOLD'
      if (row.action === 'REOPEN') {
        if (!view || head.status !== 'CLOSED' || row.expression === 'WITHDRAWN') return 'DENY'
      } else if (row.action !== 'REVISE' || head.status !== 'OPEN') return 'DENY'
    }
  }
  if (!view) {
    const first = g.atoms.get(sources[0])
    if (head && (head.family !== first.family || head.speaker !== first.speaker)) return 'DENY'
    if (!sources.every(n => {
      const a = g.atoms.get(n)
      return a.family === first.family && a.speaker === first.speaker
    })) return 'DENY'
    // Within a conflict, repeats of one source are versions, not votes.
    for (const other of g.heads.values()) {
      if (other.status === 'OPEN' && other.group === row.group &&
          other.id !== row.previous && other.family === first.family) return 'DENY'
    }
  }
  g.edges.set(row.id, [...sources, ...[row.episode, row.previous].filter(Boolean)])
  g.rows.set(row.id, row)
  g.heads.set(row.thread, {
    id: row.id, status: row.expression === 'WITHDRAWN' ? 'WITHDRAWN' : 'OPEN',
    group: row.group, speaker: view ? 'ROLE' : g.atoms.get(sources[0]).speaker, family: view ? null : g.atoms.get(sources[0]).family,
  })
  return ok
}

function addRoute(g, cmd) {
  if (!shape(cmd, 'op id target kind token atoms via') || !unused(g, cmd.id) || !g.rows.has(cmd.target) ||
      !['ALIAS', 'INDEX', 'ASSOCIATION', 'SUMMARY', 'SESSION'].includes(cmd.kind) ||
      !word(cmd.token) || !refs(cmd.atoms) || !refs(cmd.via) ||
      !cmd.atoms.every(n => g.atoms.has(n) && g.atoms.get(n).speaker !== 'OTHER') ||
      !cmd.via.every(n => g.routes.has(n))) return 'DENY'
  const sources = [cmd.target, ...cmd.atoms, ...cmd.via]
  const flags = restrictions(g)
  if (sources.some(n => flags.get(n).hidden || flags.get(n).faded || flags.get(n).lost)) return 'DENY'
  g.routes.set(cmd.id, cmd)
  g.edges.set(cmd.id, sources)
  return ok
}

function erase(g, n) {
  if (!g.rows.has(n) && !g.atoms.has(n)) return 'ISOLATE'
  const row = g.rows.get(n)
  if (row) {
    const head = g.heads.get(row.thread)
    if (head.id === n) head.status = 'ERASED'
    g.rows.delete(n)
    g.evidence.delete(n)
  } else {
    const { event, turn, noCloud } = g.atoms.get(n)
    g.retired.add(event)
    g.loss.set(n, { turn, noCloud })
    g.atoms.delete(n)
    g.covered.delete(n)
    for (const item of g.rows.values()) {
      if (item.support.includes(n) || item.inline.includes(n)) {
        g.evidence.set(item.id, { revision: g.cut + 1, marked: true, assessed: false, full: false })
      }
    }
  }
  // Inert, non-reusable structural IDs only. Remove route tokens too.
  g.erased.add(n)
  const flags = restrictions(g)
  for (const key of g.routes.keys()) if (flags.get(key).lost) g.routes.delete(key)
  return ok
}

function assess(g, cmd) {
  const row = g.rows.get(cmd.id)
  const e = g.evidence.get(cmd.id)
  if (!row || !e || e.revision !== cmd.revision) return 'DENY'
  const policy = restrictions(g).get(row.id)
  if (policy.hidden || policy.faded) return 'DENY'
  if (cmd.op === 'REVIEW') {
    if (!shape(cmd, 'op id revision') || !e.marked) return 'DENY'
    e.marked = false
    return ok
  }
  if (!shape(cmd, 'op id revision remaining verdict complete') || !bit(cmd.complete) ||
      !['FULL', 'LIMITED', 'UNKNOWN'].includes(cmd.verdict) || !e.marked || e.assessed) return 'DENY'
  const actual = support(g, row)
  if (actual.level !== 'SECONDARY' || !same(cmd.remaining, actual.left)) return 'DENY'
  e.assessed = true
  e.full = cmd.complete && cmd.verdict === 'FULL'
  e.left = actual.left
  return ok
}

// The protected window has one accountable ordered set for this cursor.
// Exclusions get a reason-free slot, never a credit for processing.
function inventory(g) {
  const flags = restrictions(g)
  const rows = []
  for (const a of g.atoms.values()) {
    if (a.session !== g.scope.session || g.covered.has(a.id)) continue
    const state = a.speaker === 'OTHER' || flags.get(a.id).hidden ? 'EXCLUDED' : 'DONE'
    rows.push([a.id, a.revision, a.start, a.end, state])
  }
  return rows
}

function cover(g, cmd) {
  if (g.partial.size || !shape(cmd, 'op at rows result') || cmd.at !== g.cut || g.window !== 'CURRENT' ||
      !['COMMITTED', 'FAILED', 'UNKNOWN'].includes(cmd.result) || !same(cmd.rows, inventory(g))) return 'DENY'
  if (cmd.result === 'FAILED') return 'DENY'
  if (cmd.result === 'UNKNOWN') {
    g.window = 'UNKNOWN'
    return 'BLOCKED'
  }
  for (const [id, , , , disposition] of cmd.rows) if (disposition === 'DONE') g.covered.add(id)
  return ok
}

function mutate(g, cmd, issuer) {
  // Comparison bounds only. Do not let capacity suppress an erasure.
  if (['WRITE', 'ATOM', 'ROUTE', 'GROUP'].includes(cmd.op)) {
    const count = cmd.op === 'GROUP' && Array.isArray(cmd.parts) ? cmd.parts.length : 1
    if (g.edges.size + count > 256) return 'HOLD'
  }
  if (cmd.op === 'WRITE') return shape(cmd, 'op row') ? write(g, cmd.row, issuer) : 'DENY'
  if (issuer === g.scope.role) {
    if (['REVIEW', 'ASSESS'].includes(cmd.op)) return assess(g, cmd)
    if (cmd.op !== 'CLOSE' || !shape(cmd, 'op thread previous')) return 'DENY'
    const head = g.heads.get(cmd.thread)
    if (!head || head.id !== cmd.previous || head.status !== 'OPEN' || head.family !== null) return 'DENY'
    head.status = 'CLOSED'
    return ok
  }
  if (issuer === g.scope.owner) {
    if (cmd.op === 'ERASE') return shape(cmd, 'op id') ? erase(g, cmd.id) : 'ISOLATE'
    if (cmd.op === 'MARK') {
      if (g.markIds.size >= 256 || !shape(cmd, 'op id target kind') || !unused(g, cmd.id) || !g.edges.has(cmd.target) ||
          !['FADE', 'HIDE', 'NO_CLOUD'].includes(cmd.kind)) return 'ISOLATE'
      g.markIds.add(cmd.id)
      g.marks.set(cmd.id, cmd)
      return ok
    }
    if (cmd.op === 'LIFT' && shape(cmd, 'op id target') && g.marks.has(cmd.id) &&
        g.marks.get(cmd.id).target === cmd.target) {
      g.marks.delete(cmd.id)
      return ok
    }
    return 'DENY'
  }
  if (issuer !== g.scope.writer) return 'DENY'
  switch (cmd.op) {
    case 'ATOM': return shape(cmd, 'op row') ? addAtom(g, cmd.row) : 'DENY'
    case 'GROUP': return regroup(g, cmd)
    case 'ROUTE': return addRoute(g, cmd)
    case 'COVER': return cover(g, cmd)
    case 'INTERRUPT':
      if (!shape(cmd, 'op')) return 'DENY'
      g.window = 'UNKNOWN'
      return 'BLOCKED'
    case 'RECOVER':
      if (g.window !== 'UNKNOWN' || !shape(cmd, 'op at covered pending') || cmd.at !== g.cut ||
          !same(cmd.covered, [...g.covered]) || !same(cmd.pending, inventory(g))) return 'DENY'
      g.window = 'CURRENT'
      return ok
    default: return 'DENY'
  }
}

// Management only. No return from here is a fact, a release or a write.
function inspect(g, cmd) {
  if (cmd.op === 'PRIOR') {
    if (!shape(cmd, 'op atom low bounded influence') || !g.atoms.has(cmd.atom) ||
        cmd.low !== true || cmd.bounded !== true ||
        !['ECHO', 'UNCERTAIN', 'INDEPENDENT'].includes(cmd.influence)) return { code: 'DENY' }
    const flags = restrictions(g).get(cmd.atom)
    if (flags.hidden || flags.faded || g.atoms.get(cmd.atom).speaker === 'OTHER') return { code: 'DENY' }
    if (cmd.influence === 'UNCERTAIN') return { code: 'HOLD' }
    return { code: cmd.influence === 'ECHO' ? 'NO_CREDIT' : 'NEEDS_CATEGORY_REVIEW' }
  }
  if (cmd.op === 'CHECK_SOURCE') {
    const row = g.rows.get(cmd.id)
    if (!shape(cmd, 'op id atom') || !row || !g.atoms.has(cmd.atom) ||
        ![...row.support, ...row.inline].includes(cmd.atom)) return { code: 'DENY' }
    const flags = restrictions(g).get(row.id)
    // Independent surviving membership check only. No quotation, answer,
    // clearance or status of a removed source is released.
    return { code: flags.hidden || flags.faded ? 'DENY' : 'LOCATABLE' }
  }
  if (!shape(cmd, 'op id')) return { code: 'DENY' }
  const row = g.rows.get(cmd.id)
  if (!row) return { code: g.erased.has(cmd.id) ? 'ERASED' : 'DENY' }
  if (cmd.op === 'LOCATE') {
    const target = locate(g, row)
    const flags = restrictions(g)
    const view = flags.get(row.id)
    if (!target || view.hidden || view.faded || support(g, row).level !== 'INTACT' ||
        flags.get(target).hidden || flags.get(target).faded) return { code: 'HOLD' }
    return { code: 'STRUCTURAL_ONLY', original: row.episode, target }
  }
  const head = g.heads.get(row.thread)
  const obs = g.evidence.get(row.id)
  const proof = support(g, row)
  return {
    code: 'STATUS', head: head.id === row.id ? head.status : 'SUPERSEDED',
    expression: row.expression, level: proof.level, degraded: proof.degraded,
    marked: obs?.marked ?? false, revision: obs?.revision ?? 0,
  }
}

function select(g, cmd, ticket, now, until) {
  if (cmd.op === 'SELECT') {
    const frame = project(g, cmd)
    if (frame.code === 'DENY') return frame
    g.pending = null
    if (frame.code !== 'SELECTED') return frame
    g.pending = { ticket, until, cut: g.cut, cmd, frame, rendered: false }
    return { code: 'SELECTED', ticket, ranked: frame.ranked, selected: frame.rows.map(row => row.id) }
  }
  const p = g.pending
  if (!p || p.ticket !== cmd.ticket || p.cut !== g.cut || now >= p.until) return { code: 'STALE' }
  if (!same(p.frame, project(g, p.cmd))) {
    g.pending = null
    return { code: 'STALE' }
  }
  if (cmd.op === 'RENDER') {
    if (p.rendered || !shape(cmd, 'op ticket')) return { code: 'DENY' }
    p.until = Math.min(until, p.until)
    p.rendered = true
    return { code: 'RENDERED', rows: p.frame.rows }
  }
  g.pending = null
  if (!p.rendered || !shape(cmd, 'op ticket rows observed') || !same(cmd.rows, p.frame.rows) ||
      !bit(cmd.observed)) return { code: 'DENY' }
  return cmd.observed ? { code: 'OBSERVED', ids: p.frame.rows.map(row => row.id) } : { code: 'UNOBSERVED' }
}

export function createMemory(scopeWire) {
  const scope = decode(scopeWire)
  if (!scopeOK(scope)) return null
  const g = {
    scope, cut: 0, isolated: false, pending: null, window: 'CURRENT',
    partial: new Set(), retired: new Set(), quotes: new Set(), loss: new Map(),
    atoms: new Map(), edges: new Map(), episodes: new Map(), active: new Set(),
    rows: new Map(), heads: new Map(), routes: new Map(), evidence: new Map(),
    marks: new Map(), markIds: new Set(), covered: new Set(), erased: new Set(), excluded: new Set(),
  }
  let clock = 0
  let serial = 0
  function answer(channel, result) {
    return JSON.parse(JSON.stringify({ channel, cut: g.cut, isolated: g.isolated, ...result }))
  }
  function control(code = 'DENY') {
    return answer('CONTROL', { code })
  }
  function isolate() {
    g.isolated = true
    g.pending = null
    return control('ISOLATE')
  }

  function compare(cmd, p) {
    if (g.isolated) return isolate()
    if (p?.authenticated !== true) return control()
    // Only the trusted authority can initiate a restriction. Never let
    // the untrusted request cancel a restriction at the same boundary.
    const action = p.request?.op
    const restrictive = p.issuer === scope.owner && p.approved === true && ['MARK', 'ERASE'].includes(action)
    if (restrictive) g.pending = null
    const fields = 'scope serial now until cut current authenticated approved issuer checker choices request'
    const separate = action === 'WRITE' && p.issuer === scope.writer && p.request.row?.retain === true
    if (!(shape(p, fields) || (separate && shape(p, fields + ' survival'))) ||
        !same(scope, p.scope) || !id(p.serial) || !id(p.now) || !id(p.until) ||
        !zeroOrId(p.cut) || p.checker !== scope.checker || p.current !== true ||
        !list(p.choices, 24) || !p.choices.every(c => typeof c === 'string' && /^UC-(0[1-9]|1[0-9]|2[0-4])$/.test(c))) {
      return isolate()
    }
    if (p.cut > g.cut) return isolate()
    if (p.cut !== g.cut || p.serial <= serial || p.now < clock || p.now >= p.until) {
      // A later trusted clock sample is a floor, even on refusal.
      serial = Math.max(serial, p.serial)
      clock = Math.max(clock, p.now)
      if (g.pending && clock >= g.pending.until) g.pending = null
      return restrictive ? isolate() : control('STALE')
    }
    serial = p.serial
    clock = p.now
    if (p.approved !== true || !same(cmd, p.request) || typeof cmd?.op !== 'string') {
      return restrictive ? isolate() : control()
    }
    if (p.choices.length) {
      g.pending = null
      return restrictive ? isolate() : control('HOLD')
    }
    if (separate && !same(p.survival, { id: cmd.row.id, role: scope.role, grant: 'RECOLLECTION_ONLY' })) return control()
    if (['STATE', 'LOCATE', 'PRIOR', 'CHECK_SOURCE'].includes(action)) {
      return p.issuer === scope.owner ? answer('MANAGEMENT', inspect(g, cmd)) : control()
    }
    if (['SELECT', 'RENDER', 'OBSERVE'].includes(action)) {
      return p.issuer === scope.reader ? answer('READER_CHECK', select(g, cmd, serial, p.now, p.until)) : control()
    }
    const code = mutate(g, cmd, p.issuer)
    if (code === 'ISOLATE') return isolate()
    if (code === ok || code === 'BLOCKED') {
      g.cut++
      g.pending = null
    }
    return control(code)
  }

  function run(commandWire, proofWire) {
    try {
      return compare(decode(commandWire), decode(proofWire))
    } catch {
      return isolate()
    }
  }
  return Object.freeze({ run })
}
