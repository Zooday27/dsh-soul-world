import { requireWorld } from '../phase2/ledger.js'
import { authorize } from '../phase2/policy.js'
import { journalAppender, journalHeads, stageJournal } from '../phase3/journal.js'
import { dateAt, rhythm } from './calendar.js'

const visible = r => !r.flags.hidden && !r.flags.faded && !r.flags.lost
export const internal = r => /^p3:p4-(?:clock|baseline|service|proposal|snapshot):/.test(r.origin)
export const running = view => Array.from(view.rows.values()).some(r => r.origin?.startsWith('p3:p4-baseline:') && visible(r))

// Generic get/recall never receives these bodies. Phase 4 can project
// supported types only; each row inherits the same Phase 2 restriction DAG.
export function collect(view) {
  const records = []
  for (const r of view.rows.values()) {
    if (!r.social || !visible(r) ||
        !(r.origin.startsWith('p3:p4-') || r.origin.startsWith('p3:life:'))) continue
    const item = JSON.parse(r.body)
    records.push({ ...item, id: r.id, at: r.created, noCloud: r.flags.tainted })
  }
  return records
}

export function batchFor(view, social, validate, staged = []) {
  const records = collect(view)
  const heads = new Map()
  const append = journalAppender(view, staged, social)
  const cfg = records.find(r => r.type === 'p4-baseline')
  const at = id => view.rows.get(id) ?? staged[id - view.rows.size - 1]
  let latest
  // Never clip an evidence set. Optional reflections may omit a whole
  // contribution if the complete DAG would exceed the v2 admission limit.
  function fits(ids) {
    const seen = new Set([1, ...ids])
    for (const id of seen) {
      if (seen.size > 120) return false
      const row = at(id)
      requireWorld(row && (!row.flags || visible(row)), 'DENIED')
      for (const n of [...row.inputs, ...row.controls]) seen.add(n)
    }
    return true
  }
  function add(type, fields, instant, parents = [], local = false) {
    const item = { ...fields, type: 'p4-' + type }
    const id = append(item, instant, [1, ...parents], null, local)
    const entry = { ...item, id, at: instant }
    records.push(entry)
    return entry
  }
  function experience(instant, fields, mode) {
    const { text, inputs, ...details } = fields
    if (details.plan) {
      validate(details.plan.text)
      validate(details.plan.reason)
    }
    if (details.work) validate(details.work.piece)
    const source = { actor: 'life', text, created: instant, inputs: [cfg.id, ...inputs],
      details: { ...details, mode, provenance: 'personal-experience', date: dateAt(instant, cfg) } }
    latest ??= journalHeads(view)
    const id = stageJournal(view, staged, [source], social, validate, null, latest)
    const entry = { type: 'life', text, id, at: instant, ...source.details }
    records.push(entry)
    return entry
  }
  return { view, cfg, staged, records, heads, add, experience, validate, fits }
}

// No control fields, hidden-text ranking or raw mood values. The existing
// perspective accumulator budgets whole lineages and repeats authorization
// at dispatch and commit. Nothing here can send, write or start a tick.
export function lifeContext(view, now, take, index) {
  const records = collect(view)
  const cfg = records.find(r => r.type === 'p4-baseline')
  if (!cfg) return
  if (!cfg.noCloud) {
    const { activity } = rhythm(now, cfg)
    take(cfg, '这个时间我通常会' + activity + '。')
  }
  const allowed = r => r.at <= now && !r.noCloud && !r.priorOnly
  const recent = records.findLast(r => r.type === 'life' && allowed(r))
  if (recent) take(recent, '最近的一件事：' + recent.text +
    (recent.plan ? ' 接下来我想' + recent.plan.text + '。' : ''))
  const piece = records.findLast(r => r.work && allowed(r))
  if (piece && piece !== recent) take(piece, '我给' + piece.work.title + '写的一句：' + piece.work.piece)
  const thought = records.findLast(r => r.type === 'p4-insight' && allowed(r))
  if (thought) take(thought, '我写下的感想：' + thought.text)
  const active = activeTraits(records, index).filter(allowed)
  for (const row of active.slice(-3)) take(row, '慢慢发现，' + (['relationship','view','reinterpretation'].includes(row.facet) ? '' : '我开始') +
    row.value.replace(/。$/, '') + '。')
}

export function activeTraits(records, index) {
  // A stale but once-valid pointer cannot select a previous personality.
  const latest = new Map()
  for (const row of records) if (row.type === 'p4-snapshot') latest.set(row.facet, row)
  return [...latest.values()].filter(r => index.get(r.facet) === r.id).sort((a,b) => a.id - b.id)
}

export function readItems(view, rows) {
  for (const r of rows) authorize(view, r.id, { historical: true })
  return rows
}
