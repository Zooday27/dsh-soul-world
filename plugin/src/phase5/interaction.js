import { requireWorld } from '../phase2/ledger.js'
import { authorize, snapshot } from '../phase2/policy.js'
import { batchFor, running } from '../phase4/records.js'
import { dateAt, day, hour, rhythm } from '../phase4/calendar.js'
import { diagnose, updateIndex } from '../phase4/maintenance.js'
import { proposalWriter } from '../phase4/evolution.js'
import { journal, lifeSettings, records, rememberSpeech, shareable } from './context.js'
import { reflection, stance, weighed } from './voice.js'
import { suspended } from './owner.js'
import { allowance, configure, decide, latestDirect, policy, tooSimilar } from './proactive.js'

// A delivered statement is necessary but not sufficient. Independently
// re-read the premise (not an agreeable transcript) and require distinct
// reasons on different days. No strings from the owner become trait text.
export function spoken(view, rows, social, validate, db, reply, at) {
  const add = journal(view, rows, social)
  rememberSpeech(add, { id:reply.id, text:reply.body, created:at }, 'role')
  const input = view.rows.get(reply.inputs[1])
  const reason = input?.kind === 'user' && reflection(input.body)
  const heads = new Map()
  if (reason && weighed(reason[1]) === reply.body && running(view)) {
    const batch = batchFor(view, social, validate, rows)
    batch.blocked = new Set(diagnose(db, batch.records, view).map(r => r.facet))
    const [key, why, facet = 'view', value = stance] = reason
    const sources = [input.id,reply.id]
    if (facet === 'relationship' || facet === 'reinterpretation') {
      // The reference must already have been available to this response.
      const basis = reply.inputs.map(id => view.rows.get(id)).find(r => {
        if (facet === 'relationship') return r.origin?.startsWith('p3:dispute:') &&
          JSON.parse(r.body).status === 'repaired'
        return r.origin?.startsWith('p3:p5-anchor:') && JSON.parse(r.body).kind === 'joint'
      })
      if (!basis) return heads
      sources.push(basis.id)
    }
    const propose = proposalWriter(batch, { date:dateAt(at, batch.cfg), at }, 'conversation')
    propose(facet, value, sources, why, key)
    for (const [k,v] of batch.heads) heads.set(k,v)
  }
  return heads
}

export function timing(view, rows, row, social, packet, canDelay) {
  const add = journal(view, rows, social)
  rememberSpeech(add, row, 'owner')
  if (row.noCloud || !packet || !running(view)) return
  const { messageId, sentAt } = packet
  const at = row.created
  if (sentAt !== undefined && sentAt < at)
    add('receipt', { input:row.id, reason:'TECHNICAL', sentAt }, at, [row.id], true)
  const text = row.text
  if (!canDelay || !/不急|不用急|有空再回|晚点回|明天再回/.test(text) ||
      /别等|很急|马上|紧急|求助|出事/.test(text)) return
  const cfg = lifeSettings(view)
  const availability = rhythm(at, cfg).availability
  if (availability === '有空' && !/明天再回|晚点回/.test(text)) return
  const delay = /明天再回/.test(text) ? day : availability === '休息中' ? 8*hour : hour
  add('wait', { input:row.id, messageId, delay, reason:'CHOICE', availability }, at, [row.id])
  return true
}

// Existing life cursors give us observed outages without requiring a
// second clock. A queued turn keeps the original platform correlation id.
function replies(view, now) {
  const finished = new Map(records(view,'p5-result').filter(r => r.reply).map(r => [r.reply,r.result]))
  const gaps = records(view,'p4-clock').filter(r => r.cause && r.cause !== 'running')
  return records(view,'p5-wait').map(w => {
    const offline = gaps.reduce((sum,r) => sum + Math.max(0, Math.min(now,r.at) - Math.max(w.at,r.from)), 0)
    const due = w.at + w.delay + offline
    return { ...w, offline, due, status:finished.get(w.id) ?? (now >= due ? 'DUE' : 'WAIT') }
  }).sort((a,b) => a.at-b.at || a.id-b.id)
}

export function interactionEngine({ social, read, modify, writeAll, validate, route, peer, send,
  life, replyTo, release, delivered, timer, readWindow, compose, waitingForInbox, online,
  prepare, offerAllowed, wishes, household }) {
  const now = social.now
  const active = view => !!household || running(view)
  let stopped = false
  let busy = false
  let handle
  function change(fn) {
    return modify('INTERACT', 0, cut => {
      const view = snapshot(cut)
      authorize(view, 1)
      const rows = []
      const result = fn(view, journal(view, rows, social), now(), rows)
      return rows.length ? { write:writeAll(rows), result } : { skip:true, result }
    })
  }
  function settings(delta) {
    return change((view, add, at) => {
      const settings = configure(policy(view), delta)
      add('policy', { settings }, at, [], true)
      return settings
    })
  }
  function choose(view, at) {
    requireWorld(!stopped && !suspended(view), 'NOT_READY')
    return decide(view, at, { ready:!!route?.fixture || !!compose, adapter:!!send && !!peer, offerAllowed, wishes, household,
      waiting:waitingForInbox?.(view) || replies(view, at).some(r => ['WAIT','DUE'].includes(r.status)) })
  }

  function debit(view, add, at, {reason, idea, parents, date, evidence}) {
    if (idea) {
      try { validate(idea.text) } catch { reason = 'BLOCKED' }
    }
    if (reason !== 'SEND') {
      add('decision', { reason, date, ...(wishes && idea && {trigger:idea.id}) }, at, [], true)
      return { reason }
    }
    const body = add('outbound', { text:idea.text, kind:idea.kind, evidence }, at, parents)
    // Independent, content-free debit. Deleting the source also
    // clears the body, never the consumption of this day's slot.
    const id = add('attempt', { date, body, trigger:idea.id, reason }, at, [], true)
    return { id, body, at, date, epoch:view.version, reason }
  }

  function decision() {
    if (!compose) return change((view,add,at) => debit(view,add,at,choose(view,at)))
    const initial = read(view => choose(view,now()))
    // A quiet check every quarter of an hour is no news. Do not write it down.
    if (!initial.idea) return wishes ? initial : change((view,add,at) => debit(view,add,at,initial))
    const id = initial.idea.id
    const current = view => {
      const pick = choose(view,now())
      requireWorld(pick.idea?.id === id && pick.date === initial.date, 'STALE')
      return pick
    }
    // Local policy decides whether to speak. A2 may phrase, never
    // authorize, a message. Repeat policy under S before and after I/O.
    return compose('proactive_message',id,view => {
      const { idea,parents } = current(view)
      validate(idea.text)
      return { text:idea.text, parents }
    }, ({view,text,inputs},rows,at) => {
      const pick = current(view)
      if (text.length > 400 || records(view,'p5-outbound',true)
        .some(r => at-r.at <= 7*day && tooSimilar(text,r.text))) pick.reason = 'BLOCKED'
      return debit(view,journal(view,rows,social),at,
        {...pick,parents:inputs,idea:{...pick.idea,text}})
    })
  }

  function finish(fields) {
    if (!stopped) change((view, add, at) => add('result', fields, at, [], true))
    return fields.result
  }
  async function deliverOffer() {
    const ticket = compose ? await decision() : decision()
    if (!ticket.id) return ticket.reason
    let sent
    try {
      const attachment = prepare && await prepare({proactive:true,date:ticket.date})
      read(view => {
        const at = now()
        const current = allowance(view, at, household)
        requireWorld(!online || online(),'OFFLINE')
        if (offerAllowed) requireWorld(offerAllowed(latestDirect(view)?.occurred,at),'CHANNEL_WINDOW')
        requireWorld(!stopped && !suspended(view) && view.epoch === ticket.epoch && !view.revoked &&
          current.settings.enabled && current.last?.id === ticket.id &&
          !current.quiet && current.used <= current.settings.limit &&
          current.date === ticket.date && at >= ticket.at &&
          rhythm(at, current.cfg).availability !== '休息中', 'STALE')
        const r = authorize(view, ticket.body, { cloud:true })
        requireWorld(shareable(r), 'DENIED')
        const { text } = JSON.parse(r.body)
        validate(text)
        // S is held only to the synchronous handoff; never await the adapter
        // inside a transaction. A lost ACK is terminal and is not retried.
        sent = send(Object.freeze({ to:peer, text, proactive:true, id:ticket.id,
          ...(attachment && {attachment}) }))
      })
    } catch {
      return finish({ attempt:ticket.id, result:'UNCERTAIN' })
    }
    let ack
    try { ack = await sent } catch { /* Unknown after handoff. */ }
    return finish({ attempt:ticket.id, result:ack?.delivered === true ? 'SENT' :
      ack?.delivered === false ? 'FAILED' : 'UNCERTAIN' })
  }
  async function delayed(w) {
    // The existing F dispatch claim fences concurrent workers/restarts.
    let result = 'UNRESOLVED'
    try {
      read(view => {
        requireWorld(!suspended(view) && !view.revoked, 'NOT_READY')
        requireWorld(shareable(authorize(view,w.id,{cloud:true})), 'DENIED')
      })
      const draft = await replyTo(w.input)
      if (prepare) await prepare()
      const ack = await release(draft.id, text =>
        send(Object.freeze({ to:peer, replyTo:w.messageId, text })))
      if (ack?.delivered === true) {
        result = 'REPLIED'
        delivered(draft.id)
      } else if (ack?.delivered === false) result = 'FAILED'
    } catch { /* Unknown dispatch or revoked source: never blindly resend. */ }
    return finish({ reply:w.id, result })
  }
  async function poll() {
    if (stopped || busy) return 'BUSY'
    if (online && !online()) return 'OFFLINE'
    if (waitingForInbox && read(waitingForInbox)) return 'REPLY_PENDING'
    busy = true
    try {
      life.due()
      const ready = read(view => active(view) && !suspended(view))
      if (!ready) return 'NOT_STARTED'
      const due = read(view => replies(view, now()).filter(w => w.status === 'DUE'))
      if (due.length && send && peer) {
        let result
        for (const w of due) {
          if (stopped) break
          result = await delayed(w)
        }
        return result
      }
      return await deliverOffer()
    } finally { busy = false }
  }
  function history() {
    return read(view => {
      const results = new Map(records(view,'p5-result').filter(r => r.attempt).map(r => [r.attempt,r.result]))
      const attempts = records(view,'p5-attempt').map(a => {
        const row = view.rows.get(a.body)
        const item = row?.body && !row.flags.hidden && !row.flags.faded ? JSON.parse(row.body) : null
        return { ...a, text:item?.text ?? null, kind:item?.kind, evidence:item?.evidence,
          result:results.get(a.id) ?? 'UNCERTAIN' }
      })
      return [...attempts,...records(view,'p5-decision')].sort((a,b) => a.id - b.id)
    })
  }
  // No catch-up blast on open. A single timer handles due replies and
  // rechecks interest on quarter hours, with no remote model polling.
  function arm() {
    if (!timer || (!send && !readWindow) || stopped) return
    const at = now()
    const delay = read(view => {
      let next = 15*60000 - at % (15*60000)
      if (send && (!online || online()) && !waitingForInbox?.(view) && !suspended(view) && active(view)) {
        for (const w of replies(view, at))
          if (w.status === 'WAIT' || w.status === 'DUE') next = Math.min(next,w.due-at)
      }
      return Math.max(1,next)
    })
    clearTimeout(handle)
    handle = setTimeout(async () => {
      try {
        const needed = send && read(view => active(view) && !suspended(view) && (policy(view).enabled ||
          replies(view, now()).some(w => w.status === 'DUE')))
        if (needed) await poll()
        // A feed must never hold up a due reply. An accepted reading
        // competes for a normal share at the next opportunity.
        if (!stopped && readWindow) void readWindow().catch(() => life.log('reading','held'))
      } catch {
        life.log('interaction',prepare ? 'held' : 'stopped')
        if (!prepare || stopped) return
      }
      arm()
    }, delay)
    handle.unref()
  }
  return {
    arm, change, close() { stopped = true; clearTimeout(handle) },
    api: Object.freeze({
      configure:settings, poll, history,
      status:() => read(view => {
        const { cfg, last, ...summary } = allowance(view, now(), household)
        return summary
      }),
      delays:() => read(view => replies(view, now())),
      receipts:() => read(view => records(view,'p5-receipt')),
    }),
  }
}
