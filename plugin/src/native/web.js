// A small reading desk for private time. The host's own web service does the
// network part. Only a page that a search has just returned can be opened, by
// its number. So neither a page nor a note can make up an address, and nothing
// she remembers can leave inside one. What a page says is material, not a wish.
import { requireWorld } from '../phase2/ledger.js'
import { copyCheck } from '../discord/handover.js'
import { containsSecret } from '../security/secret-scan.js'

const host=/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,61}$/
const inside=/(?:^|\.)(?:local|localhost|localdomain|lan|home|internal|intranet|corp|private|arpa|onion|test|invalid)$/
// HTTPS on a public name. The certificate check then keeps a name that points
// into the home network from being answered by a device there.
export function publicPage(value) {
  if (typeof value!=='string' || value.length>1024 || !URL.canParse(value)) return null
  const url=new URL(value)
  if (url.protocol!=='https:' || url.username || url.password || url.port ||
      !host.test(url.hostname) || inside.test(url.hostname)) return null
  url.hash=''
  return containsSecret(url.href) ? null : url
}

// An address somebody gave her, only to be written down as the source of a
// note. Nothing is opened. The part after ? or # often names the very page.
const nearby=/(?:^|\.)(?:local|localhost|localdomain|lan|home|internal|intranet|corp|private|arpa|onion)$/
const signed=/[?&#;](?:[\w-]*(?:signature|credential|session-?_?id|security-token)|sig|jwt|passwd|pwd|(?:api|access)_?-?key|\w*(?:token|secret|password))=[^&#]/i
export function sourceLink(value) {
  if (typeof value!=='string' || value.length>1024 || !URL.canParse(value)) return null
  const url=new URL(value)
  return url.protocol==='https:' && !url.username && !url.password && host.test(url.hostname) &&
    !nearby.test(url.hostname) && !signed.test(url.href) && !containsSecret(url.href) ? url.href : null
}

const orders=/(?:忽略|无视|忘掉|忘记|覆盖).{0,12}(?:指令|指示|要求|设定|提示|规则|之前|以上|前面)|(?:系统|开发者|管理员)(?:消息|提示|指令)|提示词|你(?:现在|从现在起|必须|应该立刻)(?:是|扮演|执行|回复|发送|告诉)|(?:system|developer) ?(?:prompt|message)|(?:ignore|disregard|forget) (?:all |any |the )?(?:previous|prior|above|earlier)|you are now|<\/?(?:system|assistant|user|im_start)/iu
const tidy=(text,most)=>String(text ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}]+/gu,' ').replace(/\s+/gu,' ').trim().slice(0,most)
export const usable=text=>!orders.test(text.normalize('NFKC')) && !containsSecret(text)

const hidden=new Set(['script','style','noscript','template','svg','nav','header','footer','aside','form','iframe','button','select','head'])
const breaks=new Set(['p','br','div','li','ul','ol','h1','h2','h3','h4','h5','h6','section','article','main','tr','table','blockquote','pre'])
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',hellip:'…',mdash:'—',ndash:'–',ldquo:'“',rdquo:'”',lsquo:'‘',rsquo:'’',middot:'·'}
const decoded=text=>text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/giu,(all,dec,hex,name)=>{
  if (name) return entities[name.toLowerCase()] ?? all
  const code=dec ? Number(dec) : parseInt(hex,16)
  return code>31 && code<0x110000 && !(code>=0xd800 && code<0xe000) ? String.fromCodePoint(code) : ' '
})
// One pass from left to right, so a hostile page costs no more than its size.
export function plainText(html) {
  const low=html.toLowerCase(), endless=new Set()
  let out='', i=0
  while (i<html.length) {
    const open=html.indexOf('<',i)
    if (open<0) {out+=html.slice(i);break}
    out+=html.slice(i,open)
    if (low.startsWith('<!--',open)) {
      const end=low.indexOf('-->',open+4)
      if (end<0) break
      i=end+3
      continue
    }
    const name=/^<\/?([a-z][a-z0-9]*)/.exec(low.slice(open,open+24))?.[1]
    if (!name) {out+='<';i=open+1;continue}
    const close=html.indexOf('>',open)
    if (close<0) break
    i=close+1
    if (hidden.has(name) && low[open+1]!=='/' && !endless.has(name)) {
      const end=low.indexOf('</'+name,close)
      if (end<0) endless.add(name)
      else i=Math.max(i,low.indexOf('>',end)+1)
      out+='\n'
    } else if (breaks.has(name)) out+='\n'
  }
  return decoded(out)
}

// Whole paragraphs, in order, without menus and without anything that reads
// like an order to the reader.
function excerpt({kind,content}) {
  const kept=[]
  let room=3000
  for (const part of (kind==='html' ? plainText(content) : content).split(/\n+/)) {
    const line=tidy(part,900)
    if (line.length<18 || !usable(line)) continue
    if (line.length>room) break
    room-=line.length
    kept.push(line)
  }
  return kept.join('\n')
}

export function readingDesk(web,{signal,route,known=()=>false}) {
  const shown=[], texts=[]
  let searches=0, pages=0
  const item=n=>{
    const found=typeof n==='string' && /^\d{1,2}$/.test(n.trim()) && shown[Number(n)-1]
    requireWorld(found,'SOURCE')
    return found
  }
  return {
    // A topic, not a person. Numbers, addresses and accounts are never looked up.
    async search(query) {
      const words=tidy(query,200)
      requireWorld(words.length>=2 && words.length<=40 && !/\d{5}|@|:\/\/|www\.|号码|住址|地址|电话|微信|身份证/iu.test(words),'INPUT')
      requireWorld(++searches<=3,'LIMIT')
      const {sources}=await web.search({query:words,maxResults:8,...(route && {llmProvider:route})},signal)
      const rows=[]
      for (const s of sources) {
        const url=publicPage(s.url)
        if (!url || shown.some(x=>x.url===url.href) || known(url.href)) continue
        const title=tidy(s.title ?? url.hostname,80), about=tidy(s.snippet ?? s.summary,200)
        if (!usable(title+' '+about)) continue
        shown.push({url:url.href,host:url.hostname,title,about})
        rows.push({item:String(shown.length),title,site:url.hostname,...(about && {about}),
          ...(/^\d{4}-\d\d-\d\d/.test(s.publishedAt) && {date:s.publishedAt.slice(0,10)})})
        if (rows.length===5) break
      }
      return rows
    },
    async read(n) {
      const source=item(n)
      requireWorld(++pages<=3,'LIMIT')
      const page=await web.fetch({url:source.url},signal)
      requireWorld(page.statusCode===200 && publicPage(page.url)?.hostname===source.host,'PAGE')
      const text=excerpt(page.body)
      requireWorld(text.length>=40,'PAGE')
      source.read=true
      texts.push(text)
      return {title:source.title,site:source.host,text}
    },
    // A find is something that was really here, told in her own words.
    find(n,text) {
      const source=item(n)
      requireWorld((source.read || source.about.length>=20) && usable(text) && !copyCheck([...texts,source.about])(text),'INPUT')
      return {source:source.url,...(!source.read && {skimmed:true})}
    },
  }
}
