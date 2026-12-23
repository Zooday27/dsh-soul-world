import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join,dirname,basename } from 'node:path'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { D,environment,clearEnv,lab } from './fixtures/discord-lab.mjs'
import { temp } from './fixtures/phase6-lab.mjs'
import { openDiscordBot } from '../src/index.js'
import { discordConfig } from '../src/discord/config.js'
import * as host from '../src/discord/host.js'

const data = fileURLToPath(new URL('../data',import.meta.url))
const script = name => fileURLToPath(new URL('../scripts/phase6-'+name+'.mjs',import.meta.url))

test('piped LIVE is not consent, CLI has isolated identities, commands, discovery and cleanup', t=>{
  environment(t,'open')
  const result=spawnSync(process.execPath,[script('discord')],{encoding:'utf8',windowsHide:true,timeout:20000,
    input:['LIVE','叫我小荷吧','/好友','我的称呼','/主人','/频道','我的称呼','/私聊',
      '我的称呼','!主动开','/下午','!检查','/明天','!发布日记','!发布发现','/退出'].join('\n')})
  assert.equal(result.status,0)
  assert.match(result.stdout,/离线模拟/)
  assert.match(result.stdout,/频道 · 我不确定/)
  assert.match(result.stdout,/私聊 · 我记得，你让我叫你小荷/)
  assert.match(result.stdout,/日记栏 · 窗边日记/)
  assert.match(result.stdout,/发现栏 · 今天读到/)
  assert.match(result.stdout,/临时模拟库已清理/)
  for (const key of [process.env.DISCORD_BOT_TOKEN,process.env.DEEPSEEK_API_KEY])
    assert.ok(!result.stdout.includes(key) && !result.stderr.includes(key))
})

test('generated Cordis overlay selects Discord, no implicit agent or live service; unload closes the socket',async t=>{
  const run = spawnSync(process.execPath,[script('profile'),'--discord'],{windowsHide:true,encoding:'utf8',timeout:10000})
  assert.equal(run.status,0)
  const dir=run.stdout.trim()
  assert.equal(dirname(dir),data)
  assert.match(basename(dir),/^p6-host-[a-z0-9_-]{6}$/i)
  assert.equal(fs.realpathSync.native(dir),dir)
  let service,dispose
  t.after(()=>{dispose?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})})
  const [{insert:[{name,config}]}]=JSON.parse(fs.readFileSync(join(dir,'trial.yml'),'utf8'))
  assert.equal(config.live,false)
  assert.equal((await import(pathToFileURL(name))).apply,host.apply)
  assert.deepEqual(host.inject,[])
  const ctx={effect(fn){dispose=fn()},provide(key,value){assert.equal(key,'soulWorldDiscord');service=value}}
  assert.throws(()=>host.apply(ctx,{...config,token:randomUUID()}),/DISCORD_CONFIG/)
  host.apply(ctx,config)
  assert.ok(await service.ready)
  assert.equal(service.mode,'offline')
  assert.equal(service.profile,undefined)
  await service.type('你好')
  assert.equal(service.take()[0].channel,D.dm)
  dispose()
  assert.equal(service.status(),'CLOSED')
})

test('incomplete credentials and disabled mode always fall back to mocks for BOTH providers',async t=>{
  let calls=0
  function reject(){ calls++; throw Error('live request') }
  for (const key of [null,'DISCORD_BOT_TOKEN','ALLOWED_DISCORD_USER_ID','DEEPSEEK_API_KEY']) {
    environment(t)
    if (key) delete process.env[key]
    const bot=openDiscordBot({directory:temp(t),live:key!==null,synthetic:true},
      {fetcher:reject,modelFetch:reject,socketFactory:reject})
    try {
      assert.equal(bot.mode,'offline')
      await bot.type('你好')
      assert.equal(bot.take().length,1)
    } finally {bot.close()}
  }
  assert.equal(calls,0)
})

test('empty, invalid and conflicting configurations fail before connecting or touching a real account',t=>{
  environment(t)
  const opts={directory:temp(t),synthetic:true,live:true}
  assert.throws(()=>openDiscordBot({...opts,synthetic:false}),/SYNTHETIC_ONLY/)
  assert.throws(()=>openDiscordBot({...opts,token:randomUUID()}),/DISCORD_CONFIG/)
  assert.throws(()=>host.apply({},{}),/DSH_CONTEXT/)
  for (const [key,value] of [['ALLOWED_DISCORD_USER_ID','Bob'],['DISCORD_CHAT_MODE','all'],
    ['ALLOWED_DISCORD_USER_IDS','invalid'],['DISCORD_CHAT_CHANNEL_ID',D.diary],
    ['DISCORD_ALLOW_PROFILE','yes'],['DISCORD_DISCOVERY_CHANNEL_ID',D.diary],
    ['DISCORD_DIARY_CHANNEL_ID','-123'],['DISCORD_BOT_TOKEN','Bot '+randomUUID()]]) {
    environment(t)
    process.env[key]=value
    assert.throws(()=>discordConfig(false),/DISCORD_CONFIG/)
  }
})

test('dotenv is opt-in, follows a single source and never installs process credentials',t=>{
  clearEnv()
  t.after(clearEnv)
  const file=new URL('../.env.local',import.meta.url)
  const original=fs.lstatSync,read=fs.readFileSync
  const token=randomUUID()
  const stat=t.mock.method(fs,'lstatSync',(name,...args)=>name.href===file.href ?
    {size:180,isFile:()=>true,nlink:1}:original(name,...args))
  const content=t.mock.method(fs,'readFileSync',(name,...args)=>name.href===file.href ?
    ['DISCORD_BOT_TOKEN='+token,'ALLOWED_DISCORD_USER_ID='+D.owner,'DISCORD_CHAT_MODE=allowlist',
      'ALLOWED_DISCORD_USER_IDS='+D.friend+', '+D.guest].join('\n'):read(name,...args))
  try {
    syncBuiltinESMExports()
    assert.equal(discordConfig(false),null)
    const cfg=discordConfig(true)
    assert.ok(cfg.token===token)
    assert.deepEqual([...cfg.peers],[D.friend,D.guest])
    assert.equal(process.env.DISCORD_BOT_TOKEN,undefined)
    process.env.DISCORD_BOT_TOKEN=randomUUID()
    assert.equal(discordConfig(true),null)
  } finally {
    stat.mock.restore()
    content.mock.restore()
    syncBuiltinESMExports()
  }
})

test('owner and guest DM recovery after disconnect in the receive window restores only admitted routes',async t=>{
  const f=await lab(t,{mode:'allowlist'})
  const id=f.emit('晴天暗号')
  f.emit('朋友的文字',{who:D.friend})
  f.ws.lose(4014)
  await f.bot.drain()
  assert.equal(f.posts.length,0)
  process.env.DISCORD_CHAT_MODE='owner_only'
  await f.open()
  assert.deepEqual(f.posts.map(p=>p.id),[D.dm])
  await f.say('重投',{id})
  assert.equal(f.posts.length,1)
  assert.equal(f.prompts.length,1)
  assert.doesNotMatch(JSON.stringify(f.prompts),/朋友的文字/)
})
