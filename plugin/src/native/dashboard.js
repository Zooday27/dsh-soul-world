// The owner's page about her in the window of DSH Desktop: how she is, what is
// left of the day, her notes, her days and her pictures. Everything here only
// looks. No setting and no record changes, and a store that is not there yet is
// not made for it. What stands in a settings file, a key and the written
// background never come here. The words around it are in src/client.
import { mostFailed } from '../model/image-budget.js'
import { requireWorld } from '../phase2/ledger.js'
import { dateAt } from '../phase4/calendar.js'
import { ahead, midnight, moments, zone } from './heart.js'
import { lookup } from './notes.js'
import { drawingLine } from './pictures.js'
import { kinds } from './shelf.js'

const aDay=24*3600000, longest=300
const recent=(notes,most,...wanted)=>notes.filter(n=>wanted.includes(n.kind)).slice(-most).reverse()
const instant=n=>n===undefined || Number.isSafeInteger(n) && n>=0
const word=error=>/^[A-Z_]{2,32}$/.test(error?.code ?? error?.message) ? error.code ?? error.message : 'ERROR'

// store gives {journal,path,near,away}, null where there is none yet, and throws
// when it does not open. look has the lines of the settings page. Given what was
// just seen of the day, it does not ask the store again.
export function dashboard({look,settings,folder,store,studio,drawing,now=Date.now}) {
  // One picture service that is not set up or broken leaves the rest as it is.
  const attempts=()=>{try {return studio.tries()} catch {return []}}

  function present() {
    const at=now(), {autonomy:on,dataDir}=settings(), time=stamp=>Number.isFinite(stamp) ? stamp : null
    let world,trouble,day,hers
    // The rest of the overview does not need the store. The lines tell why it did not open.
    try {world=store()} catch (error) {trouble=word(error)}
    world?.journal.shelf((all,show)=>{
      day=all
      const {notes,reach,gone,talk,change}=all, count=Object.fromEntries(kinds.map(kind=>[kind,0]))
      for (const n of notes) count[n.kind]++
      const now=notes.filter(n=>n.now), last=kind=>{const n=now.findLast(n=>n.kind===kind);return n ? show(n) : null}
      hers={reach,gone,talk,change,count,feelings:recent(now,3,'feeling').map(show).filter(Boolean),habits:recent(now,3,'trait').map(show).filter(Boolean),
        doing:last('routine'),relationship:last('relationship'),diary:last('diary'),avatar:last('avatar')}
    })
    const out={on,lines:look(day),drawing:drawing(),tries:mostFailed,resets:midnight(dateAt(at+aDay,zone)),
      place:{custom:!!dataDir,path:world?.path ?? folder(),...(world && {desktop:time(world.near.last()),discord:time(world.away.last())})}}
    if (!world) return {...out,trouble}
    const date=dateAt(at,zone), spent=day.spent(date), muted=day.muted()
    const next=ahead(at,(d,slot)=>day.spent(d).includes(slot)), start=midnight(next.tomorrow ? dateAt(at+aDay,zone) : date)
    return {...out,...hers,muted,
      slots:moments.map(({slot,kind,from,to})=>({slot,kind,from:midnight(date)+from,to:midnight(date)+to,had:spent.includes(slot)})),
      next:on && !muted ? {slot:next.slot,from:start+next.from,to:start+next.to} : null,
      // The very state that she is told herself.
      state:world.journal.inspect(day.turn)}
  }

  // All her notes, the newest first, or those that answer a question, the best
  // first. The question is weighed as in her own soul_recall.
  function browse({kinds:wanted=[],query='',state='',from,to,most=30}) {
    requireWorld(Array.isArray(wanted) && wanted.every(k=>kinds.includes(k)) && typeof query==='string' && query.length<=200 &&
      ['','now','old'].includes(state) && instant(from) && instant(to) && Number.isSafeInteger(most) && most>0,'INPUT')
    const world=store()
    if (!world) return {total:0,matched:true,notes:[]}
    return world.journal.shelf(({notes},show)=>{
      const chosen=notes.filter(n=>(!wanted.length || wanted.includes(n.kind)) && (!state || n.now===(state==='now')) &&
        (from===undefined || n.at>=from) && (to===undefined || n.at<to))
      const asked=chosen.map(n=>({note:n,source:n.source,text:[n.emotion,n.text,n.why].filter(Boolean).join('，')}))
      const found=query.trim() ? lookup(asked,query) : {matched:true,notes:asked.reverse()}
      return {total:found.notes.length,matched:found.matched,
        notes:found.notes.slice(0,Math.min(most,longest)).map(({note})=>show(note)).filter(Boolean)}
    })
  }

  function days() {
    const world=store(), empty={diary:[],events:[],moods:[],habits:[],open:[],found:[],count:{}}
    return !world ? empty : world.journal.shelf(({notes},show)=>{
      const some=(...args)=>recent(notes,...args).map(show).filter(Boolean), count={}
      for (const n of notes) count[n.kind]=(count[n.kind] ?? 0)+1
      const still=kind=>notes.filter(n=>n.kind===kind && n.now).reverse().map(show).filter(Boolean)
      return {diary:some(6,'diary'),events:some(10,'event','routine'),moods:some(16,'feeling','relationship'),
        habits:still('trait'),open:still('lean'),found:some(8,'discovery'),count}
    })
  }

  // Every file in the one folder, and every picture that is only a note any more.
  function gallery({most=24}) {
    requireWorld(Number.isSafeInteger(most) && most>0,'INPUT')
    const world=store(), files=world ? studio.files() : []
    const seen=new Map(files.map(({name,at})=>[name,{name,at,here:true}]))
    world?.journal.shelf(({notes},show)=>{
      for (const n of notes) {
        const note=(n.kind==='picture' || n.kind==='avatar') && show(n)
        if (!note?.file) continue
        const known=seen.get(note.file) ?? {name:note.file,here:false}
        seen.set(note.file,{...known,...(n.kind==='picture' ? {at:note.at,text:note.text,veiled:note.veiled} :
          {at:known.at ?? note.at,text:known.text ?? note.text,worn:n.now ? 'now' : 'before'})})
      }
    })
    const all=[...seen.values()].sort((a,b)=>b.at-a.at || (a.name<b.name ? 1 : -1))
    return {total:all.length,pictures:all.slice(0,Math.min(most,longest)),
      tries:attempts().slice(0,8).map(r=>({at:r.at,ok:r.result==='OK',text:drawingLine(r)}))}
  }

  const parts={present,browse,days,gallery}
  return Object.freeze({
    // Gives what the page asked for, or the word for what is wrong with the store.
    show({part,...ask}) {
      requireWorld(Object.hasOwn(parts,part),'INPUT')
      try {return {at:now(),...parts[part](ask)}}
      catch (error) {
        if (error.code==='INPUT') throw error
        return {at:now(),trouble:word(error)}
      }
    },
    // By its name alone, and only out of that folder.
    picture(name) {
      requireWorld(store(),'PICTURE_UNKNOWN')
      return studio.load(name)
    },
  })
}
