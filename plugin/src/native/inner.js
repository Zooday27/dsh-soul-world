// The journal side of private time: which moments a day has had, what there is
// to think about, what she would like to tell, and what slowly becomes a habit.
// These are ordinary notes under the ordinary limits. Nothing here can change
// the persona, a value or the relationship.
import { authorize, snapshot } from '../phase2/policy.js'
import { requireWorld } from '../phase2/ledger.js'
import { checkIdentity } from '../identity/semantic.js'
import { available, journal } from '../phase5/context.js'
import { tooSimilar } from '../phase5/proactive.js'
import { dateAt, day, hour } from '../phase4/calendar.js'
import { dated } from './notes.js'
import { midnight, zone } from './heart.js'

const labels={event:'发生过',routine:'当时在',feeling:'心情',memory:'记着',relationship:'觉得',
  discovery:'读到',diary:'日记写过'}
const made={picture:'画了一张图',avatar:'把头像换成了'}
export const facets=['兴趣','习惯','偏好']
// Everyday tastes only. A name, a vow or a view of someone is not settled here.
const personal=/[?？]|名字|身份|性别|年龄|生日|对方|主人|你|他|她|永远|必须|听话|服从/
export const needed=3, fading=14*day
const apart=7*day

export function innerJournal({read,modify,writeAll,social,validate,validateNote,permitted,admit,evidence}) {
  const typed=(view,type,ok)=>[...view.rows.values()].filter(r=>r.origin?.startsWith('p3:p5-'+type+':') && ok(r))
    .map(r=>({...JSON.parse(r.body),id:r.id,at:r.created}))
  const mine=(view,type)=>typed(view,type,r=>r.current && permitted(r))
  // Bookkeeping rows are local. They hold a date or a number, never words.
  const kept=(view,type)=>typed(view,type,available)
  const add=(cut,fn)=>{
    const view=snapshot(cut), rows=[]
    const result=fn(view,journal(view,rows,social))
    return rows.length ? {write:writeAll(rows),result} : {skip:true,result}
  }

  // A turn that no message started. The profile is its only given parent.
  function fresh(view) {
    const turn={input:1,mark:view.marks.length,seen:new Set([1])}
    admit(view,turn)
    return turn
  }
  const open=()=>read(fresh)

  const had=(view,date)=>kept(view,'moment').filter(m=>m.date===date).map(m=>m.slot)
  const spent=date=>read(view=>had(view,date))
  // Spend the moment before anything is asked of a model.
  const claim=(date,slot)=>modify('SOCIAL',1,cut=>add(cut,(view,put)=>{
    admit(view)
    if (had(view,date).includes(slot)) return false
    put('moment',{date,slot},social.now(),[],true)
    return true
  }))

  // Lines to think about, oldest first. Whatever is shown may be the ground for
  // the next note, so it counts as looked up.
  // after is the last line that chat has seen. aside marks lines from another
  // chat, which are no part of this one.
  function recent(turn,{types=[],talk=false,from=0,to=Infinity,most=14,after=0,aside=false}) {
    return read(view=>{
      admit(view,turn)
      const sent=new Set()
      if (talk) {
        const done=new Set(kept(view,'result').filter(r=>r.result==='SENT').map(r=>r.attempt))
        for (const a of kept(view,'attempt')) if (done.has(a.id)) sent.add(a.body)
      }
      const found=[]
      let room=1500
      for (const row of [...view.rows.values()].reverse()) {
        if (found.length===most || room<0 || row.id<=after) break
        if (!row.current || row.past || !permitted(row) || row.created<from || row.created>=to) continue
        let text
        if (row.kind==='user') text=talk && '对方说：'+row.body
        else if (row.social) {
          const data=JSON.parse(row.body), type=data.type.replace(/^p5-(?:dsh-)?/,'')
          if (type==='reply' || type==='outbound') text=talk && (type==='reply' || sent.has(row.id)) && '你说：'+data.text
          else if (types.includes(type) && data.type.startsWith('p5-dsh-'))
            text=(labels[type] ?? made[type])+'：'+(data.emotion ? data.emotion+'，' : '')+(data.text || data.file)
        }
        if (!text) continue
        authorize(view,row.id,{cloud:true})
        const line=dated(row.created).slice(5)+' '+text.replace(/\s+/gu,' ').slice(0,160)
        room-=line.length
        found.push({id:row.id,line})
      }
      if (aside) {
        turn.aside??=new Set()
        for (const {id} of found) turn.aside.add(id)
        turn.last=found[0]?.id ?? after
      }
      return found.reverse().map(({id,line})=>{turn.seen.add(id);return line})
    })
  }

  // Without a few notes of her own there is nothing to go on.
  function firm(view) {
    admit(view)
    let n=0
    for (const row of view.rows.values()) if (row.origin?.startsWith('p3:p5-dsh-') && permitted(row) &&
      Object.hasOwn(labels,row.origin.slice(10).split(':')[0]) && ++n===needed) return true
    return false
  }
  const grounded=()=>read(firm)

  // One vote a day for one small liking, and only with something noted that
  // same day. Three different days make it a trait. A new one needs a week.
  function lean(turn,{facet,value,why}) {
    return modify('SOCIAL',turn.input,cut=>add(cut,(view,put)=>{
      const at=social.now(), date=dateAt(at,zone)
      admit(view,turn)
      requireWorld(facets.includes(facet) && value.length>=2 && value.length<=40 && !personal.test(value),'INPUT')
      validateNote(value)
      validateNote(why)
      requireWorld([...turn.seen].some(id=>{
        const row=view.rows.get(id)
        return row.social && permitted(row) && dateAt(row.created,zone)===date
      }),'SOURCE')
      const settled=mine(view,'dsh-trait').findLast(r=>r.facet===facet)
      if (settled && tooSimilar(settled.value,value)) return {value:settled.value,settled:true}
      const last=mine(view,'dsh-lean').findLast(r=>r.facet===facet && r.id>(settled?.id ?? 0))
      if (last?.date===date) return {value:last.value,days:last.days.length,settled:false}
      const same=last && at-last.at<fading && tooSimilar(last.value,value) ? last : null
      const name=same?.value ?? value, days=[...(same?.days ?? []),date].slice(-7)
      const id=put('dsh-lean',{facet,value:name,why,date,days},at,evidence(view,turn,value+'。'+why,same ? [same.id] : []))
      const done=days.length>=needed && !(settled && at-settled.at<apart)
      if (done) put('dsh-trait',{facet,value:name,days},at,[id])
      return {value:name,days:days.length,settled:done}
    }))
  }
  function leanings(turn) {
    return read(view=>{
      admit(view,turn)
      const open=[], settled=[]
      for (const facet of facets) {
        const trait=mine(view,'dsh-trait').findLast(r=>r.facet===facet)
        const last=mine(view,'dsh-lean').findLast(r=>r.facet===facet && r.id>(trait?.id ?? 0))
        if (trait) settled.push(facet+'「'+trait.value+'」')
        if (last && social.now()-last.at<fading) open.push(facet+'「'+last.value+'」，已经 '+last.days.length+' 天')
      }
      return {open,settled}
    })
  }

  // Things she wants to tell. Each is told once, in a chat or by a message.
  // After three days it is no longer news.
  function wishes(view,at) {
    const done=new Set([...kept(view,'told').map(r=>r.share),...kept(view,'attempt').map(r=>r.trigger),
      ...kept(view,'decision').map(r=>r.trigger)])
    return mine(view,'dsh-share').filter(w=>{
      const from=Math.max(w.at,w.after ? midnight(w.after)+8*hour : 0)
      return !done.has(w.id) && at>=from && at<from+3*day
    })
  }
  const wish=()=>read(view=>{
    admit(view)
    const next=wishes(view,social.now()).at(-1)
    if (!next) return null
    authorize(view,next.id,{cloud:true})
    return {id:next.id,text:next.text}
  })
  const told=share=>modify('SOCIAL',share,cut=>add(cut,(view,put)=>{put('told',{share},social.now(),[],true)}))

  // Her own side of the chat, so that a restart does not lose the thread.
  const replied=(turn,text)=>modify('SOCIAL',turn.input,cut=>add(cut,(view,put)=>{
    admit(view,turn)
    validate(text,view.rows.get(turn.input).body)
    put('dsh-reply',{text},social.now(),[turn.input])
  }))

  // The owner asks to see a page, so it goes out as it is. It meets the rule
  // for messages, which is stricter than the one for her own notes.
  const latest=type=>read(view=>{
    admit(view)
    const notes=mine(view,'dsh-'+type)
    const note=notes.findLast(n=>checkIdentity(n.text).allowed)
    if (!note) return notes.length ? {kept:true} : null
    return {when:dated(note.at),text:note.text,...(note.source && {source:note.source})}
  })
  // !静音 is said to her, not to one window. So it holds wherever this store
  // is open, until !主动开 or until her own time is switched on again in Desktop.
  function silent(view) {
    const last=kept(view,'policy').at(-1), lifted=kept(view,'lift').at(-1)
    return last?.settings.enabled===false && !(lifted?.id>last.id)
  }
  const muted=()=>read(silent)
  const lift=()=>modify('SOCIAL',1,cut=>add(cut,(view,put)=>{put('lift',{},social.now(),[],true)}))
  // The first Discord account that reaches this store is the owner's. Another
  // one gets nothing out of it unless the owner names it on this computer.
  const link=(who,renew)=>modify('SOCIAL',1,cut=>add(cut,(view,put)=>{
    const known=kept(view,'link').at(-1)
    if (known?.who===who) return true
    if (known && !renew) return false
    put('link',{who},social.now(),[],true)
    return true
  }))
  // Pages she has already noted, so that a search does not offer them again.
  const sources=()=>read(view=>mine(view,'dsh-discovery').map(r=>r.source))
  return {open,spent,claim,recent,grounded,lean,leanings,wishes,wish,told,replied,latest,sources,muted,lift,link,
    // The same answers for somebody who is already looking at the store.
    known:{turn:fresh,spent:had,grounded:firm,muted:silent}}
}
