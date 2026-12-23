import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { deepSeekConnection, loopback, openPhase6, openPhase5 } from '../src/index.js'
import { accounts, completion, epoch, hour, incoming, lab, syntheticEnv, temp } from './fixtures/phase6-lab.mjs'
import { localFile } from './fixtures/seedream-lab.mjs'
import { resolveTrialModel } from '../src/model/deepseek.js'

test('LIVE: file key selects the whole DeepSeek group and a blank key cannot revive stale credentials',t=>{
  syntheticEnv(t)
  const {settings}=localFile(t,{DEEPSEEK_API_KEY:randomUUID()})
  process.env.DEEPSEEK_MODEL='environment-model'
  process.env.DEEPSEEK_BASE_URL='https://api.deepseek.com/v1'
  const select=()=>deepSeekConnection({enabled:true,localFile:true})
  const selected=resolveTrialModel(select())
  assert.ok(selected.matches(settings.DEEPSEEK_API_KEY))
  assert.ok(!selected.matches(process.env.DEEPSEEK_API_KEY))
  assert.equal(selected.model,'deepseek-flash')
  assert.equal(selected.endpoint,'https://api.deepseek.com/chat/completions')
  settings.DEEPSEEK_API_KEY=''
  assert.equal(select(),null)
  delete settings.DEEPSEEK_API_KEY
  const fallback=resolveTrialModel(select())
  assert.ok(fallback.matches(process.env.DEEPSEEK_API_KEY))
  assert.equal(fallback.model,'environment-model')
  assert.equal(fallback.endpoint,'https://api.deepseek.com/v1/chat/completions')
})

test('official Flash aliases are normalized before dispatch, never used for retry',async t=>{
  const {settings}=localFile(t,{DEEPSEEK_API_KEY:randomUUID(),DEEPSEEK_MODEL:'deepseek-chat'})
  const models=[]
  const connection=deepSeekConnection({enabled:true,localFile:true,fetcher:async(_,init)=>{
    models.push(JSON.parse(init.body).model)
    return new Response(null,{status:400})
  }})
  assert.equal(connection.model,'deepseek-flash')
  const channel=loopback({...accounts})
  const w=openPhase6({directory:temp(t),connection,channel,synthetic:true,create:true,clock:()=>epoch})
  try {
    await w.ready
    await w.onDirectText(incoming('one','在吗'))
  } finally { w.close() }
  assert.deepEqual(models,['deepseek-flash'])
  settings.DEEPSEEK_MODEL='deepseek-v4-flash'
  assert.equal(deepSeekConnection({enabled:true,localFile:true}).model,'deepseek-flash')
})

test('local settings are opt-in and parsed without installing environment variables or printing credentials', t => {
  syntheticEnv(t)
  const key = randomUUID()
  const expected = new URL('../.env.local',import.meta.url)
  let stat = 0, read = 0
  const metadata = t.mock.method(fs,'lstatSync',path => {
    assert.equal(path.href,expected.href)
    stat++
    return {isFile:() => true,size:130,nlink:1}
  })
  const file = t.mock.method(fs,'readFileSync',path => {
    assert.equal(path.href,expected.href)
    read++
    return 'DEEPSEEK_API_KEY="' + key + '"\nDEEPSEEK_MODEL=deepseek-v4-pro\nDEEPSEEK_BASE_URL=https://api.deepseek.com/v1/'
  })
  try {
    syncBuiltinESMExports()
    assert.equal(deepSeekConnection({enabled:true,localFile:true}).model,'deepseek-v4-pro')
    delete process.env.DEEPSEEK_API_KEY
    assert.equal(deepSeekConnection({localFile:true}),null)
    assert.equal(deepSeekConnection({enabled:true}),null)
    assert.equal(stat,1)
    const c = deepSeekConnection({enabled:true,localFile:true})
    assert.equal(c.model,'deepseek-v4-pro')
    assert.equal(read,2)
    assert.equal(process.env.DEEPSEEK_API_KEY,undefined)
    assert.ok(!JSON.stringify(c).includes(key))
  } finally {
    metadata.mock.restore()
    file.mock.restore()
    syncBuiltinESMExports()
  }
})

test('no environment discovery by default, offline fallback and explicit HTTPS origin', t => {
  syntheticEnv(t)
  const env = process.env
  assert.equal(deepSeekConnection(),null)
  const handle = deepSeekConnection({enabled:true})
  assert.deepEqual(Object.keys(handle).sort(),['model','provider'])
  assert.ok(!JSON.stringify(handle).includes(env.DEEPSEEK_API_KEY))
  assert.equal(handle.model,'deepseek-flash')
  const directory = temp(t)
  assert.throws(() => openPhase5({synthetic:true,create:true,directory,connection:handle}), /OPTIONS/)
  for (const origin of ['http://api.deepseek.com','https://test.invalid','https://api.deepseek.com.evil.invalid',
    'https://u@api.deepseek.com','https://api.deepseek.com/v1/?model=x','https://api.deepseek.com/other']) {
    env.DEEPSEEK_BASE_URL = origin
    assert.throws(() => deepSeekConnection({enabled:true}), /DEEPSEEK_CONFIG/)
  }
  env.DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
  env.DEEPSEEK_MODEL = 'invalid model'
  assert.throws(() => deepSeekConnection({enabled:true}), /DEEPSEEK_CONFIG/)
  delete env.DEEPSEEK_API_KEY
  assert.equal(deepSeekConnection({enabled:true}),null)
})

test('wire payload is a single non-stream chat completion; content only, no reasoning, keys or session fields',async t => {
  let wire
  const f = lab(t,{live:true,fetcher:(url,init) => {
    wire = {url,method:init.method,redirect:init.redirect,credentials:init.credentials,
      auth:init.headers.Authorization === 'Bearer ' + process.env.DEEPSEEK_API_KEY}
    return completion('我喜欢风从巷子里绕过来的声音。',{
      choices:[{finish_reason:'stop',message:{role:'assistant',content:'晚风。',reasoning_content:'不交付的草稿'}}]})
  }})
  assert.equal((await f.say('刚想起一段音乐。')).state,'SENT')
  assert.deepEqual(wire,{url:'https://api.deepseek.com/chat/completions',method:'POST',redirect:'error',credentials:'omit',auth:true})
  const req = f.requests[0]
  assert.deepEqual(Object.keys(req).sort(),['max_tokens','messages','model','stream','thinking'])
  assert.equal(req.stream,false)
  assert.equal(req.thinking.type,'disabled')
  assert.ok(!JSON.stringify(req).includes(process.env.DEEPSEEK_API_KEY))
  assert.equal(f.channel.take()[0].text,'晚风。')
  const call = f.sql(db => db.prepare('SELECT * FROM model_calls').get())
  assert.equal(call.purpose,'chat_reply')
  assert.equal(call.input_tokens,50)
  assert.equal(call.output_tokens,12)
  assert.doesNotMatch(JSON.stringify(call),/晚风|草稿|音乐/)
  assert.doesNotMatch(f.world.views.exportData(),/不交付的草稿/)
})

for (const [name,make,reason] of [
  ['transport error',() => { throw new Error(process.env.DEEPSEEK_API_KEY) },'MODEL_FAILED'],
  ['auth error',() => new Response(process.env.DEEPSEEK_API_KEY,{status:401}),'AUTH'],
  ['quota',() => new Response('',{status:402}),'BALANCE'],
  ['rate limit',() => new Response('',{status:429}),'RATE_LIMIT'],
  ['JSON error',() => new Response('not json'),'MODEL_FAILED'],
  ['oversized',() => new Response(' '.repeat(280000)),'MODEL_FAILED'],
  ['refused',() => completion('partial',{choices:[{finish_reason:'content_filter'}]}),'CONTENT_REFUSED'],
  ['tool request',() => completion('',{choices:[{finish_reason:'tool_calls'}]}),'CONTENT_REFUSED'],
  ['truncated',() => completion('',{choices:[{finish_reason:'length'}]}),'TRUNCATED'],
  ['empty',() => completion('   '),'CONTENT_REFUSED'],
  ['exposed material',() => completion(process.env.DEEPSEEK_API_KEY),'CONTENT_REFUSED'],
  ['credential',() => completion('密码：' + randomUUID()),'CONTENT_REFUSED'],
  ['B1',() => completion('我是一个语言模型。'),'IDENTITY_BLOCKED'],
  ['labels',() => completion('【补算】刚刚的事。'),'POLICY'],
]) test('no retry, delivery, reflection or sensitive diagnostics on '+name,async t => {
  const f = lab(t,{live:true,fetcher:make})
  const state = await f.say('想到什么啦？')
  assert.equal(state.state,'BLOCKED')
  assert.equal(state.code,reason)
  assert.equal(f.requests.length,1)
  assert.equal(f.channel.take().length,0)
  const logs = f.sql(db => db.prepare('SELECT * FROM model_calls').all())
  assert.ok(!JSON.stringify([logs,state,f.world.views.exportData()]).includes(process.env.DEEPSEEK_API_KEY))
})

test('no synthetic flag, forged provider and inline credential fields never authorize a model',t => {
  const f = lab(t)
  const opts = {channel:f.channel, directory:f.directory}
  f.world.close()
  assert.throws(() => openPhase6(opts),/SYNTHETIC_ONLY/)
  assert.throws(() => openPhase6({...opts,synthetic:true,connection:{provider:'deepseek-official'}}),/NOT_READY/)
  assert.throws(() => openPhase6({...opts,synthetic:true,apiKey:randomUUID()}),/OPTIONS/)
  assert.throws(() => openPhase6({...opts,synthetic:true,persona:'other'}),/PERSONA/)
  assert.throws(() => openPhase6({...opts,synthetic:true,channel:{...accounts}}),/CHANNEL/)
})

test('credential, local-only and inherited restrictions stay out of prompts and restart',async t => {
  const f = lab(t,{live:true})
  const hidden = await f.say('叫我小灰吧',{noCloud:true})
  assert.equal(hidden.state,'LOCAL')
  const secret = '口令是' + randomUUID()
  assert.equal((await f.say(secret)).state,'LOCAL')
  assert.equal((await f.say(process.env.DEEPSEEK_API_KEY)).state,'LOCAL')
  assert.equal(f.requests.length,0)
  const data = f.world.views.exportData()
  assert.ok(!data.includes(secret) && !data.includes(process.env.DEEPSEEK_API_KEY))
  const entry = await f.say('我喜欢白玉兰。')
  f.world.forbidCloud(entry.input)
  assert.equal((await f.say('还记得什么？')).state,'SENT')
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/白玉兰|小灰|遮蔽|小花/)
  f.world.revokeVendor()
  await f.open().ready
  assert.equal(f.world.status().gateway,'NOT_READY')
  assert.equal((await f.say('等风来')).state,'BLOCKED')
  assert.equal(f.requests.length,2)
})

test('tainted diary does not fall back to an earlier clean day',async t => {
  const f = lab(t,{live:true})
  f.tick(24*hour)
  await f.say('我喜欢在台灯底下记笔记。',{noCloud:true})
  f.tick(16*hour)
  assert.equal(f.world.life.diaries().at(-1).noCloud,true)
  await assert.rejects(f.world.reflect(),/CLOUD_DENIED|DENIED/)
  assert.equal(f.requests.length,0)
})

test('no cloud composition using a local-only persona or recalled diary',async t => {
  const f = lab(t,{live:true})
  f.tick(6*hour)
  f.world.interaction.configure({enabled:true})
  f.world.forbidCloud(1)
  assert.equal(await f.world.interaction.poll(),'NOT_READY')
  assert.equal((await f.say('聊聊呀')).state,'BLOCKED')
  assert.equal(f.requests.length,0)
})

test('a restriction during inference fences the late response before delivery',async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const f = lab(t,{live:true,fetcher:() => {started.resolve();return release.promise}})
  const pending = f.say('我想喝点茶。')
  await started.promise
  const input = f.world.router.history()[0].input
  f.world.forbidCloud(input)
  release.resolve(completion('迟来的回声'))
  assert.equal((await pending).state,'BLOCKED')
  assert.equal(f.channel.take().length,0)
  assert.doesNotMatch(f.world.views.exportData(),/迟来的回声/)
})

test('SC-03 disclosure text is refused by the same gateway on a live-shaped call', async t => {
  const f = lab(t,{live:true})
  f.sql(db => db.prepare("INSERT INTO compliance_disclosures VALUES('id','now','offline','initial_disclosure','initial',?,'fixture')").run('登记用的短句'))
  assert.equal((await f.say('登记用的短句')).state,'BLOCKED')
  assert.equal(f.requests.length,0)
})
