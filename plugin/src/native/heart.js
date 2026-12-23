// Her own time. A few private moments a day, each at most once and none of
// them owed. The clock decides when one may happen, the journal remembers that
// it did, so a restart never repeats one. Switching off stops a running one.
import { createHash } from 'node:crypto'
import { dateAt, day, hour } from '../phase4/calendar.js'

const minute=60000
// UTC+8, the same household clock as the life calendar.
export const zone=Object.freeze({offset:480})
export const midnight=date=>Date.parse(date+'T00:00:00Z')-zone.offset*minute
const instant=(date,time)=>midnight(date)+time
const clock=now=>now-instant(dateAt(now,zone),0)
export const resting=now=>clock(now)<7*hour || clock(now)>=23*hour

// Nothing between 23:00 and 07:00. The day ends with a page, if there is one.
export const moments=Object.freeze([
  {slot:'morning',kind:'live',from:9.5*hour,to:12*hour},
  {slot:'reading',kind:'read',from:14*hour,to:17.5*hour},
  {slot:'evening',kind:'live',from:18.5*hour,to:20.5*hour},
  {slot:'diary',kind:'diary',from:21.5*hour,to:23*hour},
])
// A different minute each day, the same one after a restart. It always leaves
// the last fifth of the window.
function begins({slot,from,to},date,seed) {
  const part=createHash('sha256').update([seed,date,slot].join('\n')).digest().readUInt32LE()/2**32
  return instant(date,from+Math.floor(part*0.8*(to-from)))
}

// taken(date,slot) says whether that day has already had it. A missed one is
// gone, except that a page may still be written the next morning.
export function due(now,seed,taken) {
  const today=dateAt(now,zone), before=dateAt(now-day,zone)
  const open=(m,date,from,to)=>now>=from && now<to && !taken(date,m.slot)
  const page=moments.at(-1)
  if (open(page,before,instant(today,7*hour),instant(today,12*hour))) return {...page,date:before,late:true}
  const next=moments.find(m=>open(m,today,begins(m,today,seed),instant(today,m.to)))
  return next ? {...next,date:today} : null
}

// The next one that is still to come, for the owner to see. The minute stays hers.
export function ahead(now,taken) {
  const today=dateAt(now,zone)
  const next=moments.find(m=>now<instant(today,m.to) && !taken(today,m.slot))
  return {...(next ?? moments[0]),tomorrow:!next}
}

export function heartbeat({now=Date.now,seed,on,busy=()=>false,spent,run,report=()=>{},timer=true}) {
  let current,stopped=false,handle,failed=false
  // What is spent stays spent, so the journal is asked only once for each.
  const had=new Set()
  const taken=(date,slot)=>had.has(date+slot) || spent(date).includes(slot) && !!had.add(date+slot)
  async function live(moment) {
    const abort=new AbortController()
    // The switch has to stop a turn that is already under way.
    const watch=setInterval(()=>{if (!on()) abort.abort()},1000)
    watch.unref()
    current=abort
    try {
      const result=await run(moment,abort.signal)
      failed=false
      return result
    } catch (error) {
      // Called off is not failed.
      failed=!abort.signal.aborted
      report('private moment stopped: '+(/^[A-Z_]{2,32}$/.test(error?.code)?error.code:'ERROR'))
      return 'FAILED'
    } finally {
      clearInterval(watch)
      current=null
    }
  }
  function idle() {
    if (stopped) return 'STOPPED'
    if (!on()) return 'OFF'
    if (current) return 'RUNNING'
    return busy() ? 'BUSY' : null
  }
  async function beat() {
    const why=idle()
    if (why) return why
    const moment=due(now(),seed,taken)
    if (!moment) return 'IDLE'
    const result=await live(moment)
    // Yesterday held nothing to write about, and that will not change. Without
    // this the late page would keep today's morning waiting until noon.
    if (moment.late && result==='NOTHING') had.add(moment.date+moment.slot)
    return result
  }
  // Asked for by the owner. It takes the nearest of today's moments that is
  // still free, whether its time has come or gone.
  async function visit() {
    const why=idle()
    if (why && why!=='BUSY') return why
    if (resting(now())) return 'REST'
    const date=dateAt(now(),zone), time=clock(now())
    const away=m=>Math.max(m.from-time,time-m.to,0)
    const [moment]=moments.filter(m=>m.kind!=='diary' && !taken(date,m.slot)).sort((a,b)=>away(a)-away(b))
    return moment ? live({...moment,date}) : 'SPENT'
  }
  let warned=false
  function arm() {
    if (!timer || stopped) return
    handle=setTimeout(async()=>{
      try {await beat();warned=false}
      catch {
        // Say it once, not every minute.
        if (!warned) report('private time unavailable')
        warned=true
      }
      arm()
    },minute)
    handle.unref()
  }
  arm()
  return Object.freeze({beat,visit,failed:()=>failed,
    stop:()=>current?.abort(),
    close() {stopped=true;clearTimeout(handle);current?.abort()}})
}
