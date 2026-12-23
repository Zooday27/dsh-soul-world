import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { discordGateway } from '../src/discord/gateway.js'
import { gatewayURL as safeURL } from '../src/discord/config.js'
import { D,socket,identify,config,gatewayURL,resumeURL } from './fixtures/discord-lab.mjs'

async function wire(t,chat=true) {
  const alarms=new Map()
  const setTimeout=(fn,delay)=>{const key=Symbol();alarms.set(key,{fn,delay});return key}
  const clearTimeout=key=>alarms.delete(key)
  const frames=[], urls=[],events=[],notices=[]
  const cfg=config()
  if (!chat) delete cfg.chat
  let ws, connected=false
  const api = {discover:async ()=>safeURL(gatewayURL)}
  const client = discordGateway(cfg,api,{
    offline(){connected=false},online(id){assert.equal(id,D.bot);connected=true},
    normalize:data=>data,notice:n=>notices.push(n),accept:batch=>events.push(...batch),
  },{
    timers:{setTimeout,clearTimeout},random:()=>0.5,
    socketFactory(url) {
      urls.push(url)
      ws=socket(({op,d})=>{
        if (op===2 || op===6) {
          const {token,...rest}=d
          frames.push({op,valid:token===cfg.token,...rest})
        } else frames.push({op,d})
      })
      return ws
    },
  })
  t.after(()=>client.close())
  await turn()
  return {get ws(){return ws},get connected(){return connected},client,alarms,frames,urls,events,notices,
    hello(){ws.frame({op:10,d:{heartbeat_interval:40000}})},
    async fire(ms) {
      const entry=[...alarms.entries()].find(([,v])=>v.delay===ms)
      assert.ok(entry,'timer '+ms)
      alarms.delete(entry[0])
      await entry[1].fn()
      await turn()
    }}
}

const message=s=>({op:0,t:'MESSAGE_CREATE',s,d:{s}})

test('v10 JSON; minimal DM intents, no arbitrary endpoint, heartbeat jitter and ACK timeout',async t=>{
  const f=await wire(t,false)
  f.hello()
  assert.deepEqual(f.urls,['wss://gateway.discord.gg/?v=10&encoding=json'])
  assert.equal(f.frames[0].op,2)
  assert.equal(f.frames[0].valid,true)
  assert.equal(f.frames[0].intents,1<<12)
  assert.ok(f.frames[0].properties.browser)
  f.ws.frame(identify(1))
  assert.ok(await f.client.ready)
  f.ws.frame(message(2))
  await f.fire(20000)
  assert.deepEqual(f.frames.at(-1),{op:1,d:2})
  f.ws.frame({op:11})
  await f.fire(40000)
  await f.fire(40000)
  assert.equal(f.client.status(),'WAIT')
  assert.ok(!f.connected)
  assert.ok(f.notices.includes('DISCORD_HEARTBEAT'))
})

test('message intents, heartbeat on request, resume cursor, dedup and stale socket guard',async t=>{
  const f=await wire(t)
  const old=f.ws
  f.hello()
  assert.equal(f.frames[0].intents,(1<<9)|(1<<12)|(1<<15))
  old.frame(identify(4))
  await f.client.ready
  old.frame(message(5))
  old.frame(message(5))
  await f.fire(40)
  old.frame({op:1})
  assert.deepEqual(f.frames.at(-1),{op:1,d:5})
  old.frame({op:7})
  await f.fire(1000)
  assert.equal(f.urls.at(-1),resumeURL+'/?v=10&encoding=json')
  f.hello()
  assert.deepEqual(f.frames.at(-1),{op:6,valid:true,session_id:'mock-session',seq:5})
  old.frame(message(99))
  f.ws.frame(message(6))
  f.ws.frame({op:0,t:'RESUMED',s:7})
  f.ws.frame(message(8))
  await f.client.drain()
  assert.deepEqual(f.events,[{s:5},{s:6},{s:8}])
  assert.ok(f.connected)
})

test('invalid session: forget resume state, wait before re-identifying, keep buffered traffic',async t=>{
  const f=await wire(t)
  f.hello()
  f.ws.frame(identify(7))
  await f.client.ready
  f.ws.frame(message(8))
  f.ws.frame({op:9,d:false})
  await f.fire(5000)
  f.hello()
  assert.equal(f.frames.at(-1).op,2)
  assert.equal(f.urls.at(-1),gatewayURL+'/?v=10&encoding=json')
  assert.deepEqual(f.events,[{s:8}])
  f.client.close()
  assert.equal(f.alarms.size,0)
})

for (const code of [4004,4010,4011,4012,4013,4014]) test('fatal gateway code '+code+' stops reconnect',async t=>{
  const f=await wire(t)
  f.ws.lose(code)
  assert.equal(await f.client.ready,false)
  assert.equal(f.client.status(),'HALTED')
  assert.equal(f.alarms.size,0)
  if (code===4014) assert.deepEqual(f.notices,['DISCORD_INTENT'])
})

test('only secure official gateway hosts may receive bot authentication',()=>{
  for (const url of ['ws://gateway.discord.gg','wss://gateway.discord.gg.invalid','wss://x@gateway.discord.gg',
    'wss://unknown.discord.gg','wss://gateway.discord.gg/path','wss://gateway.discord.gg/?key=1',
    'wss://gateway.discord.gg:9090','wss://gateway.discord.gg#f']) assert.throws(()=>safeURL(url),/DISCORD_GATEWAY/)
})
