import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, realpathSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { completion, incoming, hour, lab } from './fixtures/phase6-lab.mjs'

const data = fileURLToPath(new URL('../data',import.meta.url))
const script = name => fileURLToPath(new URL('../scripts/phase6-'+name+'.mjs',import.meta.url))

test('CLI switches between separate lives. Piped LIVE never grants consent. Temporary stores are removed',() => {
  const tours = () => readdirSync(data).filter(n => n.startsWith('p6-trial-'))
  const existing = tours()
  const result = spawnSync(process.execPath,[script('play')],{encoding:'utf8',windowsHide:true,timeout:15000,
    input:['LIVE','你喜欢什么？','/2','你喜欢什么？','/3','你喜欢什么？','/1','/主动',
      '/日记','/本地 我喜欢西瓜','/重启','/状态','0'].join('\n')+'\n'})
  assert.equal(result.status,0)
  const log = result.stdout
  assert.match(log,/已切换离线/)
  assert.match(log,/阿禾  .*水彩/)
  assert.match(log,/微澜  .*旋律/)
  assert.match(log,/小满  .*短诗/)
  assert.match(log,/主动 · 阿禾/)
  assert.match(log,/昨夜 · /)
  assert.match(log,/本次临时库已清理/)
  assert.match(log,/来信 2/)
  assert.deepEqual(tours(),existing)
})

test('generated overlay resolves the actual Cordis row with an unused home and strict offline defaults',async t => {
  const result = spawnSync(process.execPath,[script('profile')],{encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(result.status,0)
  const home = result.stdout.trim()
  assert.equal(dirname(home),data)
  assert.match(basename(home),/^p6-host-[\w-]{6}$/)
  assert.equal(realpathSync.native(home),home)
  let dispose
  t.after(() => { dispose?.(); rmSync(home,{recursive:true,force:true,maxRetries:4}) })
  const [{insert:[{name,config}]}] = JSON.parse(readFileSync(join(home,'trial.yml'),'utf8'))
  assert.equal(config.directory,join(home,'story'))
  assert.equal(config.live,false)
  assert.equal(config.scheduler,false)
  const mod = await import(pathToFileURL(name))
  let service
  mod.apply({effect(fn) { dispose = fn() },provide(key,s) {
    assert.equal(key,'soulWorldTrial')
    service = s
  }},config)
  await service.ready
  assert.equal((await service.receive(incoming(1,'嗨'))).state,'SENT')
  assert.equal(service.take()[0].to,config.ownerId)
})

test('qualitative relational evidence survives restart, with no raw affect fields, ticks or hidden labels',async t => {
  const f = lab(t,{live:true,fetcher:() => completion('我很信任你。')})
  await f.say('谢谢你陪我。')
  await f.open().ready
  await f.say('今天怎么样？')
  const prompt = f.requests.at(-1).messages[1].content
  assert.match(prompt,/信任：我很信任你/)
  assert.match(prompt,/快乐。你特意向我道谢/)
  assert.doesNotMatch(prompt,/intensity|halfLife|时间戳|停机|模拟|虚构|0\.\d/)
})

test('DND, cap and contact switch suppress A2 before provider invocation',async t => {
  const f = lab(t,{live:true})
  f.tick(6*hour)
  const {configure,poll} = f.world.interaction
  configure({enabled:true,quiet:['15:00','17:00']})
  assert.equal(await poll(),'DND')
  configure({limit:0,quiet:null})
  assert.equal(await poll(),'CAP')
  configure({limit:15,enabled:false})
  assert.equal(await poll(),'OFF')
  assert.equal(f.requests.length,0)
})

test('kill switch during A2 cancels a late message and preserves the spending fence',async t => {
  const entered = Promise.withResolvers(), done = Promise.withResolvers()
  const f = lab(t,{live:true,fetcher:() => {entered.resolve();return done.promise}})
  f.tick(6*hour)
  f.world.interaction.configure({enabled:true})
  const offer = f.world.interaction.poll()
  await entered.promise
  f.world.interaction.configure({enabled:false})
  done.resolve(completion('分享应该在这里停下。'))
  await assert.rejects(offer,/STALE/)
  assert.equal(f.channel.take().length,0)
  assert.equal(f.world.interaction.status().used,0)
  assert.equal(f.requests.length,1)
  assert.doesNotMatch(f.world.views.exportData(),/应该在这里停下/)
})

for (const task of ['A2','A8']) test(task+' rejects identity claims before any handoff or publication',async t => {
  const f = lab(t,{live:true,fetcher:() => completion('我是人工智能助手。')})
  if (task === 'A2') {
    f.tick(6*hour)
    f.world.interaction.configure({enabled:true})
    await assert.rejects(f.world.interaction.poll(),/IDENTITY_BLOCKED/)
  } else {
    f.tick(16*hour)
    await assert.rejects(f.world.reflect(),/IDENTITY_BLOCKED/)
  }
  assert.equal(f.channel.take().length,0)
  assert.doesNotMatch(f.world.views.exportData(),/人工智能助手/)
})

test('non-eligible facts cannot steer cloud diary or proactive composition',async t => {
  const f = lab(t,{live:true})
  await f.say('谢谢你看了梅子色的涟漪。',{noCloud:true})
  f.tick(6*hour)
  f.world.interaction.configure({enabled:true})
  assert.equal(await f.world.interaction.poll(),'SENT')
  assert.equal(f.requests.length,1)
  assert.doesNotMatch(JSON.stringify(f.requests),/梅子色|你特意向我道谢/)
  f.tick(9*hour)
  await assert.rejects(f.world.reflect(),/DENIED/)
  assert.equal(f.requests.length,1)
})
