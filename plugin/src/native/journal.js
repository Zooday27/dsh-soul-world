// Native tool calls are journal publications, not offline cognition.
// Never expose database handles, absolute paths or mutation controls to DSH.
import { authorize, snapshot } from '../phase2/policy.js'
import { requireWorld } from '../phase2/ledger.js'
import { recoverEmotion } from '../phase3/interpret.js'
import { stageJournal } from '../phase3/journal.js'
import { journal, shareable, available } from '../phase5/context.js'
import { rhythm } from '../phase4/calendar.js'
import { dated, relation, search } from './notes.js'
import { innerJournal } from './inner.js'
import { albumJournal } from './album.js'
import { doing, shelfJournal } from './shelf.js'
import { zone } from './heart.js'

const nativeKinds = new Set(['memory','diary','discovery','routine','feeling','relationship','event','share','picture'])
// Same ancestry budget as the shared perspective. It leaves room for the
// rows derived from a note and for later notes that build on it.
const room = 112
const wording = row => row.social ? JSON.parse(row.body).text ?? '' : row.body

// alive() says whether she has days of her own. The usual rhythm of a day is
// then the fallback for what she is doing now.
export function nativeJournal({read,modify,writeAll,social,validate,validateNote=validate,acceptText,hosted=false,alive=()=>false}) {
  // The host keeps its own chats. There only her notes are written.
  const permitted=shareable
  function admit(view,turn) {
    requireWorld(!view.revoked && permitted(authorize(view,1,{cloud:true})),'NOT_READY')
    if (turn) {
      requireWorld(turn.mark===view.marks.length,'STALE')
      authorize(view,turn.input,{cloud:true})
    }
  }

  function begin(origin,text,local,seen) {
    read(view=>admit(view))
    const event=acceptText(origin,text,local)
    if (event.localOnly) return null
    return read(view=>{
      const turn={input:event.id,mark:view.marks.length,seen}
      admit(view,turn)
      seen.add(event.id)
      return turn
    })
  }

  function ancestry(view,ids) {
    const all=new Set(ids)
    for (const id of all) for (const parent of view.graph.edges.get(id)) all.add(parent)
    return all
  }

  // What a note is based on: the current message, the few before it in the
  // same chat, then the looked-up or earlier notes its text draws on. State
  // lines are background and never parents. If a related note already has a
  // long history of its own, leave out that link and never refuse the note.
  function evidence(view,turn,text,first=[]) {
    const seen=[...turn.seen]
    requireWorld(seen.every(id=>permitted(view.rows.get(id))),'STALE')
    // What was only shown from another chat counts when the note draws on it.
    const said=seen.filter(id=>view.rows.get(id).kind==='user' && !turn.aside?.has(id)).slice(-6)
    const parents=[...new Set([turn.input,...said])]
    let known=ancestry(view,parents)
    for (const id of first) {
      const next=ancestry(view,[...known,id])
      if (known.has(id) || next.size>room) continue
      parents.push(id)
      known=next
    }
    const others=seen.filter(id=>!known.has(id))
    if (!others.length) return parents
    // A mood and the event behind it hold the same words. Count them once.
    const place=new Map(), at=new Map()
    for (const row of view.rows.values()) {
      const words=row.kind!=='persona' && available(row) && wording(row)
      if (!words) continue
      if (!place.has(words)) place.set(words,place.size)
      at.set(row.id,place.get(words))
    }
    const strength=relation(text,[...new Set(others.filter(id=>at.has(id)).map(id=>at.get(id)))],[...place.keys()])
    const sources=others.map(id=>({id,score:strength[at.get(id)]??0})).filter(s=>s.score>0)
      .sort((a,b)=>b.score-a.score||b.id-a.id)
    for (const {id} of sources) {
      const next=ancestry(view,[...known,id])
      if (next.size>room || parents.length>=32) continue
      parents.push(id)
      known=next
    }
    return parents
  }

  // Project approved entries only, including before ranking by query. Notes
  // returned here are candidates for evidence. State lines are not.
  function inspect(turn,kind='state',query='') {
    return read(view=>{
      admit(view,turn)
      const at=social.now(), matches=[], mood=new Map(), habits=new Map()
      let routine,relationship,avatar
      const state={}
      if (kind==='state' && alive()) Object.assign(state,(({activity,availability})=>({activity,availability}))(rhythm(at,zone)))
      for (const row of view.rows.values()) {
        if (!row.social || !row.current || !permitted(row) || row.past) continue
        const data=JSON.parse(row.body)
        const type=data.type
        const take=()=>authorize(view,row.id,{cloud:true})
        if (kind==='state') {
          if (type==='p4-baseline') {
            take()
            const zone=rhythm(at,data)
            state.activity=zone.activity
            state.availability=zone.availability
          } else if (type==='emotion' && recoverEmotion({...data,at:row.created},at)) {
            mood.set(data.name,take)
          } else if (type==='p5-dsh-routine' && at-row.created<doing) {
            routine={take,text:data.text}
          } else if (type==='p5-dsh-relationship' || type==='relation') {
            relationship={take,text:(data.text??data.value).slice(0,100)}
          } else if (type==='p5-dsh-trait') {
            habits.set(data.facet,{take,text:data.value})
          } else if (type==='p5-dsh-avatar') {
            avatar={take,text:data.text.trim() || data.file}
          }
          continue
        }
        if (type!=='p5-dsh-'+kind && !(kind==='diary' && type==='p4-diary') &&
            !(kind==='life' && type==='life')) continue
        if (typeof data.text!=='string') continue
        matches.push({take,id:row.id,at:row.created,text:data.text,source:data.source,
          more:{...(data.source && {source:data.source}),...(data.skimmed && {read:'只看过摘要'}),...(data.day && {about:data.day})}})
      }
      if (kind==='state') {
        if (routine) {routine.take();state.activity=routine.text}
        if (relationship) {relationship.take();state.relationship=relationship.text}
        if (mood.size) state.mood=[...mood].slice(-3).map(([name,take])=>{take();return name})
        if (habits.size) state.habits=[...habits.values()].map(({take,text})=>{take();return text})
        if (avatar) {avatar.take();state.avatar=avatar.text.slice(0,60)}
        return state
      }
      const found=search(matches,query)
      const notes=found.notes.map(({take,id,at,text,more})=>{
        take()
        turn.seen.add(id)
        return {when:dated(at),text:text.slice(0,420),...more}
      })
      return found.matched || !notes.length ? notes : {matched:false,recent:notes}
    })
  }

  // What she wants to tell is meant for somebody, so it meets the rule for
  // messages. The rest stays here.
  function save(turn,kind,text,extra={}) {
    const fit=kind==='share' ? validate : validateNote
    requireWorld(nativeKinds.has(kind) && typeof text==='string' && text.trim(),'INPUT')
    return modify('SOCIAL',turn.input,cut=>{
      const view=snapshot(cut), rows=[], now=social.now()
      admit(view,turn)
      const input=authorize(view,turn.input,{cloud:true})
      fit(text,input.body)
      const parents=evidence(view,turn,text)
      requireWorld(parents.includes(input.id),'LINEAGE_LIMIT')
      // A source may have a newer version by now. It is still the source.
      for (const id of parents) requireWorld(permitted(authorize(view,id,{cloud:true,historical:true})),'DENIED')
      const add=journal(view,rows,social)
      const id=add('dsh-'+kind,{text,...extra},now,parents)
      if (kind==='feeling' || kind==='event') {
        if (kind==='feeling') requireWorld(social.names.has(extra.emotion),'INPUT')
        stageJournal(view,rows,[{actor:'life',text,created:now,inputs:[id],
          details:kind==='feeling'?{feeling:extra.emotion}:{}}],social,fit)
      } else if (kind==='relationship') {
        // Closing a promise or dispute also builds on the older row. If that
        // one has no room left, keep the note and skip the derived reading.
        const own=rows.length
        try {stageJournal(view,rows,[{actor:'role',id,text,created:now}],social,fit)}
        catch (error) {
          if (error.code!=='LINEAGE_LIMIT') throw error
          rows.length=own
        }
      }
      return {write:writeAll(rows),result:id}
    })
  }

  function check(turn,reply) {
    return read(view=>{
      admit(view,turn)
      if (reply!==undefined) validate(reply,view.rows.get(turn.input).body)
      return view.marks.length
    })
  }

  const parts={read,modify,writeAll,social,validate,validateNote,permitted,admit,evidence}
  const {known,...inner}=innerJournal(parts), {held,...album}=albumJournal(parts)
  return Object.freeze({...(hosted ? {} : {begin}),inspect,save,check,...inner,...album,...shelfJournal({read,social,wishes:inner.wishes,known,held})})
}
