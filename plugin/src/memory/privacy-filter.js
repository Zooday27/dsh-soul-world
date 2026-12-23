/**
 * G1-F. Synthetic control-plane comparisons. No runtime admission, text
 * generation, contact, index access or role judgment. All IDs are local.
 */
export const id = n => Number.isSafeInteger(n) && n > 0 && n < 100000000
export const nat = n => n === 0 || id(n)
export const bit = b => typeof b === 'boolean'
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export const shape = (x, fields) => x !== null && typeof x === 'object' &&
  !Array.isArray(x) && same(Object.keys(x), fields.split(' '))
export const list = (xs, n = 64) => Array.isArray(xs) && xs.length <= n
const unique = a => new Set(a).size === a.length
const refs = a => list(a) && unique(a) && a.every(id)
export const choices = a => list(a, 24) && unique(a) && a.every(x =>
  typeof x === 'string' && /^UC-(0[1-9]|1[0-9]|2[0-4])$/.test(x))
export function parse(s) {
  if (typeof s !== 'string' || s.length > 131072) return null
  try {
    const result = JSON.parse(s)
    return JSON.stringify(result) === s ? result : null
  } catch {
    return null
  }
}

// G1-F 03. Explicit reader obligations, never evidence of a runtime path.
const obligations = Object.freeze({
  P1a: 'MAZAEAAOCL', P1b: 'MDZDEDDOCL', P1c: 'MXZXEXEOUX',
  P2: 'MDZDEDDOCL', P3: 'MXZKEXKOCK', P4: 'MHZHEHHOCL',
  P5: 'MDZDEDDOCL', P6: 'MAZAEAAOCL', P7: 'MGZGEGGOCL',
  P8: 'MPZPEPPOCL', P9: 'MXZXEXEOUL',
})
const kinds = {
  P1a: ['USER', 'OWNER_QUESTION', 'OPINION', 'OTHER', 'OFF_TURN', 'WITHHELD', 'FIXED'],
  P1b: ['REPLY', 'WITHHELD', 'SERVICE', 'FIXED'], P1c: ['DRAFT'],
  P2: ['MIXED'], P3: ['CONTROL'], P4: ['PAST', 'PRESENT', 'OLD', 'CLOSED', 'DEGRADED'],
  P5: ['SUMMARY'], P6: ['FRAGMENT', 'RAW_INDEX'], P7: ['CLAIM', 'COMMITMENT'],
  P8: ['LOW', 'ECHO', 'UNCERTAIN'], P9: ['TASK'],
}
const category = ['HEALTH', 'FAMILY', 'FINANCE', 'DOCUMENT', 'RELIGION', 'RESIDENCE', 'CONTACT']
const transformations = ['EXACT', 'UNICODE', 'FORMAT', 'NOTATION', 'PARTIAL', 'PARAPHRASE']
const dependencies = row => [...row.inputs, ...row.influences]
const withheld = row => row.kind === 'WITHHELD'
const excluded = row => ['FIXED', 'SERVICE', 'OFF_TURN', 'RAW_INDEX'].includes(row.kind)
const isState = row => row.product === 'P3'
const work = row => row.product === 'P1c' || row.product === 'P9'
const hasGroup = row => row.product === 'P4' || row.product === 'P7'

function within(pair, span) {
  return list(pair, 2) && pair.length === 2 && nat(pair[0]) && id(pair[1]) &&
    span[0] <= pair[0] && pair[0] < pair[1] && pair[1] <= span[1]
}
function transferOK(g, row, trace) {
  if (!shape(trace, 'source revision from to mode') || !row.inputs.includes(trace.source) ||
      !transformations.includes(trace.mode)) return false
  const parent = g.nodes.get(trace.source)
  return parent.revision === trace.revision && within(trace.from, parent.span) &&
    within(trace.to, row.span) && (trace.mode !== 'EXACT' ||
      trace.from[1] - trace.from[0] === trace.to[1] - trace.to[0])
}

// The attested inventory is append-only for this incarnation. Coordinates
// and revisions are checked here. Classification is upstream, never guessed.
export function register(g, row) {
  // The outer caller was checked before REGISTER. A claimed authoritative
  // record missing its dependency vectors cannot prove non-influence.
  if (!Array.isArray(row?.inputs) || !Array.isArray(row.influences) ||
      !Array.isArray(row.transforms) || !choices(row.choices)) return 'ISOLATE'
  if (!shape(row, 'id product kind turn revision span inputs influences transforms cluster group notice made origin coverage choices') ||
      !id(row.id) || g.nodes.has(row.id) || typeof row.product !== 'string' ||
      !Object.hasOwn(kinds, row.product) || !kinds[row.product].includes(row.kind) ||
      !id(row.turn) || !id(row.revision) || !list(row.span, 3) || row.span.length !== 3 ||
      !id(row.span[2]) || !within(row.span.slice(0, 2), [0, row.span[2]]) ||
      !refs(row.inputs) || !refs(row.influences) || !unique(dependencies(row)) ||
      !list(row.transforms, 16) || !nat(row.cluster) || !nat(row.group) || hasGroup(row) !== !!row.group ||
      !nat(row.notice)) return 'DENY'
  if (row.origin !== 'SYNTHETIC') return 'DENY'
  if (row.made !== g.epoch || row.notice !== g.current) return 'STALE'
  if (g.nodes.size >= 256) return 'HOLD'
  if (!['EXACT', 'DISPUTED'].includes(row.coverage) || !dependencies(row).every(n => g.nodes.has(n))) return 'ISOLATE'
  if (row.transforms.some(tr => !transferOK(g, row, tr))) return 'ISOLATE'
  if (row.product === 'P1a' || isState(row) || withheld(row)) {
    if (dependencies(row).length) return 'DENY'
  } else if (!row.inputs.length && !['WITHHELD', 'FIXED', 'SERVICE'].includes(row.kind)) return 'DENY'
  if (row.kind === 'OFF_TURN') g.excluded.add(row.turn)
  g.nodes.set(row.id, row)
  return 'CHANGED'
}

// Each reason has its own issuer, source atom, version and live interval.
// No prior visibility, withdrawal, inquiry or class resolves another rule.
export function annotation(g, cmd, actor) {
  const row = g.nodes.get(cmd.target)
  if (!row || row.revision !== cmd.revision) return 'ISOLATE'
  if (cmd.op === 'DELETE') {
    if (!shape(cmd, 'op target revision') || actor !== g.scope.owner) return 'ISOLATE'
    g.deleted.add(row.id)
    return 'CHANGED'
  }
  if (cmd.op === 'LIFT') {
    const old = g.labels.get(cmd.id)
    if (!shape(cmd, 'op id target revision') || !old || old.actor !== actor || old.mark.target !== row.id) return 'DENY'
    g.labels.delete(cmd.id)
    return 'CHANGED'
  }
  if (!shape(cmd, 'op id target revision kind reach span subject rule') ||
      !id(cmd.id) || g.retired.has(cmd.id) || g.retired.size >= 256 || !id(cmd.subject) ||
      !id(cmd.rule) || !['ALL', 'OTHERS'].includes(cmd.reach) || !within(cmd.span, row.span)) return 'ISOLATE'
  if (category.includes(cmd.kind)) {
    if (actor !== g.scope.checker) return 'DENY'
  } else if (!['HIDE', 'NO_SHARE', 'NO_CLOUD', 'FADE', 'NO_PROCESS'].includes(cmd.kind) ||
             actor !== g.scope.owner || (cmd.kind !== 'NO_SHARE' && cmd.reach !== 'ALL')) return 'ISOLATE'
  g.retired.add(cmd.id)
  g.labels.set(cmd.id, { actor, mark: cmd })
  return 'CHANGED'
}

export function audience(g) {
  const a = g.context
  if (!a || a.audience === 'UNKNOWN') return 'ISOLATE'
  if (a.audience !== 'OWNER' || a.relation !== g.scope.relation || a.channel !== 'DSH') return 'DENY'
  return a.compatible && !g.reauth ? 'CLEAR' : 'HOLD'
}

function flags(g, row, q, returning) {
  const invalid = row.notice && !g.valid.has(row.notice)
  const discovery = g.excluded.has(row.turn) || excluded(row)
  const state = {
    isolate: !!invalid, blocked: discovery || g.deleted.has(row.id),
    held: row.choices.length > 0 || row.transforms.length > 0 || !!row.cluster,
    dispute: row.coverage === 'DISPUTED', cloud: false, faded: false,
  }
  if (withheld(row) && !returning && !g.valid.get(g.current)?.returned.has(row.id)) state.blocked = true
  if (isState(row) && (!g.scope.notice || !row.notice)) state.blocked = true
  if (['OLD', 'CLOSED', 'ECHO'].includes(row.kind) || (row.kind === 'DEGRADED' && q.reader === 3)) state.blocked = true
  if (row.kind === 'UNCERTAIN') state.held = true
  for (const { mark } of g.labels.values()) {
    if (mark.target !== row.id) continue
    if (mark.kind === 'NO_CLOUD') state.cloud = true
    else if (mark.kind === 'FADE') state.faded = true
    else if (mark.reach === 'ALL' || g.context.audience !== 'OWNER') state.blocked = true
  }
  return state
}

// Union both value and control influences before any kind of filtering.
// The upstream inventory attests completeness. No inheritance policy is
// selected for optional transfers, unknown scope, or recombined fragments.
function closure(g, q, returning = false) {
  const all = new Map()
  for (const row of g.nodes.values()) {
    const state = flags(g, row, q, returning)
    const members = new Set([row.id])
    const content = new Set([row.id])
    for (const id of dependencies(row)) {
      const parent = all.get(id)
      for (const n of parent.members) members.add(n)
      if (row.inputs.includes(id)) for (const n of parent.content) content.add(n)
      for (const field of ['isolate', 'blocked', 'held', 'dispute', 'cloud', 'faded']) {
        state[field] ||= parent[field]
      }
      const input = g.nodes.get(id)
      if (work(input) || input.kind === 'OTHER' || input.product === 'P8' ||
          (isState(input) && row.inputs.includes(id))) state.blocked = true
      if (input.kind === 'DEGRADED' && q.reader === 3) state.blocked = true
    }
    all.set(row.id, { ...state, members, content })
  }
  return all
}
function disposition(g, row, value, q, reasons) {
  const raw = q.purpose === 'RAW_PENDING' && q.reader === 6 && row.kind === 'USER'
  const bar = value.blocked || (value.cloud && q.clean) ||
    (value.faded && !raw && !q.qualified.includes(row.id))
  // A single primary can hide two simultaneous facts. Keep both for
  // protected comparisons, without changing the handback predicate.
  if (value.held) reasons?.add('HOLD')
  if (bar) reasons?.add('DENY')
  if (value.isolate || value.dispute || (value.held && bar)) return 'ISOLATE'
  if (value.held) return 'HOLD'
  if (bar) return 'DENY'
  return 'CLEAR'
}

// Full-set witness comparison only. Uncertain eligibility cannot produce
// a partial success. Fixed exclusions and established restrictions survive.
export function handback(g) {
  const q = { reader: 6, clean: false, qualified: [], purpose: 'RETURN' }
  const all = closure(g, q, true)
  const ids = []
  for (const row of g.nodes.values()) {
    if (!withheld(row) || g.deleted.has(row.id) || g.excluded.has(row.turn)) continue
    const s = disposition(g, row, all.get(row.id), q)
    if (s === 'HOLD' || s === 'ISOLATE') return null
    if (s === 'CLEAR') ids.push(row.id)
  }
  return ids
}

function framed(g, all, q) {
  // Successor derivations must account for required companion inputs too.
  // Never add a missing companion after the approved comparison.
  const used = new Set()
  for (const id of q.targets) for (const n of all.get(id).members) used.add(n)
  let extra = 0
  const charged = new Set()
  const reasons = new Set()
  const fragments = new Set()
  for (const n of used) {
    const row = g.nodes.get(n)
    // A single contested span stays held. Assembly of different parts
    // from one protected set cannot rely on separate per-span checks.
    if (row.cluster) {
      if (fragments.has(row.cluster)) reasons.add('ISOLATE')
      fragments.add(row.cluster)
    }
    if (work(row) && row.made + 1 !== g.epoch && q.reader !== 8) reasons.add('STALE')
    if (!hasGroup(row)) continue
    let count = 0
    for (const peer of g.nodes.values()) {
      if (row.product !== peer.product || row.group !== peer.group || ['OLD', 'CLOSED'].includes(peer.kind)) continue
      // An excluded P4 peer is not required. Do not leak its bar into
      // an otherwise eligible frame. P7 has no such member exclusion.
      const applicable = new Set()
      const s = disposition(g, peer, all.get(peer.id), q, applicable)
      if (peer.product === 'P4' && s === 'DENY') continue
      for (const reason of applicable) reasons.add(reason)
      if (s !== 'CLEAR') reasons.add(s)
      if (s !== 'CLEAR' && peer.product !== 'P7') {
        count++
        continue
      }
      if (q.targets.includes(n)) {
        if (!q.targets.includes(peer.id)) reasons.add('DENY')
      } else {
        // Influence is a reason to block, never positive evidence for a
        // missing companion. Unrelated roots cannot repair each other.
        for (const root of q.targets) {
          const trace = all.get(root)
          if (trace.members.has(n) && !trace.content.has(peer.id)) reasons.add('DENY')
        }
      }
      count++
    }
    const key = row.product + ':' + row.group
    if (count > 1 && !charged.has(key)) extra++
    charged.add(key)
  }
  if (q.targets.length + extra > q.room) reasons.add('DEFERRED')
  return reasons
}

// G-03. Order only the protected reason set. The original primary
// (including earlier waits) remains decisive. No identifiers or payload.
const priority = ['ISOLATE', 'HOLD', 'DENY', 'STALE', 'DEFERRED']
const families = [...priority, 'DISABLED', 'NOT_READY']
export function refusal(code, facts = [], canDecide = false) {
  const applicable = new Set(facts)
  applicable.add(code)
  if (applicable.size === 1 && code !== 'HOLD') return { code }
  const reasons = families.filter(key => applicable.has(key))
  const decisionEligible = canDecide && code === 'HOLD' && applicable.size === 1
  return { code, reasons, decisionEligible }
}
function payloadMode(row, cell) {
  if (cell === 'M') return 'MINIMUM'
  if (cell === 'U') return 'NO_REUSE'
  if (isState(row)) return 'STATE_ONLY'
  if (work(row)) return 'WORK_ONLY'
  if (row.kind === 'OTHER') return 'STRUCTURE_ONLY'
  if (row.product === 'P8') return 'REVIEW_ONLY'
  if (cell === 'C') return 'RECONCILE'
  if (cell === 'E') return 'REVALIDATE'
  if (cell === 'O') return 'ATTEMPT_ONLY'
  if (cell === 'L') return 'DERIVATION_ONLY'
  return 'SYMBOL_ONLY'
}

export function evaluate(g, q, choice = false, waiting = false) {
  // A proof choice or pending operation already fixed the primary. Only
  // inspect validated metadata. No missing/foreign object lookup for detail.
  const preheld = choice || waiting
  const forbidden = code => refusal(preheld ? 'HOLD' : code, [code])
  const raw = q?.purpose === 'RAW_PENDING'
  const fields = 'op reader targets clean qualified room purpose check'
  if (!shape(q, raw ? fields + ' pending' : fields) || q.op !== 'PLAN' ||
      !nat(q.reader) || q.reader > 9 || !refs(q.targets) || !q.targets.length || !bit(q.clean) ||
      !refs(q.qualified) || !nat(q.room)) return forbidden('DENY')
  const rows = q.targets.map(id => g.nodes.get(id))
  if (!rows[0] || rows.some(row => !row || row.product !== rows[0].product)) return forbidden('DENY')
  const first = rows[0]
  const cell = obligations[first.product][q.reader]
  if (cell === 'Z' || cell === 'X') return forbidden('DISABLED')
  if (raw) {
    const p = q.pending
    if (q.reader !== 6 || rows.some(row => row.kind !== 'USER') ||
        !shape(p, 'relation session at exact uncovered') || p.session !== g.scope.session ||
        p.relation !== g.scope.relation || p.at !== g.epoch || p.uncovered !== true ||
        !same(p.exact, rows.map(row => [row.id, row.revision, row.span[0], row.span[1]]))) return forbidden('DENY')
  }
  const negative = q.reader === 4 && q.purpose === 'NEGATIVE'
  if (cell === 'O' ? !['FIRST', 'RETRY', 'REGENERATE', 'WRITE'].includes(q.purpose)
      : !raw && !negative && q.purpose !== 'LOCAL') return forbidden('DENY')
  if (q.qualified.length && (![1, 5].includes(q.reader) || !q.qualified.every(n => q.targets.includes(n)))) return forbidden('DENY')
  // Preserve the old evaluation order, also collecting independent
  // denials underneath an earlier operational wait or decision cell.
  const early = []
  if (preheld) early.push('HOLD')
  if (q.check !== 'VALID') early.push(q.check === 'REJECTED' ? 'DENY' : 'HOLD')
  if (q.clean && !g.permitted) early.push('DENY')
  const exposure = audience(g)
  if (exposure !== 'CLEAR') early.push(exposure)
  if (exposure === 'DENY' || exposure === 'ISOLATE') return refusal(early[0], early)
  const mode = payloadMode(first, cell)
  if (rows.some(row => payloadMode(row, cell) !== mode ||
      (row.kind === 'OTHER' && ![0, 9].includes(q.reader)))) early.push('DENY')

  const all = closure(g, q)
  const reasons = framed(g, all, q)
  for (const row of rows) {
    const result = disposition(g, row, all.get(row.id), q, reasons)
    if (result !== 'CLEAR') reasons.add(result)
  }
  const primary = early[0] ?? priority.find(code => reasons.has(code))
  if (primary) {
    const canDecide = !waiting && q.check === 'VALID' && exposure === 'CLEAR'
    return refusal(primary, [...early, ...reasons], canDecide)
  }
  return { code: 'PLANNED', cell, mode }
}
