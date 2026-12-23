// Word matching and local time for short notes. No model or network. Chinese
// has no spaces, so neighbouring characters act as words. A few short lists
// keep that from splitting a real word or joining two that only stand together.
const fold=text=>text.normalize('NFKC').toLowerCase()
const words=list=>new Set(list.split(' '))

// These only hold a sentence together. Nothing else ends a word.
const filler=new Set('的了着过地得和与跟及或是有没不也都就才还又再很太更最被把给为从以于而但因所如若其此之吗呢吧呀啊嘛么哦嗯啦哈呗我你您他她它们咱这那哪谁什怎几在只些')
// These do so too, but as often they are half of a word: 上海, 可乐, 小说. Only
// two of them side by side, as in 想去, say nothing by themselves.
const light=new Set('上下里中前后来去会能可要想说讲问叫做让使请时候条件次个多少对向到')
// Never the beginning or the end of a word that no list here knows.
const particle=new Set('的了着吗呢吧呀啊嘛么哦嗯啦哈呗我你您他她它们')
// Words with such a character, or with one that means something else alone.
// They are taken whole, in a question and in a note.
const whole=words('条件 问候 去向 目的 了解 着急 着凉 着火 过敏 过年 过期 过节 过夜 难过 经过 通过 过程 地方 地铁 地图 地址 地震 地板 地毯 地球 地区 地点 地理 地下 土地 当地 外地 场地 草地 基地 工地 '+
  '得分 得意 心得 获得 和平 和好 和服 和尚 暖和 参与 跟踪 及时 及格 埃及 是非 有趣 有名 有效 有机 拥有 有钱 有毒 没用 没钱 没收 不安 不满 '+
  '成都 首都 都市 京都 就业 成就 就诊 就医 就读 才华 人才 天才 才艺 口才 还款 还钱 归还 还书 再见 再婚 太阳 太太 太极 太空 更新 更换 更衣 被子 被套 棉被 被单 把手 把握 拖把 '+
  '行为 作为 为难 服从 从容 原因 基因 病因 厕所 场所 诊所 所长 酒吧 网吧 吧台 哈欠 茶几 几何 在乎 实在 存在 在线 自在 吉他 其他 '+
  '上海 海关 海报 海鲜 海南 湖南 湖北 河南 河北 山东 山西 云南 花生 花费 花钱 棉花 烟花 书房 书店 书包 书架 书桌 书法 读书 证书 秘书 图书 车站 车票 车库 酒店 药店 雨伞 雪糕 球鞋 门票 门口 '+
  '部门 专门 热门 关门 开门 灯泡 起床 床单 鱼缸 茶叶 菜单 病房 面包 钱包 红包 包子 香菜 可爱 可怕 开会 机会 社会 约会 聚会 晚会')
const joined=new RegExp([...whole].join('|'),'gu')

// How something is asked, not what it is about.
const asking=/(?:还|有没有)?记(?:不记)?得|知不知道|知道|告诉|什么时候|为什么|有关|关于|哪[天年月里儿位]|几[天点号月岁年]|多[大久长高远]/gu
const aside=/(?:怎么|怎|什么)样|是不是|有没有|会不会|能不能|可不可以|要不要|想不想|可以|可能|应该|需要|想要|以[前后]|之[前后]|后来|(?<!小)时候|有时|[这那上下每一两几]次|刚[才刚]|[这那哪]家(?!人|里)|[这那哪几每一两二三四五六七八九十]+(?!条件|头发|头像|部分|部门|本子|个人|个子|个性|台风|位置)[只个条件位种张本杯部双台辆句段份块片场头匹首幅盆把瓶碗盒袋串颗棵朵]/gu
const naming=/(?:叫|取|起)?(?:什么|啥)?(?:名字|名称|称呼|外号|昵称)|叫(?:什么|啥)/gu
const named=/叫|名|称|外号/u
// Said in many notes and seldom the point. Alone in a question they do count.
const general=/^(?:主人|对方|自己|喜欢|觉得|事情|东西|一起|开心|有空|没空|有事|没事|最近|平时|现在|小时候|[今明昨后前当每][天晚]|[去今明]年|[上下这本]周|周[一二三四五六日天末]|星期|[早晚]上|[上中下]午)$/u

// Often a word by itself: a thing, or something one does or is. Any other
// character that is left over between two words is no word of its own.
const things=new Set('猫狗鸟鱼兔龟花草树饭菜肉茶酒药车书笔歌琴棋球伞包鞋帽裤裙床灯门窗桌碗杯锅山河湖海雨雪病钱糖盐烟蛋虾汤粥')
const doing=new Set('住怕恨爱养吃喝学弹唱跳画写读看听买卖借丢修洗睡醒哭笑累困饿渴疼冷热忙凶胖瘦酸甜苦辣咸贵')
const modal=new Set('会能可要想去来')
const before=new Set([...doing,...'带拿喂送找开打'])
const after=new Set([...before,...'去来会能要想叫住放停掉跑坏好上里'])
const most=8, budget=1600

// Each word with its weight. clear says whether it can establish a match by
// itself, common that it can only do so when nothing else was said.
function terms(text) {
  const out=new Map(), folded=fold(text)
  const add=(term,weight,clear,common=false)=>{
    if (!(out.get(term)?.weight>=weight)) out.set(term,{weight,clear,common})
  }
  // A single character set apart by whoever asks is meant as a word.
  const typed=new Set(folded.match(/(?<!\p{Script=Han})\p{Script=Han}(?!\p{Script=Han})/gu))
  if (folded.includes('小时候')) add('小时候',4,true,true)
  for (const run of folded.replace(asking,' ').replace(aside,' ').replaceAll('小时候',' ')
    .match(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? []) {
    if (!/\p{Script=Han}/u.test(run)) {
      add(run,run.length>1?4:0.5,run.length>1)
      continue
    }
    const chars=[...run], taken=[]
    for (let i=1;i<chars.length;i++) {
      const pair=chars[i-1]+chars[i]
      if (taken[i-1]===undefined && (whole.has(pair) || general.test(pair))) taken[i-1]=taken[i]=i
    }
    const edge=i=>i<0 || i>=chars.length || taken[i]!==undefined || filler.has(chars[i]) ||
      modal.has(chars[i]) && doing.has(chars[i+1])
    let alone
    for (const [i,ch] of chars.entries()) {
      if (!edge(i) && !light.has(ch)) {
        const thing=things.has(ch) && (edge(i-1) || before.has(chars[i-1])) && (edge(i+1) || after.has(chars[i+1]))
        const own=typed.has(ch) || thing || doing.has(ch) && edge(i-1) && edge(i+1)
        alone||=own
        add(ch,own?3:0.5,own,!typed.has(ch) && !thing)
      }
      if (!i) continue
      const last=chars[i-1], pair=last+ch, left=edge(i-1), right=edge(i)
      if (taken[i] && taken[i]===taken[i-1]) add(pair,4,true,general.test(pair))
      else if (!left && !right) add(pair,...(light.has(last) && light.has(ch) ? [1,false] : [4,true]))
      else if (left!==right) {
        // Two characters and nothing else, such as 过劳, are a word after all.
        const whole=chars.length===2 && !alone && !particle.has(left?last:ch) && !light.has(left?ch:last)
        add(pair,...(whole ? [4,true] : [1,false]))
      }
    }
  }
  return out
}

// Rare words count for more. A word that very many notes share cannot
// establish a match, unless a question has no other word to go by.
function rate(wanted,texts,limit,question) {
  const found=texts.map(()=>({score:0,clear:false,common:0}))
  // A single character inside a longer word is not that word: 花 is not in 花生.
  const loose=texts.map(s=>s.replace(joined,' '))
  const list=[...wanted].map(([term,rest])=>{
    const hits=[]
    ;([...term].length===1 ? loose : texts).forEach((s,i)=>{if (s.includes(term)) hits.push(i)})
    return {...rest,hits,rare:hits.length<=limit}
  })
  const said=list.some(w=>w.clear && !w.common)
  const vague=question && !list.some(w=>w.clear && w.rare && !w.common)
  for (const {weight,clear,common,hits,rare} of list) for (const i of hits) {
    found[i].score+=(said && common ? weight/4 : weight)*Math.log(1+texts.length/hits.length)
    if (!clear) continue
    if (!common) found[i].clear||=rare || vague
    else if (question && !said) found[i].common++
  }
  // Nothing but everyday words was said. Then the notes that hold most of them.
  const best=found.reduce((most,f)=>Math.max(most,f.common),0)
  if (best) for (const f of found) f.clear||=f.common===best
  return found
}

function within(chosen,limit) {
  let room=budget
  const kept=[]
  for (const note of chosen) {
    if (kept.length===limit) break
    const size=Math.min(420,note.text.length)
    if (kept.length && size>room) continue
    room-=size
    kept.push(note)
  }
  return kept
}

// The same sentence written twice is one memory.
export const sentence=note=>fold(note.text).trim()+'\n'+(note.source??'')
// Then the latest date counts.
function unrepeated(notes) {
  const once=new Map()
  for (const n of notes) {
    const key=sentence(n)
    once.delete(key)
    once.set(key,n)
  }
  return [...once.values()]
}

// What has anything to do with the question, the best first. clear says that a
// note really fits. "X 的名字" is about X. Notes that name something rank first then.
function ranking(notes,query) {
  const subject=terms(query.replace(naming,' '))
  const about=[...subject.values()].some(t=>t.clear)
  const wantsName=about && query.search(naming)>=0
  const texts=notes.map(n=>fold(n.text))
  return rate(about?subject:terms(query),texts,Math.max(2,texts.length/2),true).map((r,i)=>({...r,note:notes[i],i,
    score:r.score+(wantsName && r.clear && named.test(texts[i])?4:0)}))
    .filter(r=>r.score>0).sort((a,b)=>b.score-a.score||b.i-a.i)
}

// notes are oldest first. The answer keeps that order, so the last word on
// a subject comes last. matched is false when nothing clearly fits.
export function search(notes,question='',limit=most) {
  const query=question.slice(0,200), unique=unrepeated(notes)
  const place=new Map(unique.map((n,i)=>[n,i]))
  const ordered=list=>within(list,limit).sort((a,b)=>place.get(a)-place.get(b))
  const latest=[...unique].reverse()
  if (!query.trim()) return {matched:true,notes:ordered(latest)}
  const ranked=ranking(unique,query), hits=ranked.filter(r=>r.clear)
  if (!hits.length) return {matched:false,notes:ordered([...new Set([
    ...ranked.slice(0,4).map(r=>r.note),...latest])])}
  // Of equal matches also keep the first. It usually introduces the thing.
  const first=hits.filter(r=>r.score===hits[0].score).at(-1)
  return {matched:true,notes:ordered([...new Set([hits[0],first,...hits])].map(r=>r.note))}
}

// The same judgement for the owner's page: everything that fits, the best
// first, not only what a chat has room for.
export function lookup(notes,question) {
  const ranked=ranking(unrepeated(notes),question.slice(0,200)), hits=ranked.filter(r=>r.clear)
  return {matched:hits.length>0,notes:(hits.length ? hits : ranked.slice(0,4)).map(r=>r.note)}
}

// How far a new text draws on each earlier one, 0 for not at all. Words that
// turn up everywhere, such as a name used in most notes, prove nothing.
export function relation(text,candidates,all) {
  const texts=all.map(fold)
  const shared=[...terms(text)].filter(([term,{common}])=>!common && candidates.some(i=>texts[i].includes(term)))
  return rate(shared,texts,Math.max(8,texts.length/3),false).map(r=>r.clear?r.score:0)
}

const two=n=>String(n).padStart(2,'0')
export function dated(at) {
  const d=new Date(at)
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes())
}
export function clockLine(at) {
  const d=new Date(at)
  return '现在是'+d.getFullYear()+'年'+(d.getMonth()+1)+'月'+d.getDate()+'日 星期'+
    '日一二三四五六'[d.getDay()]+' '+two(d.getHours())+':'+two(d.getMinutes())+'。'
}
