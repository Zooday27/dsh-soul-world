// The journal side of her pictures: what each one shows, which one she wears on
// Discord and when that may change again. The pictures themselves are files.
import { authorize, snapshot } from '../phase2/policy.js'
import { available, journal } from '../phase5/context.js'
import { day } from '../phase4/calendar.js'

// How the owner calls themselves, and how people are called in her notes. The
// names go into no picture request.
const name="([\\p{Script=Han}·]{2,4}?|[A-Za-z][A-Za-z .'-]{1,24}?)"
const end='(?=[\\s，。,.!！?？、;；:：~～…（）()「」“”"]|吧|呢|呀|啊|哦|的|$)'
const own='(?:叫|名叫|的(?:名字|本名|全名|大名|真名)(?:叫|是))\\s*'
const said=[new RegExp('我'+own+name+end,'gu'),new RegExp('^(?:以后|平时)?(?:你?可以)?叫我'+name+'(?:吧|就好|就行)?[。.!！~～]?$','gu')]
const noted=[new RegExp('(?:主人|对方|他|她)'+own+name+end,'gu')]
const noName=/[我你您他她它谁啥哪]|什么|怎么/u

export function albumJournal({read,modify,writeAll,social,validateNote,permitted,admit,evidence}) {
  const mine=(view,type)=>[...view.rows.values()].filter(r=>r.origin?.startsWith('p3:p5-'+type+':') && r.current && permitted(r))
    .map(r=>({...JSON.parse(r.body),id:r.id,at:r.created}))
  const next=view=>{
    const last=[...view.rows.values()].findLast(r=>r.origin?.startsWith('p3:p5-avatar-hold:') && available(r))
    return last ? JSON.parse(last.body).until : 0
  }
  const change=(turn,fn)=>modify('SOCIAL',turn.input,cut=>{
    const view=snapshot(cut), rows=[]
    const result=fn(view,journal(view,rows,social))
    return rows.length ? {write:writeAll(rows),result} : {skip:true,result}
  })
  return {
    held:next,
    album:turn=>read(view=>{
      admit(view,turn)
      const pictures=new Map(mine(view,'dsh-picture').map(({file,text,at,id})=>[file,{text,at,id}]))
      return {pictures,avatar:mine(view,'dsh-avatar').at(-1) ?? null,next:next(view)}
    }),
    // Asked before anything is drawn, as the description will become a note.
    fits:(turn,text)=>read(view=>{
      admit(view,turn)
      validateNote(text,authorize(view,turn.input,{cloud:true}).body)
    }),
    called:turn=>read(view=>{
      admit(view,turn)
      const names=new Set()
      for (const row of view.rows.values()) {
        if (!row.body || row.kind!=='user' && !row.origin?.startsWith('p3:p5-dsh-')) continue
        const text=row.kind==='user' ? row.body : JSON.parse(row.body).text ?? ''
        for (const pattern of row.kind==='user' ? said : noted) for (const [,found] of text.matchAll(pattern))
          if (!noName.test(found)) names.add(found.trim())
      }
      return [...names]
    }),
    // The pause is spent before Discord is asked. Gives the time when it is too
    // soon. No pause lasts longer than a day, so one that does is a wrong clock.
    claimAvatar:(turn,pause)=>change(turn,(view,put)=>{
      admit(view,turn)
      const now=social.now(), until=next(view)
      if (until>now && until<=now+day) return until
      put('avatar-hold',{until:now+pause},now,[],true)
      return null
    }),
    holdAvatar:(turn,until)=>change(turn,(view,put)=>{put('avatar-hold',{until},social.now(),[],true)}),
    dress:(turn,{file,text})=>change(turn,(view,put)=>{
      admit(view,turn)
      const from=mine(view,'dsh-picture').findLast(p=>p.file===file)
      put('dsh-avatar',{file,text},social.now(),evidence(view,turn,text,from ? [from.id] : []))
    }),
  }
}
