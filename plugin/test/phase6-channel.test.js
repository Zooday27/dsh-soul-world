import test from 'node:test'
import assert from 'node:assert/strict'
import { accounts, completion, epoch, hour, incoming, lab } from './fixtures/phase6-lab.mjs'
import { openPhase6, loopback } from '../src/index.js'

test('SEC-017 strangers, groups, ambiguous or unsupported packets are ignored before SQLite or A1',async t => {
  const f = lab(t,{live:true})
  await f.world.ready
  const before = f.world.views.exportData()
  for (const extra of [{accountId:'another'}, {kind:'group'}, {kind:undefined}, {senderId:'guest'},
    {chatId:'guest'}, {senderId:'OWNER-demo'}, {senderId:'guest',chatId:'guest'},
    {fromSelf:true},{fromSelf:undefined},{type:'voice'},{type:'image'},{type:'file'},{type:'link'},
    {roomId:'other'},{control:{}},{token:'not-allowed'},{messageId:''},{messageId:3},{sentAt:epoch+10},
    {sentAt:NaN},{noCloud:'false'},{senderId:'owner-demo '},{text:'/admin export'}]) {
    assert.equal(await f.say('不该被写进记忆。',extra),null)
  }
  const packet = incoming('getter','no',{senderId:'unknown'})
  Object.defineProperty(packet,'text',{get(){throw Error('inspected')}})
  assert.equal(await f.world.onText(packet),null)
  assert.equal(f.world.views.exportData(),before)
  assert.equal(f.channel.take().length,0)
  assert.equal(f.requests.length,0)
})

test('bound owner, dedicated account, offline/cloud mode and persona cannot be swapped',async t => {
  const f = lab(t,{live:true})
  await f.world.ready
  f.world.close()
  const open = (changes = {}) => openPhase6({directory:f.directory,synthetic:true,
    channel:f.channel,connection:f.connection,...changes})
  for (const changes of [{ownerId:'second'},{accountId:'second'}])
    assert.throws(() => open({channel:loopback({...accounts,...changes})}),/PEER/)
  assert.throws(() => open({persona:'verse'}),/PEER/)
  assert.throws(() => open({connection:null}),/PEER/)
  assert.throws(() => loopback({...accounts,accountId:accounts.ownerId}),/PEER/)
})

test('disconnected backlog survives restart; equal timestamps keep arrival order; no lookahead',async t => {
  const f = lab(t,{live:true})
  f.channel.disconnect()
  const batch = [incoming(3,'最后收到的蓝信封。'),incoming(1,'先说一件事。',{sentAt:epoch-2}),
    incoming(2,'秘密纸条',{noCloud:true,sentAt:epoch-1}),incoming(4,'同一秒的白猫。'),incoming(4,'重投')]
  const pending = await f.world.onBacklog(batch)
  assert.equal(pending.length,4)
  assert.ok(pending.every(r => r.state === 'RECEIVED'))
  assert.equal(f.requests.length,0)
  f.world.close()
  await f.channel.connect()
  await f.open().ready
  assert.deepEqual(f.channel.take().map(m => m.replyTo),['1','3','4'])
  assert.doesNotMatch(JSON.stringify(f.requests[0]),/蓝信封|白猫/)
  assert.match(JSON.stringify(f.requests.at(-1)),/蓝信封/)
  assert.doesNotMatch(JSON.stringify(f.requests),/秘密纸条/)
  await f.open().ready
  assert.deepEqual(await f.world.onBacklog(batch),[])
  assert.equal(f.channel.take().length,0)
  assert.equal(f.requests.length,3)
})

test('concurrent input during a slow reply waits; mutation to the second event is ineffective',async t => {
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  const f = lab(t,{live:true,fetcher:async () => {
    started.resolve(); await pending.promise; return completion('说好了。')
  }})
  const one = f.say('第一件事。')
  await started.promise
  const e = incoming(2,'第二件事。')
  const two = f.world.onText(e)
  const duplicate = f.world.onText(e)
  e.text = '不该出现'
  e.senderId = 'other'
  pending.resolve()
  assert.equal((await one).state,'SENT')
  assert.equal((await two).state,'SENT')
  assert.equal(await duplicate,null)
  assert.deepEqual(f.channel.take().map(r => r.replyTo),['1','2'])
  assert.equal(f.requests.length,2)
  assert.doesNotMatch(JSON.stringify(f.requests),/不该出现/)
})

test('bounded retry only on a certified non-send, same delivery key and a single model call',async t => {
  const sent = []
  const f = lab(t,{live:true,deliver:packet => {
    sent.push(packet)
    return sent.length === 1 ? {delivered:false,notSent:true} : {delivered:true}
  }})
  const r = await f.say('你好')
  assert.equal(r.state,'SENT')
  assert.equal(r.attempt,2)
  assert.equal(f.requests.length,1)
  assert.deepEqual(sent[0],sent[1])
  assert.equal(sent[0].to,accounts.ownerId)
  assert.equal(sent[0].accountId,accounts.accountId)
  assert.deepEqual(Object.keys(sent[0]).sort(),['accountId','id','kind','replyTo','text','to','type'])
})

for (const [name,response,state,count] of [
  ['offline rejection',() => ({delivered:false,notSent:true}),'FAILED',2],
  ['exception',() => { throw Error('lost') },'UNKNOWN',1],
  ['invalid',() => ({ok:true}),'UNKNOWN',1],
  ['ambiguous',() => ({delivered:false}),'UNKNOWN',1],
  ['contradictory',() => ({delivered:true,notSent:true}),'UNKNOWN',1],
]) test('no blind replay after '+name,async t => {
  let n = 0
  const f = lab(t,{live:true,deliver:() => {n++;return response()}})
  assert.equal((await f.say('可以听一会儿吗')).state,state)
  await f.open().ready
  await f.world.router.recover()
  assert.equal(f.world.router.history().at(-1).state,state)
  assert.equal(n,count)
  assert.equal(f.requests.length,1)
})

test('queued deletion cancels work and tombstone dedup survives restart',async t => {
  const f = lab(t,{live:true})
  await f.world.ready
  const event = incoming(1,'红色脚印')
  const [input] = f.world.router.enqueue([event])
  f.world.forget(input)
  await f.open().ready
  assert.equal(f.world.router.history()[0].state,'BLOCKED')
  assert.equal(await f.world.onText(event),null)
  assert.equal(f.requests.length,0)
  assert.doesNotMatch(f.world.views.exportData(),/红色脚印/)
})

test('crash after platform handoff and before ACK never triggers a blind resend',async t => {
  const sent = Promise.withResolvers(), release = Promise.withResolvers()
  const f = lab(t,{deliver:packet => { sent.resolve(packet);return release.promise }})
  const pending = f.say('等会见')
  const packet = await sent.promise
  assert.ok(packet.id)
  assert.equal(f.world.router.history()[0].state,'SENDING')
  f.world.close()
  release.resolve(undefined)
  await pending
  await f.open().ready
  assert.equal(f.world.router.history()[0].state,'UNKNOWN')
  assert.equal(await f.world.onText(incoming(1,'重投')),null)
})

test('late, definite ACK can reconcile SENDING without dispatch',async t => {
  const sent = Promise.withResolvers(), release = Promise.withResolvers()
  let n = 0
  const f = lab(t,{deliver:() => { n++; sent.resolve(); return release.promise }})
  const pending = f.say('我们下次接着说。')
  await sent.promise
  f.world.close()
  release.resolve({delivered:true})
  await pending
  await f.open().ready
  assert.equal(f.world.router.history()[0].state,'SENT')
  assert.equal(n,1)
})

test('deferred message goes through the original bound send; no proactive debit',async t => {
  const f = lab(t)
  assert.equal((await f.say('这件事晚点回吧')).state,'DEFERRED')
  assert.equal(f.channel.take().length,0)
  f.tick(hour)
  assert.equal(await f.world.interaction.poll(),'REPLIED')
  assert.equal(f.world.router.history()[0].state,'SENT')
  assert.equal(f.channel.take()[0].to,accounts.ownerId)
  assert.equal(f.world.interaction.status().used,0)
})

test('delivery restrictions are rechecked before retry; no second handoff after revocation',async t => {
  let n = 0
  const f = lab(t,{deliver:async () => {
    n++
    await Promise.resolve()
    f.world.revokeVendor()
    return {delivered:false,notSent:true}
  }})
  const state = await f.say('你好')
  assert.ok(['BLOCKED','UNKNOWN'].includes(state.state))
  assert.equal(n,1)
})
