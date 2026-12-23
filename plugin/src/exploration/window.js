import { authorize } from '../phase2/policy.js'
import { requireWorld } from '../phase2/ledger.js'
import { records } from '../phase5/context.js'
import { stageJournal } from '../phase3/journal.js'
import { dateAt } from '../phase4/calendar.js'
import { pickTopic } from './topics.js'
import { curate, fingerprints, readingNote } from './screen.js'
import { registered } from './providers.js'

export function explorationWindow({ provider, read, engine, life, social, validate }) {
  requireWorld(registered(provider), 'PROVIDER')
  let controller
  let closed = false
  const select = (view, at) => pickTopic(view,at,life.activeInterest)
  const preview = () => read(view => select(view,social.now()))
  function reserve(view, add, at) {
    const topic = select(view,at)
    const last = records(view,'p5-window').at(-1)
    if (last && topic.date <= last.date) return null
    // Spend one opportunity before any I/O, across processes and restarts.
    const id = add('window',{date:topic.date},at,[],true)
    return { topic, id, epoch:view.version }
  }
  async function explore() {
    if (closed || controller) return {status:closed ? 'CLOSED' : 'BUSY'}
    life.due()
    const ticket = engine.change(reserve)
    if (!ticket) return {status:'ALREADY_READ'}
    const {topic,id,epoch} = ticket
    function current(view, at) {
      if (view.epoch !== epoch) return false
      const live = select(view,at)
      return live.date === topic.date && live.query === topic.query &&
        live.ids.join(',') === topic.ids.join(',')
    }
    const abort = controller = new AbortController()
    const timeout = setTimeout(() => abort.abort(),5000)
    try {
      let cards
      let failure
      try {
        const stop = new Promise((_, reject) => abort.signal.addEventListener('abort',reject,{once:true}))
        let pending
        read(view => {
          requireWorld(current(view,social.now()), 'STALE')
          pending = provider.search(topic.query, {signal:abort.signal})
        })
        cards = await Promise.race([pending,stop])
        requireWorld(Array.isArray(cards) && cards.length <= 12,'FEED')
        cards = structuredClone(cards)
      } catch {
        failure = abort.signal.aborted ? 'TIMEOUT' : 'FEED_ERROR'
      }
      if (closed) return {status:'CLOSED'}
      return engine.change((view,add,at,rows) => {
        if (!current(view,at)) return {status:'STALE'}
        if (failure) {
          add('web-result',{window:id,status:failure},at,[],true)
          return {status:failure}
        }
        const result = curate(cards,topic,provider.catalog,validate)
        const seen = new Set(records(view,'p5-web-result').flatMap(r => r.keys ?? []))
        const ids = []
        const keys = []
        let queued = null
        for (const item of result.accepted) {
          const signatures = fingerprints(item)
          if (signatures.some(key => seen.has(key))) {
            result.dropped.repeat = (result.dropped.repeat ?? 0) + item.sources.length
            continue
          }
          const observation = add('external',{ ...item, origin:'external', query:topic.query,
            fetchedAt:at },at,topic.ids)
          ids.push(observation)
          keys.push(...signatures)
          for (const key of signatures) seen.add(key)
          const text = readingNote(item)
          if (!queued && text) {
            queued = stageJournal(view,rows,[{ actor:'life', text, created:at, inputs:[observation],
              details:{ slot:'reading', observation, date:topic.date, provenance:'reading' } }],social,validate)
          }
        }
        const report = { window:id, status:'DONE', count:cards.length, dropped:result.dropped, ids, queued }
        add('web-result',{...report,keys},at,[],true)
        return report
      })
    } finally {
      clearTimeout(timeout)
      controller = null
    }
  }
  return {
    close() { closed = true; controller?.abort() },
    async due() {
      const eligible = read(view => {
        const cfg = records(view,'p4-baseline').at(-1)
        if (!cfg || view.revoked || records(view,'p4-clock').at(-1)?.paused) return false
        const at = social.now()
        const hour = new Date(at + cfg.offset*60000).getUTCHours()
        return hour >= 10 && hour < 18 && dateAt(at,cfg) > (records(view,'p5-window').at(-1)?.date ?? '')
      })
      if (eligible) {
        try { await explore() } catch { life.log('reading','held') }
      }
    },
    api:Object.freeze({ preview, explore,
      observations:() => read(view => records(view,'p5-external').map(item => {
        authorize(view,item.id)
        return item
      })),
      history:() => read(view => {
        const completed = new Map(records(view,'p5-web-result').map(({keys,...r}) => [r.window,r]))
        return records(view,'p5-window').map(r => ({window:r.id, date:r.date,
          status:'UNRESOLVED', ...completed.get(r.id)}))
      }),
    }),
  }
}
