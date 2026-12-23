/**
 * G1-C, disconnected M1 model. The verifier consumes trusted synthetic
 * attestations. Neither source of authority nor witness storage lives here.
 * IDs and row symbols are opaque, positive integers, not keys or content.
 */
export const id = n => Number.isSafeInteger(n) && n > 0
export const count = n => Number.isSafeInteger(n) && n >= 0
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export const fields = (obj, names) => !!obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === names.length && names.every(k => Object.hasOwn(obj, k))
const ids = (obj, names) => names.every(k => id(obj[k]))
const prefix = (left, right) => left.length <= right.length && left.every((v, i) => same(v, right[i]))

export function decode(wire) {
  if (typeof wire !== 'string' || wire.length > 131072 || /[^\x20-\x7e]/.test(wire)) return null
  try {
    const value = JSON.parse(wire)
    return JSON.stringify(value) === wire ? value : null
  } catch {
    return null
  }
}

const roots = ['installation', 'store', 'registry', 'actor', 'relation', 'channel', 'purpose']
const tipKeys = ['branch', 'parent', 'generation', 'incarnation', 'publication', 'owner',
  'lease', 'policy', 'candidate']
export function bindingOK(b) {
  return fields(b, [...roots, 'option']) && ids(b, roots) && ['A', 'B'].includes(b.option)
}
export function tipOK(t) {
  return fields(t, tipKeys) && ids(t, tipKeys) && t.parent !== t.branch
}

const eventKeys = ['id', 'previous', 'kind', 'target', 'issuer', 'channel', 'purpose', 'ref', 'stamp']
const reversible = ['NO_CLOUD', 'ACCESS', 'FADE', 'VENDOR']
const bars = [...reversible, 'DELETE', 'DESTROY', 'INVALID']
export function eventOK(e, b) {
  return fields(e, eventKeys) && ids(e, ['id', 'target', 'issuer']) &&
    e.channel === b.channel && e.purpose === b.purpose && count(e.previous) &&
    count(e.ref) && count(e.stamp)
}

// One ordered content-free stream per installation, relation and purpose.
// No operation lifts another issuer's mark or revives an erased identity.
export function replay(b, log) {
  const active = new Map()
  const confirmations = new Set()
  let notice = 0
  for (let i = 0; i < log.length; i++) {
    const e = log[i]
    if (!eventOK(e, b) || e.id !== i + 1 || e.previous !== i ||
        (e.kind !== 'REVERSE' && e.stamp !== 0)) return null
    if (bars.includes(e.kind)) {
      if (e.ref !== 0) return null
      active.set(e.id, e)
    } else if (e.kind === 'LIFT') {
      const mark = active.get(e.ref)
      if (!mark || !reversible.includes(mark.kind) ||
          mark.target !== e.target || mark.issuer !== e.issuer) return null
      active.delete(e.ref)
    } else if (e.kind === 'NOTICE') {
      if (notice || e.ref !== 0 || e.target !== b.relation) return null
      notice = e.id
    } else if (e.kind === 'VOID' || e.kind === 'REVERSE') {
      if (!notice || e.ref !== notice || e.target !== b.relation || log[notice - 1].issuer !== e.issuer) return null
      if (e.kind === 'REVERSE') {
        if (!id(e.stamp) || confirmations.has(e.stamp)) return null
        confirmations.add(e.stamp)
      }
      notice = 0
    } else return null
  }
  return { marks: [...active.values()], notice, confirmations }
}

const inventoryKeys = ['id', 'branch', 'generation', 'position', 'last', 'adoption',
  'verified', 'key', 'keyState', 'notice', 'rows']

// Compare stable origin IDs, never value equality. Derivatives losing a parent
// are withheld from this projection. This makes no decision about retention.
function project(b, inventory, log, current) {
  const c = inventory
  if (!fields(c, inventoryKeys) || !ids(c, ['id', 'branch', 'generation', 'key']) ||
      !count(c.position) || c.position > log.length || c.last !== (log[c.position - 1]?.id ?? 0) ||
      !['KNOWN', 'PRE_PROVEN'].includes(c.adoption) || c.verified !== true ||
      !Array.isArray(c.rows) || c.rows.length > 128) return null
  const then = replay(b, log.slice(0, c.position))
  if (!then || then.notice !== c.notice) return null
  const destroyed = current.marks.some(e => e.kind === 'DESTROY' && e.target === c.key)
  if (destroyed) return { status: 'KEY_DESTROYED' }
  if (c.keyState === 'LOST') return { status: 'KEY_LOST' }
  if (c.keyState !== 'AVAILABLE') return null

  const rows = new Map()
  const ancestry = new Map()
  const visiting = new Set()
  for (const row of c.rows) {
    if (!fields(row, ['id', 'revision', 'symbol', 'parents']) ||
        !ids(row, ['id', 'revision', 'symbol']) || rows.has(row.id) ||
        !Array.isArray(row.parents) || row.parents.length > 128 ||
        !row.parents.every(id) || new Set(row.parents).size !== row.parents.length) return null
    rows.set(row.id, row)
  }
  function visit(key) {
    if (ancestry.has(key)) return true
    const row = rows.get(key)
    if (!row || visiting.has(key)) return false
    visiting.add(key)
    const dependencies = new Set([key])
    for (const parent of row.parents) {
      if (!visit(parent)) return false
      for (const ancestor of ancestry.get(parent)) dependencies.add(ancestor)
    }
    visiting.delete(key)
    ancestry.set(key, dependencies)
    return true
  }
  if (!c.rows.every(row => visit(row.id))) return null
  const deleted = list => new Set(list.filter(e => e.kind === 'DELETE').map(e => e.target))
  const before = deleted(then.marks)
  const now = deleted(current.marks)
  const affected = (row, set) => [...ancestry.get(row.id)].some(key => set.has(key))
  if (c.rows.some(row => affected(row, before))) return null
  const projected = c.rows.filter(row => !affected(row, now))
  return { status: 'CURRENT', projected, ancestry }
}

const complete = value => fields(value, ['deletion', 'cloud', 'vendor', 'other']) &&
  Object.values(value).every(v => v === true)
const seq = a => Array.isArray(a) && a.length <= 128

export function frontier(b, a, known) {
  if (!fields(a, ['active', 'runtime', 'control', 'protected', 'exclusive', 'local', 'external', 'inventory']) ||
      !tipOK(a.active) || a.runtime !== true || a.control !== true ||
      a.protected !== true || a.exclusive !== true) return null
  const { local, external: w } = a
  if (!fields(local, ['verified', 'file', 'primary', 'replay']) || local.verified !== true ||
      !fields(w, ['independent', 'binding', 'tip', 'events', 'gap', 'state', 'ancestry', 'coverage']) ||
      w.independent !== true || !same(w.binding, b) || !same(a.active, w.tip) ||
      w.ancestry !== 'CLEAN' || !complete(w.coverage) ||
      ![local.file, local.primary, local.replay, w.events].every(seq)) return null

  // A: file accepts first. B: the primary proposes and the file confirms.
  // A bounded pending suffix can shrink only by being proved applied.
  const [log, mirror] = b.option === 'A' ? [local.file, local.primary] : [local.primary, local.file]
  if (!prefix(known, log) || !prefix(mirror, log) || !prefix(w.events, log) ||
      !prefix(local.replay, log)) return null
  const rules = replay(b, log)
  if (!rules) return null
  if (w.state === 'PENDING' && w.gap === 'BOUNDED') return { status: 'PENDING', log }
  if (w.gap !== 'CLOSED' || ![mirror, w.events, local.replay].every(x => same(x, log))) return null
  if (w.state === 'SUPERSEDED') return { status: 'SUPERSEDED', log }
  if (w.state !== 'CURRENT') return null
  const projection = project(b, a.inventory, log, rules)
  if (!projection) return null
  return { ...projection, log, rules }
}

export function eligible(cmd, a, view, handle) {
  const { branch, generation, incarnation, publication } = a.active
  if (!fields(cmd, ['op', 'handle', 'cursor', 'id', 'vendor', 'route']) ||
      cmd.handle !== handle || !id(cmd.vendor) || !id(cmd.id) ||
      !same(cmd.cursor, { branch, generation, incarnation, publication, through: view.log.length }) ||
      !['CLOUD', 'LOCAL'].includes(cmd.route) ||
      !view.projected.some(row => row.id === cmd.id)) return 'DENY'
  const cloud = cmd.route === 'CLOUD'
  const chain = view.ancestry.get(cmd.id)
  for (const e of view.rules.marks) {
    if (cloud && e.kind === 'VENDOR' && e.target === cmd.vendor) return 'DENY'
    if (!chain.has(e.target)) continue
    if (['ACCESS', 'INVALID', 'FADE'].includes(e.kind) || (cloud && e.kind === 'NO_CLOUD')) return 'DENY'
  }
  return 'ELIGIBLE_FOR_POLICY'
}

const surfaces = ['main', 'wal', 'journal', 'index', 'snippets', 'versions', 'cache', 'derived',
  'queue', 'temporary', 'reports', 'keys']

export function disposition(b, report, event, witnessed, retained, residue) {
  if (!event || !fields(report, ['event', 'registry', 'stable', 'expected', 'surfaces', 'copies']) ||
      !same(event, report.event) || report.registry !== b.registry || report.stable !== true) return 'DENY'
  const { expected, copies } = report
  // Retain sightings on both sides. Overflow cannot be healed by silently
  // presenting a smaller list on the next observation.
  if (retained.get(event.id) === null) return 'MANAGED_PENDING'
  if (!seq(expected) || !seq(copies)) {
    retained.set(event.id, null)
    return 'MANAGED_PENDING'
  }
  const union = new Set([...(retained.get(event.id) ?? []),
    ...expected.filter(id), ...copies.map(c => c?.id).filter(id)])
  if (union.size > 128) {
    retained.set(event.id, null)
    return 'MANAGED_PENDING'
  }
  retained.set(event.id, union)
  if (!expected.every(id) || new Set(expected).size !== expected.length) return 'MANAGED_PENDING'
  if (residue || !fields(report.surfaces, surfaces) || !Object.values(report.surfaces).every(v =>
    fields(v, ['body', 'metadata']) && v.body === true && v.metadata === true)) return 'LIVE_PENDING'
  if (union.size !== expected.length || expected.length !== copies.length) return 'MANAGED_PENDING'
  const missing = new Set(expected)
  let offline = false
  for (const c of copies) {
    if (!fields(c, ['id', 'state', 'verified']) || !missing.delete(c.id)) return 'MANAGED_PENDING'
    if (c.state === 'OFFLINE' && c.verified === false) offline = true
    else if (c.state !== 'CLEARED' || c.verified !== true) return 'MANAGED_PENDING'
  }
  if (missing.size) return 'MANAGED_PENDING'
  if (offline) return 'OFFLINE_PENDING'
  return witnessed ? 'SCOPED_COMPLETE' : 'WITNESS_PENDING'
}
