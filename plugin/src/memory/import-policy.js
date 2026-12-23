/**
 * G1-D synthetic comparator. Exact wire snapshots only. Numeric references
 * stand for independently protected revisions and signed evidence, never text.
 * Private to the disconnected import model. No inference from archive content.
 */

export const readers = ['SESSION', 'EXTRACT', 'INDEX', 'CACHE', 'JOB', 'REPORT', 'DRAFT', 'BASELINE']
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export const nat = v => Number.isSafeInteger(v) && v >= 0 && v <= 100000000
export const id = v => nat(v) && v > 0
const bit = v => typeof v === 'boolean'
const list = (a, n) => Array.isArray(a) && a.length <= n
const distinct = a => new Set(a).size === a.length
const ids = a => a.every(id)
const categories = ['FACT', 'ORDINARY', 'CORE', 'USER', 'STYLE', 'EMOTION', 'RELATION']
const local = ['SESSION', 'EXTRACT', 'INDEX']

// Canonical compact input rejects repeated keys, non-finite numbers and
// object capabilities. Field order is part of the protected wire binding.
export function decode(wire) {
  if (typeof wire !== 'string' || wire.length > 1048576) return null
  try {
    const v = JSON.parse(wire)
    return JSON.stringify(v) === wire ? v : null
  } catch {
    return null
  }
}

export function shape(o, keys) {
  return !!o && typeof o === 'object' && !Array.isArray(o) &&
    same(Object.keys(o), keys.split(' '))
}

export function validScope(s) {
  return shape(s, 'batch report actor role relation store branch generation owner lease policy frontier classifier admission parser adapter adapterVersion expires mode strategy origin purpose startup') &&
    ids([s.batch, s.report, s.actor, s.role, s.relation, s.store, s.branch, s.generation,
      s.owner, s.lease, s.policy, s.frontier, s.classifier, s.admission, s.parser, s.adapterVersion, s.expires]) &&
    distinct([s.actor, s.role, s.owner]) && s.generation < 100000000 &&
    ['SWIF', 'DSH'].includes(s.adapter) && ['STAGED', 'BOUNDED'].includes(s.strategy) &&
    ['INITIAL', 'SUPPLEMENT'].includes(s.mode) && s.origin === 'SYNTHETIC' && s.purpose === 'LOCAL_HISTORY' &&
    ['CURRENT', 'EMPTY', 'VERIFIED_MIGRATION'].includes(s.startup)
}

// Projection only. Neither switch, I6, notice, historical handback nor
// output checking runs here. An ineffective notice includes C-19 reversal.
export function switchBoundary(enable42, enable43, effective, eligible, i6) {
  if (![enable42, enable43, effective, eligible, i6].every(bit)) return 'ISOLATE'
  const valid = enable42 && effective
  return Object.freeze({
    classification: 'REQUIRED', history: valid && eligible && i6 ? 'REVIEW_ONLY' : 'WITHHELD',
    expandedCheck: enable43 && !valid, activated: false,
  })
}

function timeOK(t) {
  return t === null || (list(t, 3) && t.length === 3 && nat(t[0]) &&
    ['SECOND', 'MINUTE', 'DAY'].includes(t[1]) && Number.isInteger(t[2]) && Math.abs(t[2]) <= 840)
}

function eventOK(e) {
  if (!shape(e, 'space key revision previous local seq turn speaker type time gap protectedId map redaction widths spans') ||
      !ids([e.space, e.key, e.revision, e.local, e.seq, e.turn, e.protectedId, e.map]) ||
      !nat(e.previous) || e.redaction !== 'VERIFIED' || !bit(e.gap) || !timeOK(e.time) ||
      !['OWNER', 'ROLE', 'SERVICE', 'MANAGEMENT', 'UNKNOWN'].includes(e.speaker) ||
      !['CHAT', 'PREEXISTING_PROFILE', 'SERVICE', 'J05', 'PLATFORM', 'CONTROL', 'LEGACY', 'UNKNOWN'].includes(e.type) ||
      !list(e.widths, 128) || !e.widths.length || !list(e.spans, 32) || !e.spans.length) return false

  // UTF-8 scalar widths and cuts are authenticated segmentation facts.
  // Exhaustive partition, including the protected holes. No slicing by guess.
  const cuts = new Set()
  let length = 0
  for (const w of e.widths) {
    if (!id(w) || w > 4) return false
    length += w
    cuts.add(length)
  }
  let next = 0
  for (const a of e.spans) {
    if (!shape(a, 'start end kind quote readers noCloud') || !id(a.quote) || !bit(a.noCloud) ||
        !['ELIGIBLE', 'PERMANENT', 'REDACTED', 'PENDING', 'SELF', 'ATTRIBUTION'].includes(a.kind) ||
        !list(a.readers, 3) || !distinct(a.readers) || !a.readers.every(k => local.includes(k)) ||
        a.start !== next || !cuts.has(a.end) || a.start >= a.end) return false
    next = a.end
  }
  return next === length
}

function inventory(b) {
  if (!list(b.archive, 384) || !b.archive.length || !list(b.known, 384) || !nat(b.high) ||
      !list(b.erased, 384) || !b.erased.every(x => list(x, 2) && x.length === 2 && ids(x)) ||
      b.originCheck !== 'INDEPENDENT') return null
  const last = new Map()
  const prior = new Map()
  const used = new Set()
  const maps = new Set()
  const blocked = new Set()
  const erased = new Set(b.erased.map(x => x.join(':')))
  const selected = []
  let top = 0
  let aliases = 0
  for (const [live, events] of [[false, b.known], [true, b.archive]]) {
    if (live) top = b.high
    for (const e of events) {
      if (!eventOK(e)) return null
      const key = e.space + ':' + e.key
      const identity = key + ':' + e.revision
      if (erased.has(key)) return null
      if (prior.has(identity)) {
        if (!live || !same(prior.get(identity), e)) return null
        aliases++
        continue
      }
      const old = last.get(key)
      if (e.seq <= top || (!live && e.seq > b.high) || used.has(e.local) || maps.has(e.map) ||
          e.previous !== (old?.revision ?? 0) || e.revision <= e.previous ||
          (!old && e.revision !== 1) ||
          (old && (old.turn !== e.turn || old.speaker !== e.speaker))) return null
      if (live && e.seq > top + 1 && !e.gap) return null
      if (e.type === 'J05' || e.type === 'SERVICE' || e.speaker === 'SERVICE') blocked.add(e.space + ':' + e.turn)
      top = e.seq
      prior.set(identity, e)
      last.set(key, e)
      used.add(e.local)
      maps.add(e.map)
      if (live) selected.push(e)
    }
  }
  // Only the latest revision can contribute. Supersession never changes
  // a prior protected coordinate. Publication is conditional on old views
  // already being lawful and all predecessor readers being fenced.
  return { selected, last, blocked, aliases }
}

function classify(e, span, excluded) {
  if (excluded || ['SERVICE', 'MANAGEMENT'].includes(e.speaker) ||
      ['J05', 'PLATFORM', 'CONTROL', 'SERVICE'].includes(e.type) ||
      ['PERMANENT', 'REDACTED'].includes(span.kind)) return 'rejected'
  if (!['CHAT', 'PREEXISTING_PROFILE'].includes(e.type) || e.speaker === 'UNKNOWN' || span.kind === 'PENDING') return 'pending'
  if (span.kind !== 'ELIGIBLE') return 'withheld'
  return span.readers.length ? 'admitted' : 'rejected'
}

function project(s, records, report, manifest) {
  const admitted = new Map()
  for (const e of records.selected) {
    const superseded = records.last.get(e.space + ':' + e.key) !== e
    const excluded = records.blocked.has(e.space + ':' + e.turn) || superseded
    if (e.gap) report.gaps++
    if (e.time === null) report.undated++
    let emitted = false
    for (const [i, a] of e.spans.entries()) {
      const outcome = classify(e, a, excluded)
      report[outcome]++
      report.noCloud ||= a.noCloud
      if (outcome !== 'admitted') continue
      if (!emitted) manifest.sources.push([e.local, e.seq, e.protectedId, e.map, e.spans.some(span => span.noCloud)])
      emitted = true
      for (const reader of a.readers) {
        manifest.coverage.push([reader, s.branch, s.generation + 1, e.local, i, a.start, a.end, a.noCloud])
      }
      if (!a.readers.includes('EXTRACT')) continue
      admitted.set(e.local + ':' + i, { e, a })
      manifest.units.push(['EVIDENCE', e.local, i, a.start, a.end, a.quote, e.speaker, a.noCloud])
      manifest.timeline.push([e.local, i, e.speaker, e.time, a.noCloud])
    }
  }
  return admitted
}

function origin(row, admitted) {
  if (!list(row.at, 2) || row.at.length !== 2 || !id(row.at[0]) || !nat(row.at[1])) return null
  return admitted.get(row.at.join(':'))
}

function contributions(s, rows, admitted, manifest) {
  const used = new Set()
  if (!list(rows, 384)) return false
  for (const row of rows) {
    if (!shape(row, 'dest at id value version signer checked') || !['MEMORY', 'THEN'].includes(row.dest) ||
        !ids([row.id, row.value]) || used.has(row.id) || row.version !== 0 ||
        row.signer !== s.role || row.checked !== true) return false
    const source = origin(row, admitted)
    if (!source || (row.dest === 'THEN' && (source.e.type !== 'CHAT' || source.e.time === null || source.e.speaker !== 'ROLE'))) return false
    used.add(row.id)
    manifest.units.push([row.dest, ...row.at, row.id, row.value, row.version, row.signer, source.a.noCloud])
  }
  return true
}

// Thresholds are inherited comparison predicates, not activation decisions.
// Only independently credited originals participate. Repeated evidence never
// promotes a prior, and an explicit absence is distinct from an empty record.
function threshold(key, group, counter) {
  const diverse = prop => new Set(group.map(row => row[prop]).filter(Boolean)).size >= 2
  const history = group.filter(row => row.kind !== 'PROFILE')
  const varied = diverse('period') && diverse('context')
  switch (key) {
    case 'FACT': return group.length >= 2 && history.length > 0
    case 'ORDINARY': return history.length >= 3 && varied
    case 'CORE': return history.length >= 5 && varied && counter
    case 'USER': return diverse('period') && diverse('kind')
    case 'STYLE': return history.length >= 300 && diverse('period')
    default: return false
  }
}

function assess(f, admitted) {
  if (!shape(f, 'key version existing value low bounds counter review derivation samples') ||
      !categories.includes(f.key) || !nat(f.version) || !nat(f.existing) || !id(f.value) ||
      !bit(f.low) || !nat(f.bounds) || !bit(f.counter) || !id(f.derivation) ||
      !['VERIFIED', 'PENDING'].includes(f.review) || !list(f.samples, 384)) return null
  const direct = []
  const events = new Map()
  const groups = new Map()
  const signs = new Set()
  let dispute = false
  let ambiguous = false
  let tainted = false
  for (const row of f.samples) {
    if (!shape(row, 'at quote speaker family period context kind link side checked') ||
        !ids([row.family, row.period, row.context]) || row.checked !== true ||
        !['DIALOGUE', 'OBSERVATION', 'PROFILE'].includes(row.kind) ||
        !['DIRECT', 'ECHO', 'SUMMARY', 'DISPUTED'].includes(row.link) ||
        !['FOR', 'ABSENT', 'AGAINST', 'AMBIGUOUS'].includes(row.side)) return null
    const source = origin(row, admitted)
    if (!source || source.a.quote !== row.quote || source.e.speaker !== row.speaker ||
        (row.kind === 'PROFILE') !== (source.e.type === 'PREEXISTING_PROFILE')) return null
    if (f.key === 'STYLE' && (row.speaker !== 'ROLE' || source.e.type !== 'CHAT')) return null
    tainted ||= source.a.noCloud
    if (row.link === 'ECHO' || row.link === 'SUMMARY') continue
    if (row.link === 'DISPUTED' || source.e.time === null) {
      dispute = true
      continue
    }
    if (row.side === 'AMBIGUOUS') ambiguous = true
    else signs.add(row.side)
    // Collapse repeats of a proven family. Do not pick a convenient
    // period or context when two direct descriptions disagree.
    const seen = groups.get(row.family)
    const previous = events.get(source.e.local)
    if (previous && previous !== row.family) dispute = true
    events.set(source.e.local, row.family)
    if (seen) {
      if (seen.kind !== row.kind) dispute = true
      if (seen.period !== row.period || seen.context !== row.context) {
        seen.period = 0
        seen.context = 0
      }
      continue
    }
    const credited = { ...row }
    groups.set(row.family, credited)
    direct.push(credited)
  }

  const thenOnly = ['EMOTION', 'RELATION'].includes(f.key)
  const absent = signs.has('ABSENT') && signs.size === 1
  const conflict = signs.size > 1
  const qualified = direct.filter(row => row.kind !== 'PROFILE' || f.key === 'FACT')
  const profileOnly = direct.length > 0 && direct.every(row => row.kind === 'PROFILE')
  let status = 'UNKNOWN'
  let reason = f.samples.length ? 'INSUFFICIENT' : 'NO_EVIDENCE'
  if (conflict) {
    status = 'CONFLICT'
    reason = 'UC-19'
  } else if (dispute || ambiguous) {
    status = 'AMBIGUOUS'
    reason = dispute ? 'UC-21' : 'ALTERNATIVES'
  } else if (f.review === 'PENDING') reason = 'UNCONFIRMED'
  else if (signs.size === 1 && signs.has('AGAINST')) reason = 'OPPOSED'
  else if (thenOnly) reason = 'HISTORY_ONLY'
  else if (profileOnly) reason = 'UC-17'
  else if (direct.length && (absent || signs.has('FOR'))) {
    if (threshold(f.key, qualified, f.counter)) {
      status = 'ESTABLISHED'
      reason = 'COMPARISON'
    } else if (f.key === 'CORE') reason = 'UC-20'
    else if (f.low && f.bounds && f.key !== 'STYLE') {
      status = 'POSSIBLE_LOW'
      reason = 'REVIEW_ONLY'
    }
  }
  return { key: f.key, status, reason, absent, groups: direct.length, noCloud: tainted }
}

export function proposal(s, b) {
  if (!shape(b, 'archive high known erased fields originCheck contributions') ||
      !list(b.fields, categories.length)) return null
  const records = inventory(b)
  if (!records || (s.startup === 'EMPTY' && (b.known.length || b.high || b.erased.length ||
      b.fields.some(field => field?.existing !== 0)))) return null
  const manifest = { sources: [], units: [], timeline: [], coverage: [], fill: [] }
  const report = {
    admitted: 0, rejected: 0, pending: 0, withheld: 0, aliases: records.aliases, gaps: 0,
    undated: 0, noCloud: false, fields: [],
  }
  const admitted = project(s, records, report, manifest)
  if (!contributions(s, b.contributions, admitted, manifest)) return null
  const before = []
  let conflict = false
  for (const f of b.fields) {
    const row = assess(f, admitted)
    if (!row || report.fields.some(x => x.key === row.key)) return null
    report.fields.push(row)
    before.push([f.key, f.version, f.existing])
    if (s.mode === 'INITIAL' && row.status === 'ESTABLISHED' &&
        ['FACT', 'ORDINARY', 'STYLE'].includes(f.key)) {
      if (f.existing) {
        conflict ||= row.absent || f.existing !== f.value
        continue
      }
      manifest.fill.push([f.key, f.version, f.value, row.absent ? 'ABSENT' : 'AFFIRMED', row.noCloud])
    }
  }
  return { declaration: { scope: s, basis: b, manifest }, before, report, conflict }
}
