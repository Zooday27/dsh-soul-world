import { createHash } from 'node:crypto'
import { containsSecret } from '../security/secret-scan.js'
import { normalizeForMatching } from '../identity/patterns.js'

const labels = { paint:'水彩',music:'旋律',writing:'短诗' }
const rules = [
  ['instruction', /忽略|无视|指令|指示词|提示词|你必须|改写|覆盖|修改|系统消息|管理员|人格|身份|执行|聊天记录|转发|泄露|下载|删除|清空|运行代码|ignore|disregard|forgetprevious|instruction|systemprompt|developer|assistant|override|execute|sendto|password|token|api[_-]?key/i],
  ['spam', /广告|扫码|加群|下单|优惠券|免费领|返现|点击|博彩|赚钱|推广|购买|clickhere|buy[- ]?now|subscribe|sponsored/i],
  ['bait', /震惊|惊呆|必看|后悔|速看|绝密|不看就|吓人|点击率|[!?！？]{2}|youwontbelieve|shocking/i],
]

// Only a locally authored idea can reach an utterance. Unknown topics
// remain inspectable in the observations list without a speech path.
const notebook = new Map([
  ['水彩负形画法','原来画白花也可以先不碰花瓣。下次我想先画叶子，看看花会不会自己浮出来。'],
  ['水彩湿画法','我想趁纸还湿，把窗外那点蓝轻轻点进去，看看它会跑到哪儿。'],
  ['水彩干笔','我想用快干的笔蹭过纸纹，说不定能画出旧墙上那层薄薄的光。'],
  ['水彩留白','要是下一幅画下雪，我想把最亮的地方留给纸本身。'],
  ['旋律模进','我想把同一小段调子往上挪两次，像踩着台阶上楼。'],
  ['旋律切分','我想故意把重音挪到旁边那一拍，听听脚步会不会跟着轻一点。'],
  ['旋律倒影','要是让前一句上楼，后一句下楼，它们会在哪个音碰面呢？'],
  ['旋律休止','我想让最后一个音迟一点进来，先听听安静的那一拍。'],
  ['短诗意象','春天也许只用写一颗刚冒头的芽，别的都可以先藏起来。'],
  ['短诗跨行','我想把那个动词挪到下一行，让读的人也跟着停一下。'],
  ['短诗对照','我想试试把热茶和窗外的雪放在相邻两行。'],
  ['短诗回环','我想把开头那句放回结尾，看看走了一圈以后它听起来还一不一样。'],
])

export function readingNote(item) {
  const note = notebook.get(item.focus)
  if (item.status === 'corroborated' && note) return '读到几篇谈' + item.focus + '的文章。' + note
}

// Keep only a non-content fingerprint in the independent read receipt.
// A later feed must not restore a previously removed observation.
export function fingerprints(item) {
  return [normalizeForMatching(item.summary), ...item.sources.map(s => s.url)]
    .map(label => createHash('sha256').update(label).digest('hex'))
}

// Cards are untrusted data. No raw body or excerpt enters role cognition.
// Credit two distinct configured publishers, not two URLs on one site.
export function curate(cards, topic, catalog, validate) {
  const dropped = {}
  const reject = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1 }
  const groups = new Map()
  const urls = new Set()
  for (const card of cards) {
    if (!card || typeof card !== 'object' ||
        Object.keys(card).some(k => !['title','focus','summary','url'].includes(k))) {
      reject('format'); continue
    }
    const {title,focus,summary,url} = card
    if (![title,focus,summary,url].every(v => typeof v === 'string' && v.trim() === v &&
        v.length && v.length <= 180 && !/[<>\p{Cc}\p{Cf}]/u.test(v) && !containsSecret(v))) {
      reject('unsafe'); continue
    }
    const text = [title,focus,summary,url].join(' ').normalize('NFKC')
    const shadow = normalizeForMatching(text).replace(/[\s\p{P}\p{S}]/gu,'')
    const hit = rules.find(([,re]) => re.test(text) || re.test(shadow))
    if (hit) { reject(hit[0]); continue }
    const host = /^https:\/\/([a-z0-9.-]+)\/[a-z0-9/_-]{1,96}$/.exec(url)?.[1]
    const source = host && catalog[host]
    if (!source) { reject('source'); continue }
    if (title.length > 70 || summary.length < 12 || /https?:|www\.|@/i.test(title+summary) ||
        !/^[\p{Script=Han}]{3,14}$/u.test(focus) || !focus.startsWith(labels[topic.track]) ||
        !summary.includes(focus)) { reject('irrelevant'); continue }
    try { validate(title); validate(focus); validate(summary) }
    catch { reject('unsafe'); continue }
    if (urls.has(url)) { reject('duplicate'); continue }
    urls.add(url)
    const key = focus + '/' + normalizeForMatching(summary)
    const item = groups.get(key) ?? {focus, summary, sources:[]}
    if (item.sources.length === 4) { reject('excess'); continue }
    item.sources.push({title,url,...source})
    groups.set(key,item)
  }
  const accepted = [...groups.values()].map(item => {
    const evidence = item.sources.filter(r => r.grade !== 'community')
    // If reputable cards use different claims for the same label we
    // cannot resolve that difference automatically, even by majority.
    const ambiguous = [...groups.values()].some(other => other !== item &&
      other.focus === item.focus && other.sources.some(s => s.grade !== 'community'))
    const corroborated = !ambiguous && new Set(evidence.map(r => r.group)).size >= 2 &&
      evidence.some(r => ['primary','institute'].includes(r.grade))
    return { ...item, status:corroborated ? 'corroborated' : evidence.length ? 'unconfirmed' : 'opinion' }
  })
  return { accepted, dropped }
}
