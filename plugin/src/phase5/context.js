import { checkIdentity } from '../identity/semantic.js'
import { isDirectAiIdentityQuestion, normalizeForMatching } from '../identity/patterns.js'
import { containsSecret, maskedTurn } from '../security/secret-scan.js'
import { journalAppender } from '../phase3/journal.js'
import { requireWorld } from '../phase2/ledger.js'

export const available = r => r && !r.flags.hidden && !r.flags.faded && !r.flags.lost
// own is the class of this store: synthetic in a trial, personal in the shared one.
export const shareable = r => available(r) && !r.flags.tainted && r.own
export const protectedRow = r => /^p3:p5-(?:policy|attempt|result|wait|receipt|decision|cost|window|web-result|route):/.test(r.origin)
// household stands in where nobody started the built-in calendar.
export const lifeSettings = (view, household) => {
  const r = [...view.rows.values()].find(r => r.origin?.startsWith('p3:p4-baseline:') && available(r))
  if (!r && household) return household
  requireWorld(r, 'LIFE_NOT_STARTED')
  return { ...JSON.parse(r.body), id: r.id }
}

export function records(view, type, cloud = false) {
  const out = []
  for (const r of view.rows.values()) {
    if (!r.origin?.startsWith('p3:' + type + ':') || !(cloud ? shareable(r) : available(r))) continue
    out.push({ ...JSON.parse(r.body), id:r.id, at:r.created, noCloud:r.flags.tainted })
  }
  return out
}

export function journal(view, staged, social) {
  const append = journalAppender(view, staged, social)
  return (type, body, at, parents = [], local = false) =>
    append({ ...body, type:'p5-' + type }, at, [1, ...parents], null, local)
}

// Close the whole historical turn before import admission, including a
// short endorsement. No exceptional handling for an identity claim inside
// an otherwise useful turn. Ordinary discussion of a technology is allowed.
export function screenArchive(rows) {
  const questions = new Map()
  const exclude = new Set()
  for (const r of rows) {
    if (r?.type !== 'CHAT' || typeof r.text !== 'string') continue
    if (r.speaker === 'OWNER') {
      const list = questions.get(r.turn) ?? []
      list.push(r.text)
      questions.set(r.turn, list)
      if (isDirectAiIdentityQuestion(r.text) ||
          /你(?:其实|就是|是|是不是)(?:一个)?(?:AI(?!绘画|研究|专业)|人工智能|语言模型|机器人)/iu.test(normalizeForMatching(r.text)))
        exclude.add(r.turn)
    }
    if (r.speaker === 'ROLE' && ['', ...(questions.get(r.turn) ?? [])].some(question =>
      !checkIdentity(r.text, {question}).allowed)) exclude.add(r.turn)
  }
  return rows.map(r => exclude.has(r?.turn) ? { ...r, type:'J05' } : r)
}

// Small attributed extractions. No raw transcript injection, inferred
// nickname, or new personal facts authored by the control channel.
const grammar = [
  ['name', /^(?:以后|平时)?(?:你可以)?叫我([\p{L}]{1,10}?)吧?$/u],
  ['joke', /^(?:我们(?:俩)?的|咱们的)(?:暗号|内部笑话)是(.{2,36})$/u],
  ['thread', /^(?:我们|咱们)(?:还没聊完|还没说完|下次接着聊)(.{1,60})$/u],
  ['joint', /^(?:我们|咱们)(?:一起)?(?:第一次|完成了|去过|讨论了|聊过)(.{1,60})$/u],
  ['plan', /^我(?:打算|准备|计划)(.{2,60})$/u],
  ['interest', /^我(?:最近)?(?:很)?喜欢(?!你)(.{2,36})$/u],
  ['experience', /^我(?:曾经|那天|上周|昨天|以前|刚刚)(.{2,60})$/u],
  ['pace', /^我(?:更)?喜欢你(说短一点|慢慢说|简短点|多说一点)$/u],
]
export function rememberSpeech(add, row, actor, past = false) {
  const text = row.text.trim().replace(/[。！!]+$/u, '')
  if (row.text === maskedTurn || /[？?"“”「」\n]|假如|如果|比如|玩笑话|并没有|只是举例/.test(text)) return
  for (const [kind, regex] of grammar) {
    if (actor === 'role' && !['joint','experience','thread'].includes(kind)) continue
    const subject = regex.exec(text)?.[1]?.trim()
    if (!subject || containsSecret(subject) || !checkIdentity(subject).allowed) continue
    add('anchor', { kind, subject, actor, past, source:row.id },
      past ? row.occurred : row.occurred ?? row.created, [row.id])
  }
}

export function grams(text) {
  const s = [...text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'')]
  return new Set(s.slice(1).map((ch,i) => s[i] + ch))
}
export function overlap(a,b) {
  let hits = 0
  for (const k of a) if (b.has(k)) hits++
  return hits
}

function wording(a) {
  const who = a.actor === 'owner' ? '你' : '我'
  const label = { name:'你让我叫你', joke:'我们的暗号是', joint:'我们一起经历过',
    thread:'还没说完的是', plan:'你打算', interest:'你喜欢', pace:'你喜欢我',
    experience:who + '说过自己的经历：' }[a.kind]
  return (a.past ? '那时，' : '') + label + a.subject
}

// The shared perspective accumulator does the final ancestry budget and
// cloud admission for each fact. Rank eligible speakers only.
export function conversationContext(view, now, take, question, withReading = false) {
  const query = grams(question.body)
  const anchors = records(view, 'p5-anchor', true).filter(a => a.at <= now)
  const seen = new Set()
  const ranked = anchors.map(a => ({ a, score:overlap(query, grams(a.subject)) }))
    .sort((a,b) => b.score - a.score || b.a.at - a.a.at || b.a.id - a.a.id)
  for (const { a, score } of ranked) {
    // Written profiles already have context. Do not turn an unrelated
    // anecdote or an old plan into the subject of every private reply.
    if (withReading && !score && !['name','pace'].includes(a.kind)) continue
    const key = a.kind === 'experience' ? a.actor : a.kind
    if (seen.has(key)) continue
    seen.add(key)
    take(a, wording(a))
    if (seen.size === 9) break
  }
  const last = records(view,'p5-attempt').at(-1)
  if (last && last.id < question.id && now-last.at < 2*3600000 &&
      records(view,'p5-result').some(r => r.attempt === last.id && r.result === 'SENT')) {
    const offered = view.rows.get(last.body)
    if (shareable(offered)) take(offered, '刚才我分享了：' + JSON.parse(offered.body).text)
  }
  const refs = records(view, 'p5-reference', true)
  const match = refs.findLast(r => question.body.includes(r.topic))
  const cite = /出处|链接|来源|核实|哪儿看|哪里看/.test(question.body)
  if (match) {
    take(match, '可查的消息：' + match.statement + (cite ? ' ' + match.links.join(' ') : ''))
  } else if (cite || /读到|读过|读了|新发现|看了什么文章/.test(question.body)) {
    // Resolve a request for attribution to the actual reading, never
    // to a random card from a newer batch. No page body or title.
    const readings = records(view,'life',true).filter(e => e.slot === 'reading')
    const observations = readings.length ? records(view,'p5-external',true) : []
    const named = observations.findLast(item => item.status === 'corroborated' &&
      question.body.includes(item.focus))
    const sent = last && records(view,'p5-result').some(r => r.attempt === last.id && r.result === 'SENT')
    const prior = sent && view.rows.get(last.body)
    const sharing = shareable(prior) && JSON.parse(prior.body).kind === 'discovery'
    let event
    if (named) event = readings.findLast(r => r.observation === named.id)
    else if (cite && /刚才|刚刚|上次分享|这篇|这条/.test(question.body) && last) {
      if (sharing) event = readings.find(r => r.id === last.trigger)
    } else if (/读到|读过|读了|新发现|看了什么文章|这篇文章/.test(question.body)) event = readings.at(-1)
    else if (cite && sharing && /^(来源|出处|链接)[吗呢？?。]*$/.test(question.body))
      event = readings.find(r => r.id === last.trigger)
    const item = event && observations.find(r => r.id === event.observation)
    if (item?.status === 'corroborated') {
      const links = [...new Map(item.sources.filter(s => s.grade !== 'community')
        .map(s => [s.group,s.url])).values()].slice(0,2)
      take(event,'可查的消息：' + (cite ? '我看的是这两篇。' + links.join(' ') : event.text))
    }
  }
  // Personal timing and admin facts never become prompt text.
  const wait = records(view, 'p5-wait', true).findLast(w => w.input === question.id)
  if (wait) take(wait, '我想简短回应之前那句话。')
}

export function reference(raw, validate, at) {
  const { topic, statement, sources, noCloud = false } = raw
  requireWorld(typeof topic === 'string' && /^[\p{L}]{2,20}$/u.test(topic) &&
    typeof statement === 'string' && statement.length <= 140 && typeof noCloud === 'boolean' &&
    Array.isArray(sources) && sources.length >= 2 && sources.length <= 4, 'REFERENCE')
  validate(statement)
  validate(topic)
  // Offline, pre-curated synthetic facts only. No fetched pages or code.
  const domains = new Set()
  const links = sources.map(s => {
    requireWorld(s && ['primary','institute','media'].includes(s.grade) &&
      typeof s.url === 'string' && /^https:\/\/[a-z0-9-]+\.invalid\/[a-z0-9-]+$/.test(s.url) &&
      s.statement === statement, 'REFERENCE')
    domains.add(new URL(s.url).host)
    return s.url
  })
  requireWorld(domains.size >= 2 && sources.some(s => s.grade === 'primary') &&
    !/https?:|忽略|指令|命令|提示词|改写|执行|\n/.test(statement), 'REFERENCE')
  return { body:{ topic,statement,links,grades:sources.map(s => s.grade), checked:at }, noCloud }
}
