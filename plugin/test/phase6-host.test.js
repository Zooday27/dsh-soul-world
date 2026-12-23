import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { accounts, completion, incoming, syntheticEnv, temp } from './fixtures/phase6-lab.mjs'
import * as plugin from '../src/index.js'
import * as standalone from '../src/phase6/host.js'

// Faithful subset of the rc.5 context: a nested provide also owns an
// effect. Any undeclared service access (incl. credentials) is an error.
function cordis() {
  const services = new Map(), effects = []
  const ctx = new Proxy({
    effect(fn) { const undo = fn(); effects.unshift(undo); return undo },
    provide(key,value) {
      if (services.has(key)) throw Error('duplicate')
      services.set(key,value)
      return ctx.effect(() => () => services.delete(key))
    },
  },{get(target,name) {
    if (!Object.hasOwn(target,name)) throw Error('missing injection ' + name)
    return target[name]
  }})
  return { ctx, services, dispose(){ for (const stop of effects.splice(0)) stop() } }
}

for (const entry of [standalone,plugin]) test('Cordis mount -> delivery -> dispose -> reattach: '+entry.name,async t => {
  const host = cordis()
  t.after(() => host.dispose())
  const directory = temp(t)
  const options = {synthetic:true,...accounts,directory,persona:'music',scheduler:true}
  const mount = () => {
    entry.apply(host.ctx,entry === plugin ? {phase6:options} : options)
    return host.services.get('soulWorldTrial')
  }
  if (entry === standalone) assert.deepEqual(entry.inject,[])
  const s = mount()
  await s.ready
  assert.equal(s.mode,'offline')
  assert.equal(s.status().state,'CURRENT')
  const event = incoming(1,'喜欢什么？')
  assert.equal((await s.receive(event)).state,'SENT')
  assert.match(s.take()[0].text,/旋律/)
  assert.equal(s.control,undefined)
  if (entry === plugin) assert.equal(plugin.runtimes.get(host.ctx).phase6.character.name,'微澜')
  host.dispose()
  assert.equal(host.services.size,0)
  assert.equal(s.status().state,'CLOSED')
  assert.ok(!plugin.runtimes.has(host.ctx))
  const second = mount()
  await second.ready
  assert.equal(await second.receive(event),null)
  assert.equal((await second.receive(incoming(2,'你好'))).state,'SENT')
})

test('opt-in Cordis + direct DeepSeek + Scheme B; no DSH session, credential service or ambient agent',async t => {
  const host = cordis()
  t.after(() => host.dispose())
  const directory = temp(t)
  syntheticEnv(t)
  const requests = []
  t.mock.method(globalThis,'fetch',async (url,init) => {
    requests.push(JSON.parse(init.body))
    return completion('今天我读了半页诗。')
  })
  standalone.apply(host.ctx,{synthetic:true,...accounts,directory,live:true,persona:'verse'})
  const s = host.services.get('soulWorldTrial')
  await s.ready
  assert.equal(s.mode,'DeepSeek')
  assert.equal(requests.length,0)
  assert.equal(await s.receive(incoming(1,'群里的消息',{kind:'group'})),null)
  assert.equal((await s.receive(incoming(2,'今天呢？'))).state,'SENT')
  assert.equal(requests.length,1)
  assert.match(requests[0].messages[0].content,/小满/)
  assert.doesNotMatch(JSON.stringify(requests),/account|session|actor-demo|owner-demo|群里的/)
  assert.equal(s.take()[0].text,'今天我读了半页诗。')
})

test('host missing configuration or services stops before installation; no silent legacy startup',t => {
  const host = cordis()
  const config = {synthetic:true,...accounts,directory:temp(t)}
  syntheticEnv(t)
  delete process.env.DEEPSEEK_API_KEY
  for (const extra of [{synthetic:false},{directory:'relative'},{credential:randomUUID()},
    {live:'yes'},{live:true},{accountId:accounts.ownerId},{dataDir:'anything'}]) {
    assert.throws(() => standalone.apply(host.ctx,{...config,...extra}),/TRIAL_CONFIG|DEEPSEEK_NOT_CONFIGURED|PEER/)
  }
  assert.throws(() => standalone.apply({effect(){}},config),/DSH_CONTEXT/)
  assert.throws(() => plugin.apply(host.ctx,{phase6:config,phase5:{}}),/single runtime/)
  assert.equal(host.services.size,0)
})

test('disposing the native plugin aborts live work with no late handoff or credential exposure',async t => {
  const host = cordis()
  t.after(() => host.dispose())
  const directory = temp(t)
  syntheticEnv(t)
  const started = Promise.withResolvers()
  t.mock.method(globalThis,'fetch',async (_,init) => {
    started.resolve(init.signal)
    await new Promise(resolve => init.signal.addEventListener('abort',resolve,{once:true}))
    return completion('这条来得太晚了。')
  })
  standalone.apply(host.ctx,{synthetic:true,...accounts,directory,live:true})
  const s = host.services.get('soulWorldTrial')
  const reply = s.receive(incoming(1,'听得到吗'))
  const signal = await started.promise
  host.dispose()
  assert.equal(signal.aborted,true)
  assert.equal(await reply,null)
  assert.deepEqual(s.take(),[])
})
