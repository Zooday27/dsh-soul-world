// The journal side of the owner's page. It only reads, everything from one look
// at the store. now says whether a note still counts, tag says so in words: a
// memory that was not written down again since, a feeling that has not faded,
// the latest view of the relationship. The rules are those by which she herself
// finds a note or no longer does.
import { authorize } from '../phase2/policy.js'
import { recoverEmotion } from '../phase3/interpret.js'
import { hour } from '../phase4/calendar.js'
import { available, records, shareable } from '../phase5/context.js'
import { allowance } from '../phase5/proactive.js'
import { containsSecret } from '../security/secret-scan.js'
import { midnight, zone } from './heart.js'
import { fading, needed } from './inner.js'
import { sentence } from './notes.js'
import { sourceLink } from './web.js'

export const kinds=['memory','feeling','relationship','event','routine','diary','discovery','share','trait','lean','picture','avatar']
// What she says she is doing counts for three hours.
export const doing=3*hour

export function shelfJournal({read,social,wishes,known,held}) {
  // Oldest first. gone counts what was withdrawn or deleted. Its words are not shown.
  function entries(view) {
    const notes=[]
    let gone=0
    for (const row of view.rows.values()) {
      const kind=/^p3:p5-dsh-([a-z]+):/.exec(row.origin ?? '')?.[1]
      if (!kinds.includes(kind)) continue
      if (!available(row)) {gone++;continue}
      const {text,value,why,emotion,source,skimmed,day,after,file,facet,days}=JSON.parse(row.body)
      notes.push({row,id:row.id,kind,at:row.created,text:text ?? value,why,emotion,source,skimmed,day,after,file,facet,days:days?.length})
    }
    return {notes,gone}
  }

  // A feeling lasts as long as the mood that was read from it.
  function lively(view,at) {
    const ids=new Set()
    for (const row of view.rows.values()) {
      if (!row.origin?.startsWith('p3:emotion:') || !row.current || !available(row)) continue
      const mood=JSON.parse(row.body)
      if (recoverEmotion({...mood,at:row.created},at)) for (const id of view.rows.get(mood.source)?.inputs ?? []) ids.add(id)
    }
    return ids
  }

  // What became of the things she wanted to tell.
  function outcomes(view,at) {
    const out=new Map(wishes(view,at).map(({id})=>[id,[true,'还没说']]))
    for (const r of records(view,'p5-decision')) if (r.trigger) out.set(r.trigger,[false,'后来没有说'])
    const results=new Map(records(view,'p5-result').map(r=>[r.attempt,r.result]))
    for (const r of records(view,'p5-attempt')) out.set(r.trigger,[false,
      {SENT:'发私信说了',FAILED:'私信没有发出去'}[results.get(r.id)] ?? '发过私信，没能确认送到'])
    for (const r of records(view,'p5-told')) out.set(r.share,[false,'在聊天里说了'])
    return out
  }

  // Later notes decide about earlier ones, so this goes from the end.
  function judge(view,notes,at) {
    const felt=lively(view,at), told=outcomes(view,at), heads=new Map(), said=new Set(), later=new Map()
    const rules={
      feeling:n=>felt.has(n.id) ? [true,'还在'] : [false,'已经过去'],
      relationship:(n,newest)=>newest ? [true,'现在的看法'] : [false,'以前的看法'],
      routine:(n,newest)=>newest && at-n.at<doing ? [true,'正在做'] : [false,'已经过去'],
      avatar:(n,newest)=>newest ? [true,'正在用'] : [false,'以前用过'],
      trait:(n,newest)=>newest ? [true,'现在这样'] : [false,'后来变了'],
      lean(n,newest) {
        const settled=heads.get('trait'+n.facet)
        if (settled) return [false,settled.text===n.text ? '已经养成' : '没有继续']
        if (!newest) return [false,'后来又记过']
        return at-n.at<fading ? [true,`还在琢磨，${n.days}/${needed} 天`] : [false,'没有继续']
      },
      share:n=>told.get(n.id) ?? (n.after && midnight(n.after)+8*hour>at ? [true,n.after+' 以后再说'] : [false,'过了几天，没有说']),
    }
    for (const n of notes.toReversed()) {
      // What she cannot look up herself decides about nothing.
      const out=!shareable(n.row) ? '只留在本机' : !n.row.current ? '有了新的版本' : n.row.past && '很早以前的'
      if (out) {
        Object.assign(n,{now:false,tag:out})
        continue
      }
      const head=n.kind+(n.facet ?? ''), key=n.kind+sentence(n), newest=!heads.has(head), again=said.has(key)
      if (newest) heads.set(head,n)
      said.add(key)
      const rule=rules[n.kind] ?? (()=>again ? [false,'后来又记过'] : [true,n.kind==='memory' ? '在用' : ''])
      ;[n.now,n.tag]=rule(n,newest)
      // One that was written with this one in view, and so may say it anew.
      if (n.kind==='memory') {
        n.later=later.get(n.id)
        for (const id of n.row.inputs) if (!later.has(id)) later.set(id,n.at)
      }
    }
  }

  // What is on record about writing first in Discord. null when that was never switched on.
  function reach(view,at) {
    if (!records(view,'p5-policy').length) return null
    const {settings,used,quiet,last}=allowance(view,at,{...zone,id:1})
    const result=last && (records(view,'p5-result').findLast(r=>r.attempt===last.id)?.result ?? 'UNCERTAIN')
    return {on:settings.enabled,used,limit:settings.limit,quiet:settings.quiet,resting:quiet,last:last ? {at:last.at,result} : null}
  }

  // choose picks from all the notes. show hands one out, after the check that
  // every reader of the store has to pass, or gives null. The rest is what the
  // overview needs beside them, so that it does not look a second time.
  return {shelf:choose=>read(view=>{
    const at=social.now(), {notes,gone}=entries(view)
    judge(view,notes,at)
    const show=({row,source,...note})=>{
      try {authorize(view,row.id,{historical:true})} catch {return null}
      const veiled=[note.text,note.why].some(s=>s && containsSecret(s))
      return {...note,...(veiled ? {text:'',why:undefined,veiled} : {source:source && sourceLink(source) || undefined})}
    }
    return choose({notes,gone,reach:reach(view,at),change:held(view),turn:known.turn(view),
      spent:date=>known.spent(view,date),muted:()=>known.muted(view),grounded:()=>known.grounded(view),
      talk:[...view.rows.values()].filter(r=>r.kind==='user' || r.origin?.startsWith('p3:p5-dsh-reply:')).length},show)
  })}
}
