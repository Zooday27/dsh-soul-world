import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { accounts, incoming, lab, hour, temp, epoch } from './fixtures/phase6-lab.mjs'
import { openPhase6, loopback } from '../src/index.js'

for (const [point,code,state,sends] of [['queued',71,'SENT',1],['handoff',72,'UNKNOWN',0]]) {
  test('SQLite process exit at '+point+' reopens and fences redelivery', async t => {
    const directory = temp(t)
    const file = fileURLToPath(new URL('./fixtures/phase6-cut.mjs',import.meta.url))
    const child = spawnSync(process.execPath,[file,directory,point],
      {windowsHide:true,timeout:12000,encoding:'utf8'})
    assert.equal(child.status,code,child.stderr)
    const channel = loopback(accounts)
    const world = openPhase6({synthetic:true,directory,channel,clock:() => epoch})
    try {
      await world.ready
      assert.equal(world.router.history()[0].state,state)
      assert.equal(channel.take().length,sends)
      assert.equal(await world.onText(incoming(1,'重投')),null)
      assert.equal(channel.take().length,0)
    } finally { world.close() }
  })
}

test('reconnect automatically drains existing queue in order, never composes while offline',async t => {
  const f = lab(t,{live:true})
  await f.world.ready
  f.channel.disconnect()
  f.world.interaction.configure({enabled:true})
  f.tick(hour*6)
  assert.equal((await f.say('停机后第一条')).state,'RECEIVED')
  assert.equal((await f.say('停机后第二条')).state,'RECEIVED')
  assert.equal(await f.world.interaction.poll(),'OFFLINE')
  assert.equal(f.requests.length,0)
  await f.channel.connect()
  assert.deepEqual(f.channel.take().map(p => p.replyTo),['1','2'])
  assert.equal(f.requests.length,2)
})

test('one transport has only one active synthetic session', async t => {
  const f = lab(t)
  await f.world.ready
  assert.throws(() => openPhase6({directory:f.directory,channel:f.channel,synthetic:true}),/CHANNEL_BUSY/)
  assert.equal((await f.say('你好')).state,'SENT')
})
