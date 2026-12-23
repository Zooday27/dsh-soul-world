import { requireWorld } from '../phase2/ledger.js'
import { checkNarrative } from '../phase2/safety.js'
import { authorize, validId } from '../phase2/policy.js'
import { categories, emotions, interpret, recoverEmotion, voice } from './interpret.js'

const allowedTime = n => Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000
const types = ['emotion', 'relation', 'dispute', 'shared', 'commitment', 'life']
const key = (type, field = '') => type + ':' + field
const series = item => item.type === 'shared' || item.type === 'life' ? null :
  key(item.type, item.type === 'commitment' ? item.by + ':' + item.subject : item.name ?? item.facet)

const stagedJournal = new WeakSet()
export const isJournalRow = row => stagedJournal.has(row)

// Render only the supported evidence, never the journal JSON, numerics,
// migration boundaries or control metadata to a local cognition writer.
export function journalEvidence(row) {
  const item = JSON.parse(row.body)
  const body = { life: item.text, 'p4-insight': item.text, shared: item.subject, relation: item.value,
    emotion: item.reason, dispute: item.reason, commitment: item.subject }[item.type]
  requireWorld(typeof body === 'string' && body.length, 'WRITER_SOURCE')
  return item.priorOnly ? '那时的记录：' + body : body
}

// Persistence uses separate immutable rows per observation and per
// interpretation. Bodies (including every semantic field) are erasable.
// Only a structural prefix + allocation number remain on a tombstone.
function entries(view, { history = false, cloud = false } = {}) {
  const rows = []
  const heads = new Map()
  for (const r of view.rows.values()) {
    if (!r.social || /^p3:p[45]-/.test(r.origin) || (!history && !r.current) || r.flags.hidden || r.flags.faded ||
        r.flags.lost) continue
    const item = JSON.parse(r.body)
    const entry = { ...item, id: r.id, at: r.created, current: r.current && !item.priorOnly, noCloud: r.flags.tainted }
    // A new observation can start while an older one is faded. Lifting
    // that fade must not promote the older head over the later observation.
    // Distinct promises with the same subject have their own lifecycles.
    const k = series(item)
    if (k && entry.current && item.type !== 'commitment') {
      const previous = heads.get(k)
      if (previous) previous.current = false
      heads.set(k, entry)
    }
    rows.push(entry)
  }
  return rows.filter(e => (history || e.current || e.priorOnly) && (!cloud || !e.noCloud))
}

export function socialConfig({ clock = Date.now, extraEmotions = [] }) {
  requireWorld(typeof clock === 'function' && Array.isArray(extraEmotions) && extraEmotions.length <= 32 &&
    extraEmotions.every(x => typeof x === 'string' && /^[\p{L}]{1,12}$/u.test(x)), 'OPTIONS')
  const names = new Set([...emotions, ...extraEmotions])
  for (const name of names) checkNarrative(name)
  function now() {
    const n = clock()
    requireWorld(allowedTime(n), 'CLOCK')
    return n
  }
  return { names, now }
}

export function journalHeads(view) {
  const latest = new Map()
  for (const e of entries(view)) {
    const thread = series(e)
    if (thread && !e.priorOnly) latest.set(thread, e)
  }
  return latest
}

// Stage in the same M transaction as the source(s). In-batch parents are
// older IDs in this exact append. The ledger witnesses all of them together.
export function journalAppender(view, staged, config) {
  const at = id => view.rows.get(id) ?? staged[id - view.rows.size - 1]
  return function append(item, created, ids, prior, noCloud = false) {
    const id = view.rows.size + staged.length + 1
    const inputs = [...new Set(ids)]
    const closure = new Set(inputs)
    for (const n of closure) {
      const r = at(n)
      requireWorld(r && n < id && closure.size < 128, 'LINEAGE_LIMIT')
      for (const parent of [...r.inputs, ...r.controls]) closure.add(parent)
    }
    const text = JSON.stringify(item)
    requireWorld(validId(id) && text.length <= 8192, 'INPUT')
    const thread = prior ? at(prior.id).thread : id
    const material = inputs.reduce((bits, n) => bits | (at(n).classification ?? at(n).material), config.material)
    const row = { id, kind: 'memory', origin: 'p3:' + item.type + ':' + id, text, inputs, controls: [],
      created, material, noCloud, thread, prior: prior && inputs.includes(prior.id) ? prior.id : null }
    stagedJournal.add(row)
    staged.push(row)
    return id
  }
}

export function stageJournal(view, staged, sources, config, validate, gap, batchHeads) {
  const profile = authorize(view, 1)
  const latest = batchHeads ?? journalHeads(view)
  const append = journalAppender(view, staged, config)
  const current = (type, field) => latest.get(key(type, field))
  if (gap) append({ type: 'gap', ...gap }, gap.completed, [1], null, true)
  for (const s of sources) {
    const { actor, text, created, history } = s
    checkNarrative(text)
    if (actor !== 'owner') validate(text)
    let source = s.id
    if (actor === 'life') {
      source = append({ type: 'life', actor, text, ...s.details }, created, [1, ...s.inputs], null, s.noCloud)
    }
    const changes = interpret({ actor, text, history, feeling: s.details?.feeling }, profile.body, config.names, current)
    for (const { item, previous } of changes) {
      for (const field of ['subject', 'value', 'reason', 'name']) if (item[field]) validate(item[field])
      // J-07 / MD-1: the earlier voice is evidence, never an automatic
      // current mood, fulfilled promise, persona field or present judgment.
      if (history) {
        item.priorOnly = true
        item.rule = 'p3-speech-1'
        item.scope = 'historical'
        item.certainty = 'low'
      }
      const thread = series(item)
      const renewed = item.type === 'commitment' && item.status === 'open'
      const prior = renewed ? null : latest.get(thread)
      // Independent new observations supersede without copying earlier
      // judgments. A revision relying on a previous fact must name it.
      const deps = [1, source]
      if (previous) {
        requireWorld(prior?.id === previous.id || series(previous) !== thread, 'STALE')
        if (view.rows.has(previous.id)) authorize(view, previous.id)
        deps.push(previous.id)
      }
      const id = append({ ...item, actor, source }, created, deps, prior)
      if (thread) latest.set(thread, { ...item, id })
    }
    if (actor === 'life') return source
  }
}

export function datedHistory(records, start) {
  requireWorld(Array.isArray(records) && records.length > 0 && records.length <= 128, 'ARCHIVE')
  const times = new Map()
  let last = 0
  const rows = records.map(r => {
    requireWorld(r && allowedTime(r.at) && r.at >= last && r.at <= start, 'HISTORY_TIME')
    const { at, ...raw } = r
    last = at
    times.set(r.key, at)
    return raw
  })
  return { rows, times, start }
}

export function readers(read, config) {
  function query(type, { from = 0, to = Number.MAX_SAFE_INTEGER, history = false, priors = false } = {}) {
    requireWorld((type === undefined || types.includes(type)) && allowedTime(from) &&
      Number.isSafeInteger(to) && to >= from && typeof history === 'boolean', 'QUERY')
    return read(view => {
      authorize(view, 1)
      return entries(view, { history }).filter(r => r.type !== 'gap' && !!r.priorOnly === priors && (!type || r.type === type) &&
        r.at >= from && r.at <= to).map(r => {
        authorize(view, r.id, { historical: history })
        return r
      })
    })
  }
  return {
    emotionTypes: Object.freeze([...config.names]),
    priors(type) {
      const now = config.now()
      return query(type, { history: true, priors: true }).map(e => e.type === 'emotion'
        ? { ...e, remaining: recoverEmotion(e, now)?.strength ?? 0 } : e)
    },
    emotions() {
      const now = config.now()
      return query('emotion').map(e => recoverEmotion(e, now)).filter(Boolean)
        .sort((a, b) => b.strength - a.strength || b.id - a.id)
    },
    relationship() {
      const rows = query()
      const facet = f => rows.find(r => r.type === 'relation' && r.facet === f) ?? null
      const shared = rows.filter(r => r.type === 'shared')
      return { trust: facet('trust'), intimacy: facet('intimacy'), familiarity: facet('familiarity'),
        perception: facet('perception'), dispute: rows.find(r => r.type === 'dispute') ?? null,
        habits: shared.filter(r => r.category === 'habit' && r.actor === 'role'),
        important: shared.filter(r => r.category === 'milestone'),
        shared, commitments: rows.filter(r => r.type === 'commitment') }
    },
    changes({ type, from, to } = {}) { return query(type, { history: true, from, to }) },
    experiences({ category, search = '' } = {}) {
      requireWorld((category === undefined || categories.includes(category)) &&
        typeof search === 'string' && search.length <= 128, 'QUERY')
      return query('shared').filter(r => (!category || category === r.category) && r.subject.includes(search))
    },
    commitments(status) {
      requireWorld(status === undefined || ['open', 'done', 'cancelled'].includes(status), 'QUERY')
      return query('commitment').filter(r => !status || status === r.status)
    },
    // CI-02 / MD-27. Deletion already scrubbed *all* dependent text.
    // A surviving primary input is not a license to reconstruct a judgment.
    // Derive a content-free queue from structural tombstones, for local
    // review only. A direct deletion of the source/statement is final.
    pendingReviews() {
      return read(view => {
        authorize(view, 1)
        const deleted = new Set(view.marks.filter(m => m.kind === 'DELETE').map(m => m.target))
        const queue = []
        for (const r of view.rows.values()) {
          if (!r.origin?.startsWith('p3:relation:') || !r.current || !r.flags.lost ||
              deleted.has(r.id) || deleted.has(r.inputs[1])) continue
          const reply = view.rows.get(r.inputs[1])
          const primary = view.rows.get(reply?.inputs[1])
          if (reply?.kind === 'reply' && primary?.kind === 'user' && primary.body !== null)
            queue.push({ id: r.id, status: 'CONSERVATIVE_DEGRADED_PENDING_REVIEW' })
        }
        return queue
      })
    },
    migrationInfo() {
      return read(view => {
        authorize(view, 1)
        const gap = entries(view).find(r => r.type === 'gap')
        if (!gap) return null
        authorize(view, gap.id)
        const { last, started, completed, resumed } = gap
        return { last, started, completed, resumed }
      })
    },
  }
}

const topics = { topic: '话题', plan: '计划', goal: '目标', milestone: '重要经历',
  conflict: '分歧', unfinished: '未聊完的事', habit: '习惯' }
const labels = { trust: '信任', intimacy: '亲近感', familiarity: '熟悉感', perception: '我现在的看法' }

// Return a small first-person rendering plus the EXACT rows behind it.
// No local-only ranking, hidden predecessor, raw journal or diagnostics.
export function perspective(view, now, roots, addLife) {
  const visible = entries(view, { cloud: true }).reverse()
  const state = visible.filter(r => !r.priorOnly)
  const facts = []
  // The privacy graph allows 128 ancestors. After a long conversation a
  // new sentiment can point at a whole earlier exchange. Budget the exact
  // closure before taking a thought. Never truncate the chain or its text.
  const closure = ids => {
    const set = new Set(ids)
    for (const id of set) for (const p of view.graph.edges.get(id)) set.add(p)
    return set
  }
  let used = closure(roots.map(r => r.id))
  function take(row, text) {
    const next = closure([...used, row.id])
    if (next.size > 112) return
    if (facts.some(f => f.id === row.id) || roots.some(r => r.id === row.id)) return
    authorize(view, row.id, { cloud: true })
    used = next
    facts.push({ id: row.id, text })
  }
  addLife?.(view, now, take)
  const feelings = state.filter(r => r.type === 'emotion').map(r => recoverEmotion(r, now))
    .filter(Boolean).slice(0, 4)
  for (const f of feelings) {
    const degree = f.strength >= 0.65 ? '很' : f.strength >= 0.25 ? '有些' : '还留着一点'
    const cause = f.expressed ? '之前我说过：' + f.reason : f.reason
    take(f, '我' + degree + f.name + '。' + cause)
  }
  for (const r of state) {
    if (r.type === 'relation') take(r, labels[r.facet] + '：' + r.value)
    if (r.type === 'dispute') take(r, '我对分歧的感受：' + r.reason)
  }
  for (const p of state.filter(r => r.type === 'commitment').slice(0, 3)) {
    const who = { owner: '你', role: '我', both: '我们' }[p.by]
    const status = { open: '还要跟进', done: '已经完成', cancelled: '已经取消' }[p.status]
    take(p, who + '答应的事' + status + '：' + p.subject)
  }
  for (const s of state.filter(r => r.type === 'shared' && r.category !== 'conflict').slice(0, 4))
    take(s, (s.actor === 'owner' ? '你' : '我') + '提过的' + topics[s.category] + '：' + s.subject)
  // Bounded, explicitly past evidence. Do not infer the present from an
  // earlier mood, or claim an imported agreement is still outstanding.
  const earlier = visible.filter(r => r.priorOnly && (r.type !== 'relation' ||
    !state.some(x => x.type === 'relation' && x.facet === r.facet)))
  for (const p of [...earlier.filter(r => r.type === 'relation').slice(0, 4),
    ...earlier.filter(r => ['commitment','shared'].includes(r.type)).slice(0, 3)]) {
    const said = p.actor === 'owner' ? '你' : '我'
    if (p.type === 'relation') take(p, '那时我说过：' + p.value)
    if (p.type === 'shared') take(p, '那时' + said + '提过的' + topics[p.category] + '：' + p.subject)
    if (p.type === 'commitment') take(p, '那时' + said + '提过约定：' + p.subject +
      ({ open: '，后来怎样还要确认', done: '，当时说已完成', cancelled: '，当时说已取消' }[p.status]))
  }
  return { style: voice(view.rows.get(1).body), facts }
}
