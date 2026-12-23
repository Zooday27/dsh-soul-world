import { authorize, validId } from '../phase2/policy.js'
import { requireWorld } from '../phase2/ledger.js'
import { maskedTurn } from '../security/secret-scan.js'
import { dateAt } from './calendar.js'

const origins = ['original', 'requested', 'existing', 'adaptation']

// Import only on initial entry. No backdating of current traits. References
// are to earlier accepted archive keys, not live IDs or prompt instructions.
export function importPast(batch, rows, cfg) {
  const { add, validate } = batch
  requireWorld(Array.isArray(rows) && rows.length && rows.length <= 96, 'ARCHIVE')
  let last = 0
  const byKey = new Map()
  for (const r of rows) {
    requireWorld(r && Object.keys(r).every(k =>
      ['key','at','type','text','noCloud','refs','source'].includes(k)) &&
      validId(r.key) && !byKey.has(r.key) && typeof r.noCloud === 'boolean' &&
      ['event','diary','development','work'].includes(r.type) &&
      (r.type === 'work' ? origins.includes(r.source) : !Object.hasOwn(r, 'source')) &&
      typeof r.text === 'string' && r.text.length <= 1024, 'ARCHIVE')
    requireWorld(Number.isSafeInteger(r.at) && r.at >= last && r.at <= cfg.since, 'HISTORY_TIME')
    const refs = r.refs ?? []
    requireWorld(Array.isArray(refs) && refs.length <= 16 &&
      new Set(refs).size === refs.length && refs.every(k => byKey.has(k)), 'ARCHIVE_LINK')
    validate(r.text)
    const links = refs.map(k => byKey.get(k))
    const row = add('past', { date: dateAt(r.at, cfg), entry: r.type, text: r.text,
      priorOnly: true, key: r.key, source: r.source, links }, r.at, links, r.noCloud)
    byKey.set(r.key, row.id)
    last = r.at
  }
  return { last, count: rows.length }
}

export function contact(view, cfg, at, mode) {
  const date = dateAt(at, cfg)
  const row = Array.from(view.rows.values()).findLast(r =>
    r.current && !r.past && !r.flags.hidden && !r.flags.lost && !r.flags.faded &&
    (mode === 'question' ? r.kind === 'user' && r.body !== maskedTurn :
      r.origin?.startsWith('p3:relation:') && JSON.parse(r.body).facet === 'perception') &&
    r.created >= cfg.since && r.created <= at && dateAt(r.created, cfg) === date)
  if (!row) return null
  authorize(view, row.id)
  return { id: row.id, value: mode === 'question' ? null : JSON.parse(row.body).value }
}

// One reflection per closed day. Only primary events and an admitted turn
// can be sources. A diary/insight never becomes tomorrow's evidence.
export function closeDay(batch, at, craft) {
  const { records, cfg, add, validate, fits, view } = batch
  const date = dateAt(at, cfg)
  const events = records.filter(r => r.type === 'life' && r.at >= cfg.since && r.at <= at &&
    dateAt(r.at, cfg) === date)
  const focus = events.findLast(e => e.work)
  const morning = events.find(e => e.slot === 'morning')
  const walk = events.findLast(e => e.slot === 'walk')
  const reading = events.findLast(e => e.slot === 'reading')
  const study = events.findLast(e => e.slot === 'study')
  const links = events.filter(e => e.slot).map(e => e.id)
  const extra = events.findLast(e => !e.slot)
  if (extra && fits([...links, extra.id])) {
    links.push(extra.id)
  }
  const user = contact(view, cfg, at, 'question')
  const spoke = user && fits([...links, user.id])
  if (spoke) links.push(user.id)
  if (!links.length) return
  // One primary memory can be revisited alongside today's episode. Never
  // promote its interpretation, or smuggle it in without its provenance.
  const earlier = focus && records.findLast(r => r.work && r.date < date)
  const revisit = earlier && fits([...links, earlier.id])
  if (revisit) links.push(earlier.id)
  const reflection = !focus
    ? (study ? '今天的练习倒是给我提了个醒，' + study.plan.reason + '。' : '写下来以后，才发现自己还惦记着。')
    : study?.adjusted ? '以前总想把不顺的地方盖掉。今天换了个办法，那一点不顺倒成了起笔的地方。'
    : revisit ? '把' + earlier.subject + '和' + focus.subject + '放在一块儿看，才发觉我总在留意那些会动的小东西。'
    : '我想再试试把' + craft.interest + '和短句放在一起，' + focus.subject + '就值得多看一眼。'
  const pages = []
  if (morning?.special.length || !focus && morning) pages.push(morning.text)
  if (reading) pages.push(reading.text)
  if (study?.adjusted || !focus && study) pages.push(study.text)
  if (focus) {
    pages.push('第' + focus.work.part + '篇，留给' + focus.subject + '。' +
      '「' + focus.work.piece + '」')
    pages.push(study?.adjusted ? '从失落到松了口气，原来只差了试一次的工夫。' :
      focus.work.part === 6 ? '总算凑齐了六篇，合上本子还很兴奋。' :
      ['写完这句，有种小小的快乐。', '这一页，我看一次就开心一次。', '心里轻快了些。'][(focus.work.part - 1) % 3])
  }
  if (walk) pages.push(walk.text)
  if (extra && links.includes(extra.id)) pages.push(extra.text)
  if (spoke) pages.push('今天也收到你的话。我想留点时间，慢慢想一想。')
  const body = pages.join('') + reflection
  validate(body)
  const entry = add('diary', { text: body, date, links, provenance: 'personal-diary' }, at, [cfg.id, ...links])
  add('insight', { text: reflection, date, diary: entry.id, source: 'reflection',
    status: 'candidate' }, at, [entry.id])
  return entry
}
