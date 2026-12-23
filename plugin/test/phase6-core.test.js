import test from 'node:test'
import assert from 'node:assert/strict'
import { lab, hour, completion, incoming } from './fixtures/phase6-lab.mjs'

test('offline A1 over loopback, owner only, one contact across restart',async t => {
  const f = lab(t)
  await f.world.ready
  assert.equal((await f.say('我喜欢雨后的树影。')).state,'SENT')
  assert.equal(f.channel.take().length,1)
  await f.open().ready
  assert.equal(await f.world.onText(incoming(1,'重投')),null)
  assert.equal((await f.say('在吗')).state,'SENT')
  assert.equal(f.world.router.history().length,2)
})

test('A1 cloud adapter includes authorized voices, names and qualitative perspective only',async t => {
  const f = lab(t,{live:true})
  assert.equal((await f.say('以后叫我小桥吧。')).state,'SENT')
  assert.equal((await f.say('今天我有点难过。')).state,'SENT')
  const req = f.requests[1]
  assert.equal(req.messages.length,2)
  assert.match(req.messages[0].content,/阿禾/)
  assert.match(req.messages[1].content,/小桥/)
  assert.match(req.messages[1].content,/我之前回过：我刚画完一朵小花/)
  assert.doesNotMatch(JSON.stringify(req),/模拟|虚构|数据导入|真实性|strength|affection|0\.\d|owner-demo|actor-demo/)
  assert.equal(f.channel.take().length,2)
})

test('A8 reflection after diary close is linked once, reused after restart',async t => {
  const f = lab(t,{live:true,fetcher:() => completion('今天最想收好的是那一点点绿。')})
  f.tick(17*hour)
  const result = await f.world.reflect()
  assert.equal(result.source,'second-reading')
  assert.match(result.text,/那一点点绿/)
  assert.match(f.requests[0].messages[0].content,/日记/)
  await f.open().ready
  assert.equal((await f.world.reflect()).id,result.id)
  assert.equal(f.requests.length,1)
  f.world.forget(result.diary)
  assert.ok(!f.world.life.insights().some(r => r.id === result.id))
})

test('A2 only phrases an approved offer and keeps the ordinary debit',async t => {
  const f = lab(t,{live:true,fetcher:() => completion('刚看见一滴雨倒着走，你猜它要去哪儿？')})
  f.tick(6*hour)
  assert.equal(await f.world.interaction.poll(),'OFF')
  assert.equal(f.requests.length,0)
  f.world.interaction.configure({enabled:true})
  assert.equal(await f.world.interaction.poll(),'SENT')
  assert.equal(f.world.interaction.status().used,1)
  assert.match(f.requests[0].messages[0].content,/想分享/)
  assert.match(f.channel.take()[0].text,/一滴雨/)
  assert.equal(await f.world.interaction.poll(),'SPACING')
  assert.equal(f.requests.length,1)
})
