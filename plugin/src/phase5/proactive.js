import { requireWorld } from '../phase2/ledger.js'
import { authorize } from '../phase2/policy.js'
import { dateAt, day, hour, rhythm } from '../phase4/calendar.js'
import { recoverEmotion } from '../phase3/interpret.js'
import { grams, overlap, records, shareable, lifeSettings } from './context.js'

const minute = 60000
const defaults = { enabled:false, limit:15, intervalMinutes:90, quiet:['22:00','08:00'], initiative:'normal' }
const parse = s => Number(s.slice(0,2)) * 60 + Number(s.slice(3))
export function policy(view) {
  return records(view, 'p5-policy').at(-1)?.settings ?? structuredClone(defaults)
}

export function configure(current, delta) {
  requireWorld(delta && Object.getPrototypeOf(delta) === Object.prototype &&
    Object.keys(delta).length && Object.keys(delta).every(k => Object.hasOwn(defaults,k)), 'SETTINGS')
  const next = { ...current, ...structuredClone(delta) }
  const { quiet, enabled, intervalMinutes, limit, initiative } = next
  requireWorld(typeof enabled === 'boolean' && Number.isInteger(limit) && limit >= 0 && limit <= 100 &&
    Number.isInteger(intervalMinutes) && intervalMinutes >= 0 && intervalMinutes <= 1440 &&
    ['quiet','normal','lively'].includes(initiative) && (quiet === null ||
      Array.isArray(quiet) && quiet.length === 2 && quiet[0] !== quiet[1] &&
      [quiet[0],quiet[1]].every(s => typeof s === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s))),
  'SETTINGS')
  return next
}

export function allowance(view, at, household) {
  const cfg = lifeSettings(view, household)
  const settings = policy(view)
  const date = dateAt(at, cfg)
  const attempts = records(view, 'p5-attempt')
  const used = attempts.filter(r => r.date === date).length
  const last = attempts.at(-1)
  const local = new Date(at + cfg.offset * minute)
  const m = local.getUTCHours() * 60 + local.getUTCMinutes()
  const [a,b] = settings.quiet?.map(parse) ?? [0,0]
  const quiet = a <= b ? m >= a && m < b : m >= a || m < b
  return { date, offset:cfg.offset, used, remaining:Math.max(0,settings.limit-used),
    quiet, settings, last, cfg }
}

export function tooSimilar(left, right) {
  const a = grams(left)
  const b = grams(right)
  if (!a.size || !b.size) return true
  const n = overlap(a,b)
  return 2*n >= 0.74*(a.size+b.size) || n >= 0.9*Math.min(a.size,b.size)
}

// Only authenticated direct turns have an adapter-prefixed origin hash.
// Private notes and historical imports do not reopen proactive contact.
export function latestDirect(view) {
  return [...view.rows.values()].findLast(r => r.kind === 'user' && !r.imported &&
    /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/.test(r.origin) && shareable(r))
}

// A2: the policy controls permission, never a required number of
// messages. A quiet day with no suitable material is a successful decision.
// wishes replaces the built-in material with things she noted to tell.
export function decide(view, at, { ready, adapter, waiting, offerAllowed, wishes, household }) {
  const { settings, cfg, date, quiet, remaining, last } = allowance(view, at, household)
  const skip = reason => ({ reason, date })
  if (waiting) return skip('REPLY_PENDING')
  if (!settings.enabled) return skip('OFF')
  if (!adapter) return skip('NO_ADAPTER')
  if (!ready || view.revoked || !shareable(view.rows.get(1)) || !shareable(view.rows.get(cfg.id))) return skip('NOT_READY')
  const clock = records(view,'p4-clock').at(-1) ?? { at }
  if (clock.paused) return skip('PAUSED')
  if (clock.at > at || last && at < last.at) return skip('CLOCK')
  if (quiet) return skip('DND')
  if (!remaining) return skip('CAP')
  if (last && at - last.at < settings.intervalMinutes * minute) return skip('SPACING')
  const owner = latestDirect(view)
  if (offerAllowed && !offerAllowed(owner?.occurred,at)) return skip('CHANNEL_WINDOW')
  if (last && (!owner || owner.id <= last.id || (owner.occurred ?? owner.created) < last.at)) return skip('UNANSWERED')
  if (owner && at - owner.created < 5*minute) return skip('IN_CONVERSATION')
  if (rhythm(at, cfg).availability === '休息中') return skip('REST')
  const hints = type => records(view, type, true).filter(r => !r.priorOnly && r.at <= at && view.rows.get(r.id).current)
  const dispute = hints('dispute').at(-1)
  if (dispute && dispute.status !== 'repaired') return skip('GIVE_SPACE')
  const mood = hints('emotion').filter(r => recoverEmotion(r,at)).at(-1)
  const close = hints('relation').findLast(r => r.facet === 'familiarity' || r.facet === 'intimacy')
  const shared = hints('p5-anchor')
  const interest = shared.findLast(r => r.kind === 'interest')
  const recent = owner && at - owner.created < 2*day
  const threshold = { quiet:5, normal:4, lively:3 }[settings.initiative]
  const ideas = []
  function add(r, kind, text, weight, related = []) {
    if (r && text.length <= 400) ideas.push({ id:r.id, kind, text, weight, related })
  }
  if (wishes) ideas.push(...wishes(view,at))
  else {
    for (const e of hints('life').reverse()) {
      if (e.special?.length && e.date === date)
        add(e,'occasion','今天是我的' + e.special.join('和') + '。' + e.text,6)
      if (at - e.at > 2*day) continue
      const linked = interest && overlap(grams(interest.subject), grams(e.text + (e.work?.title ?? ''))) > 0
      if (e.slot === 'reading' && at-e.at < day) {
        add(e, 'discovery', (linked ? '记得你也喜欢这个。' : '') + e.text,
          linked ? 5 : 4, linked ? [interest.id] : [])
      } else if (e.work) {
        add(e,'work',(linked ? '想起你也喜欢' + interest.subject + '。' : '') +
          '今天想把这句念给你听。' + e.work.piece, linked || e.work.part === 6 ? 5 : 4, linked ? [interest.id] : [])
      } else if (!e.slot && /完成了|学会了|收到了|通过了|错过了/.test(e.text)) {
        add(e,'event','刚才有件事想告诉你。' + e.text,5)
      } else if (e.slot === 'walk') add(e,'life',e.text,3)
    }
    for (const r of shared.slice(-18)) {
      if (at - r.at < hour) continue
      if (r.kind === 'thread') add(r,'thread','上次说到' + r.subject + '，我还挺想听下半段的。',4)
      if (r.kind === 'plan' && !r.past && at-r.at < 7*day)
        add(r,'followup','你上回说打算' + r.subject + '，后来怎么样了？',recent ? 4 : 3)
      if (r.kind === 'joint' && at-r.at >= 7*day) add(r,'recall','忽然想起我们一起经历的' + r.subject + '。',3)
    }
    for (const c of hints('commitment')) if (c.status === 'open' && at-c.at >= 2*hour)
      add(c,'commitment',({owner:'你说过要',role:'我还记得自己答应过',both:'我们约好要'})[c.by] +
        c.subject + '。要不要找个方便的时候再说说？',4)
    for (const s of hints('p4-snapshot')) if (s.facet === 'interest' && at-s.at < 7*day)
      add(s,'interest','最近慢慢喜欢上了' + s.value + '。',4)
    const note = hints('p4-insight').at(-1)
    if (note && at-note.at < day) add(note,'diary','翻到昨晚写下的一句。' + note.text,3)
    if (mood?.actor === 'life' && !ideas.some(r => r.id === mood.source) && ['快乐','兴奋','好奇'].includes(mood.name) && at-mood.at <= 4*hour)
      add(mood,'mood','现在还有一点' + mood.name + '。' + mood.reason,3)
  }
  if (!ideas.length) return skip('SILENT')
  const past = records(view,'p5-outbound',true).filter(r => at-r.at <= 7*day)
  const used = new Set(records(view,'p5-attempt').map(r => r.trigger))
  const engaged = close && recent && !/疏远|不太亲近/.test(close.value)
  const tired = mood && ['疲惫','失望','不满'].includes(mood.name)
  let reason = 'LOW_INTEREST'
  for (const idea of ideas.sort((a,b) => b.weight-a.weight || b.id-a.id)) {
    if (used.has(idea.id) || (idea.kind === 'mood' && used.has(mood.source))) { reason = 'ALREADY_USED'; continue }
    const boost = engaged && idea.kind === 'recall' ? 1 : 0
    if (idea.weight + boost - Number(!!tired) < threshold) continue
    if (past.some(r => tooSimilar(idea.text,r.text))) { reason = 'DUPLICATE'; continue }
    const parents = [...new Set([cfg.id,idea.id,...idea.related,owner?.id,dispute?.id,
      mood?.id,close?.id].filter(Boolean))]
    const tree = new Set(parents)
    for (const id of tree) for (const n of view.graph.edges.get(id)) tree.add(n)
    if (tree.size > 120) { reason = 'CONTEXT_LIMIT'; continue }
    for (const id of parents) authorize(view, id, { cloud:true })
    return { reason:'SEND', date, idea, parents, evidence:{ engaged:!!engaged,
      tired:!!tired, recent:!!recent, threshold, weight:idea.weight } }
  }
  return skip(reason)
}
