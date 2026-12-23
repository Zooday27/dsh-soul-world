/**
 * G1-E / synthetic reader. All descriptors are local control symbols.
 * No raw body, default stance, remote route or permission to send.
 */
export const id = n => Number.isSafeInteger(n) && n > 0 && n < 100000000
export const zeroOrId = n => n === 0 || id(n)
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export const bit = b => typeof b === 'boolean'
export const list = (a, limit) => Array.isArray(a) && a.length <= limit
export const unique = a => new Set(a).size === a.length
export const refs = a => list(a, 64) && a.every(id) && unique(a)
export const shape = (a, fields) => a !== null && typeof a === 'object' &&
  !Array.isArray(a) && same(Object.keys(a), fields.split(' '))
export const word = s => typeof s === 'string' && /^[A-Za-z0-9茶星冷热雨无山湖舟林风计划新旧甲乙丙雪水云书日月海]{1,12}$/u.test(s)

export function decode(wire) {
  if (typeof wire !== 'string' || wire.length > 262144) return null
  try {
    const data = JSON.parse(wire)
    return JSON.stringify(data) === wire ? data : null
  } catch {
    return null
  }
}

// Forward edges only to existing older nodes. Recompute from independent
// marks at the effective cut, including historical and route influences.
export function restrictions(g) {
  const flags = new Map()
  for (const [key, parents] of g.edges) {
    const state = { hidden: false, faded: false, tainted: false, lost: g.erased.has(key) }
    const a = g.atoms.get(key)
    const loss = g.loss.get(key)
    if (loss) {
      state.hidden = g.excluded.has(loss.turn)
      state.tainted = loss.noCloud
    }
    if (a) {
      state.hidden = !a.admitted || g.partial.has(a.event) || g.excluded.has(a.turn)
      state.tainted = a.noCloud
    }
    for (const m of g.marks.values()) {
      if (m.target !== key) continue
      state.hidden ||= m.kind === 'HIDE'
      state.tainted ||= m.kind === 'NO_CLOUD'
      state.faded ||= m.kind === 'FADE'
    }
    for (const parent of parents) {
      const dep = flags.get(parent)
      if (!dep) throw Error('missing lineage')
      state.hidden ||= dep.hidden
      state.tainted ||= dep.tainted
      state.faded ||= dep.faded
      state.lost ||= dep.lost
    }
    flags.set(key, state)
  }
  return flags
}

export function support(g, row) {
  const original = [...row.support, ...row.inline]
  const left = original.filter(n => g.atoms.has(n))
  const loss = original.length - left.length
  if (!loss) return { left, level: 'INTACT', degraded: false }
  if (!left.length) return { left, level: 'TOTAL', degraded: true }
  if (row.type !== 'VIEW') return { left, level: 'PARTIAL', degraded: true }
  if (!left.includes(row.primary)) return { left, level: 'PRIMARY', degraded: true }
  const review = g.evidence.get(row.id)
  const full = review?.full === true && same(review.left, left)
  return { left, level: 'SECONDARY', degraded: !full }
}

export function locate(g, row) {
  if (!row.episode) return 0
  const all = [...row.support, ...row.inline]
  for (const key of g.active) {
    if (all.every(n => g.episodes.get(key).atoms.includes(n))) return key
  }
  // Crossing a split does not assign subjective meaning to either part.
  return null
}

function cueOK(cue) {
  if (cue === null) return true
  if (!shape(cue, 'targets explicit signals verified') || !refs(cue.targets) || !cue.targets.length ||
      !bit(cue.explicit) || !bit(cue.verified) || !list(cue.signals, 16)) return false
  return cue.signals.every(x => shape(x, 'type family specific source') &&
    id(x.type) && id(x.family) && bit(x.specific) && x.source === 'ADMITTED_INPUT')
}

function qualifies(cue, target) {
  if (!cue?.verified || !cue.targets.includes(target)) return false
  if (cue.explicit) return true
  // Two distinct types need independent origins as well. Repetition,
  // multiple lexical routes and blocked outputs cannot create a cue.
  return cue.signals.some(a => a.specific &&
    cue.signals.some(b => a.type !== b.type && a.family !== b.family))
}

const visible = (flag, q) => !flag.hidden && (!flag.tainted || !q.clean)
const available = (flag, q, key) => visible(flag, q) && (!flag.faded || qualifies(q.cue, key))

function frameKey(row) {
  return (row.type === 'VIEW' ? 'view:' : 'objective:') + row.group
}

function presentation(g, row, flags, q) {
  if (!available(flags.get(row.id), q, row.id)) return null
  if (row.expression === 'UNEXPRESSED' || row.expression === 'WITHDRAWN') return null
  const state = support(g, row)
  if (state.degraded) {
    if (!row.retain || q.use === 'OPENING') return null
    // Retention is independently attested for first-person recollection
    // only. Do not reconstruct a speaker, occasion, quotation or certainty.
    return { id: row.id, form: 'RECOLLECTION', era: 'PAST', quotes: [] }
  }
  const form = { VIEW: 'EXPRESSION', FACT: 'ATTRIBUTED', COMMIT: 'REPORTED_COMMITMENT' }[row.type]
  const speaker = row.type === 'VIEW' ? 'ROLE' : g.atoms.get(state.left[0]).speaker
  return {
    id: row.id, form, speaker, era: q.use === 'HISTORY' ? 'PAST' : row.era,
    expression: row.expression, certainty: row.certainty, polarity: row.polarity,
    learned: row.learned, expressed: row.expressed, interval: row.interval,
    quotes: state.left.map(n => g.atoms.get(n).quote),
  }
}

// Determine actual current heads before eligibility. No "latest visible"
// fallback. Objective conflicts defer as a whole. Views shed ineligible
// members before framing, without even a marker for a withheld sibling.
function frames(g, flags, q) {
  const groups = new Map()
  for (const row of g.rows.values()) {
    const head = g.heads.get(row.thread)
    const current = head.id === row.id && head.status === 'OPEN'
    if ((q.use === 'HISTORY') === current) continue
    const key = frameKey(row)
    if (!groups.has(key)) groups.set(key, { items: [], blocked: false })
    const group = groups.get(key)
    const item = presentation(g, row, flags, q)
    if (item) group.items.push(item)
    else if (row.type !== 'VIEW') group.blocked = true
  }
  const eligible = new Map()
  for (const group of groups.values()) {
    if (group.blocked) continue
    for (const item of group.items) eligible.set(item.id, group.items)
  }
  return eligible
}

function rank(g, eligible, flags, q) {
  // Only eligible nodes can contribute. No corpus-wide statistics.
  const score = new Map()
  const credit = (key, points) => score.set(key, Math.max(score.get(key) ?? 0, points))
  for (const key of eligible.keys()) {
    const term = g.rows.get(key).term
    if (term === q.key) credit(key, 4)
    else if (term.includes(q.key)) credit(key, 2)
  }
  const usable = new Set()
  for (const route of g.routes.values()) {
    if (!eligible.has(route.target)) continue
    const flag = flags.get(route.id)
    if (flag.lost || !available(flag, q, route.id)) continue
    // An indirect index cannot reintroduce a superseded or
    // otherwise ineligible ancestor as a scoring influence.
    if (!route.via.every(n => usable.has(n))) continue
    usable.add(route.id)
    if (route.token !== q.key) continue
    credit(route.target, route.kind === 'ALIAS' ? 3 : 1)
  }
  return [...score.keys()].sort((a, b) => score.get(b) - score.get(a) || a - b)
}

function windowRows(g, flags, q) {
  const rows = []
  for (const a of g.atoms.values()) {
    if (a.session !== g.scope.session || a.speaker === 'OTHER' || g.covered.has(a.id) || !visible(flags.get(a.id), q)) continue
    // DU-02 affects only an admitted current raw atom, never a whole turn.
    rows.push({ id: a.id, form: 'RAW', revision: a.revision, start: a.start, end: a.end })
  }
  return rows
}

export function project(g, q) {
  return select(g, q, word)
}

// Runtime text is already decoded and admitted. Keep the older proof wire
// and its deliberately narrow symbol grammar separate.
export function projectText(g, q) {
  return select(g, q, key => typeof key === 'string' && key.length <= 256 && key.isWellFormed())
}

function select(g, q, validKey) {
  if (!shape(q, 'op key use ceiling reserved cue clean') || q.op !== 'SELECT' ||
      !['RECALL', 'OPENING', 'HISTORY', 'WINDOW'].includes(q.use) || !validKey(q.key) ||
      !id(q.ceiling) || !zeroOrId(q.reserved) || !bit(q.clean) || !cueOK(q.cue)) return { code: 'DENY' }
  if (g.window !== 'CURRENT') return { code: 'HOLD' }
  if (q.cue) {
    if (!q.cue.verified) return { code: 'HOLD' }
    const types = new Map()
    for (const signal of q.cue.signals) {
      if (types.has(signal.type) && types.get(signal.type) !== signal.specific) return { code: 'HOLD' }
      types.set(signal.type, signal.specific)
    }
  }
  if (q.use !== 'RECALL' && q.cue) return { code: 'DENY' }
  const flags = restrictions(g)
  let room = q.ceiling - q.reserved
  if (q.use === 'WINDOW') {
    if (g.partial.size) return { code: 'HOLD' }
    const rows = windowRows(g, flags, q)
    if (!rows.length) return { code: 'EMPTY' }
    if (room < rows.length) return { code: 'DEFERRED' }
    return { code: 'SELECTED', rows, ranked: [] }
  }
  const eligible = frames(g, flags, q)
  const ranked = rank(g, eligible, flags, q)
  if (!ranked.length) return { code: 'EMPTY' }
  const rows = []
  const selected = new Set()
  for (const key of ranked) {
    if (selected.has(key)) continue
    const frame = eligible.get(key)
    const cost = frame.length + Number(frame.length > 1)
    if (cost > room) continue
    room -= cost
    for (const row of frame) {
      selected.add(row.id)
      rows.push(row)
    }
  }
  return rows.length ? { code: 'SELECTED', ranked, rows } : { code: 'DEFERRED', ranked }
}
