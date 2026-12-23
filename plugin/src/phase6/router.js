import { createHash } from 'node:crypto'
import { requireWorld } from '../phase2/ledger.js'
import { authorize, snapshot } from '../phase2/policy.js'
import { containsSecret, maskedTurn } from '../security/secret-scan.js'
import { checkNarrative } from '../phase2/safety.js'
import { stageJournal } from '../phase3/journal.js'
import { updateIndex } from '../phase4/maintenance.js'
import { journal, records, shareable } from '../phase5/context.js'
import { recallWindow } from './recall.js'
import { suspended } from '../phase5/owner.js'
import { timing, spoken } from '../phase5/interaction.js'

const active = new Set(['RECEIVED','READY','SENDING','RETRY'])
const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const origin = (port, message) => port.protocol + ':' + digest([port.accountId,port.ownerId,message])
const delivery = (view, input) => digest([view.world,input])

// Only metadata in this journal. The one erasable body is the original
// user row or the authorized reply. Keep origin tombstones after erasure.
function inbox(view) {
  const map = new Map()
  for (const r of records(view,'p5-route')) map.set(r.input,r)
  // Deferred delivery already has a persistent P5 state machine. Project
  // its terminal acknowledgment instead of creating a second dispatch.
  const pending = [...map.values()].filter(r => r.state === 'DEFERRED')
  if (pending.length) {
    const waits = new Map(records(view,'p5-wait').map(r => [r.input,r.id]))
    const results = new Map(records(view,'p5-result').filter(r => r.reply).map(r => [r.reply,r]))
    const replies = new Map([...view.rows.values()].filter(r => r.kind === 'reply').map(r => [r.inputs[1],r.id]))
    for (const entry of pending) {
      const result = results.get(waits.get(entry.input))
      if (!result) continue
      entry.state = result.result === 'REPLIED' ? 'SENT' : result.result === 'FAILED' ? 'FAILED' : 'UNKNOWN'
      entry.reply = replies.get(entry.input)
      entry.at = result.at
    }
  }
  return [...map.values()]
}
const backlog = view => inbox(view).filter(r => active.has(r.state))
  .sort((a,b) => a.sentAt - b.sentAt || a.input - b.input)
export const waitingForInbox = view => backlog(view).length !== 0

export function recentReplies(view,take,question) {
  const past = inbox(view).filter(e => e.state === 'SENT' && shareable(view.rows.get(e.reply)))
    .sort((a,b) => a.at-b.at || a.id-b.id)
  for (const entry of past.slice(-3)) {
    const row = view.rows.get(entry.reply)
    take(row,'我之前回过：' + row.body)
  }
  if (!question) return
  const eligible=past.filter(event=>event.sentAt<=(question.occurred??question.created))
    .map(event=>view.rows.get(event.input))
    .filter(r=>shareable(r) && r.kind==='user' && r.current && !r.past && r.id<question.id)
    .sort((a,b)=>(a.occurred??a.created)-(b.occurred??b.created) || a.id-b.id)
  for (const r of recallWindow(eligible,question.body)) take(r,r.body)
}

function eligible(view,input) {
  requireWorld(!view.revoked && !suspended(view),'NOT_READY')
  requireWorld(shareable(authorize(view,1,{cloud:true})) &&
    shareable(authorize(view,input,{cloud:true})),'DENIED')
}

export function messageRouter({port, read, modify, writeAll, validate, replyTo, social, life,
  main, arm, secret, closed}) {
  const now = social.now
  let pumping, processing = false
  function change(run) {
    return modify('INTERACT',0,cut => {
      const view = snapshot(cut)
      authorize(view,1)
      const rows = []
      const add = journal(view,rows,social)
      let heads
      const result = run(view,rows,add,changes => { heads = changes })
      return rows.length ? { result, write(db,seq,op) {
        writeAll(rows)(db,seq,op)
        if (heads) updateIndex(db,heads)
      }} : {skip:true,result}
    })
  }

  function screen(events) {
    requireWorld(Array.isArray(events) && events.length <= 128,'BACKLOG')
    const at = now()
    const accepted = []
    for (const raw of events) {
      const e = port.admit(raw,at)
      if (!e || secret?.(e.messageId)) continue
      if (containsSecret(e.text) || secret?.(e.text) || port.sensitive?.(e.text)) {
        e.text = maskedTurn
        e.noCloud = true
      }
      try { checkNarrative(e.text) } catch { continue }
      accepted.push(e)
    }
    return accepted
  }
  function enqueueAccepted(accepted) {
    if (!accepted.length) return []
    requireWorld(!processing,'BUSY')
    const at = now()
    return change((view,rows,add) => {
      const seen = new Set([...view.rows.values()].map(r => r.origin))
      const keys = []
      for (const e of accepted.sort((a,b) => a.sentAt-b.sentAt)) {
        const key = origin(port,e.messageId)
        if (seen.has(key)) continue
        seen.add(key)
        const input = view.rows.size + rows.length + 1
        rows.push({id:input,kind:'user',text:e.text,noCloud:e.noCloud,inputs:[],controls:[],
          material:social.material,created:at,occurred:e.sentAt,origin:key})
        add('route',{input,messageId:e.messageId,sentAt:e.sentAt,state:'RECEIVED',attempt:0},at,[],true)
        keys.push(input)
      }
      return keys
    })
  }

  function move(entry,state,extra = {}) {
    return change((view,rows,add,index) => {
      const {input,messageId,sentAt,attempt,reply} = entry
      const prior = inbox(view).find(r => r.input === input)
      requireWorld(prior?.id === entry.id,'STALE')
      if (state === 'READY') {
        const user = authorize(view,input)
        const row = {...user,text:user.body,noCloud:user.flags.tainted}
        stageJournal(view,rows,[{...row,actor:'owner'}],social,validate)
        const deferred = timing(view,rows,row,social,entry,port.allowDelay)
        if (row.noCloud) state = 'LOCAL'
        else if (deferred) state = 'DEFERRED'
      }
      if (state === 'SENT' && !extra.interpretation) {
        // Only confirmed speech feeds back into the relationship.
        const r = view.rows.get(reply)
        if (shareable(r) && !view.revoked) {
          const at = now()
          stageJournal(view,rows,[{actor:'role',id:reply,text:r.body,created:at}],social,validate)
          index(spoken(view,rows,social,validate,main,r,at))
        }
      }
      add('route',{input,messageId,sentAt,attempt,reply,state,...extra},now(),[],true)
    })
  }

  function finish(claim,status) {
    try { move(claim,status) }
    catch (error) {
      // A confirmed send must never become retryable if interpretation
      // fails. Preserve the ACK independently of any optional social write.
      if (status !== 'SENT' || !['LINEAGE_LIMIT','IDENTITY_BLOCKED','NON_NARRATIVE','INPUT',
        'RESTRICTED_INPUT'].includes(error.code)) throw error
      move(claim,'SENT',{interpretation:'HELD'})
    }
  }

  async function step(entry) {
    const {input,state} = entry
    if (state === 'SENDING') {
      // A crash can strand a claim. Absence of an ACK is never proof of
      // non-delivery. No send on this path.
      const known = read(view => port.receipt(delivery(view,input)))
      return finish(entry,known ? 'SENT' : 'UNKNOWN')
    }
    if (state === 'RECEIVED') return move(entry,'READY')
    let reply = entry.reply
    if (state === 'READY') {
      const prior = read(view => {
        eligible(view,input)
        const rows = [...view.rows.values()]
        const draft = rows.find(r => r.kind === 'reply' && r.inputs[1] === input)
        const context = inbox(view).filter(r => r.input !== input && r.state !== 'RECEIVED' &&
          r.sentAt <= entry.sentAt && shareable(view.rows.get(r.input)))
          .sort((a,b) => a.sentAt-b.sentAt || a.input-b.input).slice(-6).map(r => r.input)
        return {reply:draft?.id,context}
      })
      // An interrupted call without a draft is fenced by F.spent.
      reply = prior.reply ?? (await replyTo(input,{context:prior.context})).id
    }
    // Finish asynchronous credential work before the final SQLite gate.
    // The actual HTTP POST starts synchronously from inside read().
    if (port.prepare) {
      try { await port.prepare() }
      catch {
        if (closed() || !port.online()) return
        // No POST started. Keep the reply, and bound retries just like a
        // certified non-send. Never re-run the model for this message.
        return move(entry,entry.attempt ? 'FAILED' : 'RETRY',
          {reply,attempt:entry.attempt+1,code:'CHANNEL_AUTH'})
      }
    }
    if (closed() || !port.online()) return
    move(entry,'SENDING',{reply,attempt:entry.attempt+1})
    const claim = read(view => inbox(view).find(r => r.input === input))
    let ack
    try {
      const sent = read(view => {
        const fresh = inbox(view).find(r => r.input === input)
        requireWorld(fresh.id === claim.id && fresh.state === 'SENDING','STALE')
        eligible(view,input)
        const draft = authorize(view,reply,{cloud:true})
        requireWorld(draft.kind === 'reply' && draft.inputs[1] === input && shareable(draft),'DENIED')
        validate(draft.body,view.rows.get(input).body)
        return port.post({to:port.ownerId,replyTo:entry.messageId,text:draft.body},delivery(view,input))
      })
      ack = await sent
    } catch { /* No positive receipt. */ }
    if (closed()) return
    const status = ack?.delivered === true ? 'SENT' :
      ack?.notSent === true ? (ack.retryable !== false && claim.attempt < 2 ? 'RETRY' : 'FAILED') : 'UNKNOWN'
    finish(claim,status)
  }

  async function drain() {
    processing = true
    while (!closed() && port.online()) {
      const head = read(view => !suspended(view) && backlog(view)[0])
      if (!head) break
      try { await step(head) }
      catch (error) {
        if (closed()) return
        if (error.code === 'STALE') {
          if (read(view => inbox(view).find(r => r.input === head.input)?.id) !== head.id) continue
        }
        const code = ['AUTH','BALANCE','RATE_LIMIT','ABORTED','CONTENT_REFUSED','TRUNCATED','MODEL_FAILED',
          'IDENTITY_BLOCKED','DISPATCH_REFUSED','STALE'].includes(error.code) ? error.code : 'POLICY'
        move(head,head.state === 'SENDING' ? 'UNKNOWN' : 'BLOCKED',{code})
      }
    }
    if (!closed()) arm()
  }

  function recover() {
    requireWorld(!closed(),'CLOSED')
    if (!pumping) pumping = Promise.resolve().then(drain).finally(() => { pumping = null; processing = false })
    return pumping
  }
  const history = () => read(inbox)
  // A voice renderer may consume only a confirmed, still shareable
  // utterance. Re-check the exact same cut after asynchronous rendering.
  function withSpoken(messageId,epoch,fn) {
    return read(view => {
      requireWorld(epoch === null || view.epoch === epoch,'STALE')
      const entry = inbox(view).find(r=>r.messageId===messageId && r.state==='SENT')
      requireWorld(entry?.reply,'DENIED')
      eligible(view,entry.input)
      const row = authorize(view,entry.reply,{cloud:true})
      requireWorld(row.kind==='reply' && row.inputs[1]===entry.input && shareable(row),'DENIED')
      validate(row.body,view.rows.get(entry.input).body)
      return fn(row.body,view.epoch)
    })
  }
  async function receiveMany(events) {
    // Admit a copy, never a mutable platform callback. Do not advance S
    // underneath an in-flight reply when a second notification arrives.
    const accepted = screen(events)
    if (!accepted.length) return []
    while (processing) await pumping
    const ids = enqueueAccepted(accepted)
    if (!ids.length) return []
    life.due()
    await recover()
    if (closed()) return []
    return history().filter(r => ids.includes(r.input)).sort((a,b) => a.sentAt-b.sentAt || a.input-b.input)
  }
  return Object.freeze({enqueue:events => enqueueAccepted(screen(events)), recover, history, receiveMany,withSpoken,
    receive:async event => (await receiveMany([event]))[0] ?? null})
}
