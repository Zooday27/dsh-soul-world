import test from 'node:test'
import assert from 'node:assert/strict'
import { D,lab,room } from './fixtures/discord-lab.mjs'
import { completion,hour } from './fixtures/phase6-lab.mjs'
import { localFile } from './fixtures/seedream-lab.mjs'
import { randomUUID } from 'node:crypto'
import { readdirSync,renameSync } from 'node:fs'
import { join } from 'node:path'

test('LIVE: legacy Flash auth failure -> file model with same identity and durable restrictions',async t=>{
  const file=localFile(t)
  const f=await lab(t,{localFile:true,model:(_,i)=>i===1?new Response(null,{status:401}):completion('在呢。')})
  await f.say('第一轮')
  assert.ok(f.notices.includes('AUTH'))
  assert.equal(f.prompts[0].model,'deepseek-flash')
  Object.assign(file.settings,{DEEPSEEK_API_KEY:randomUUID(),DEEPSEEK_MODEL:'deepseek-v4-pro'})
  await f.open()
  await f.say('第二轮')
  assert.equal(f.prompts[1].model,'deepseek-v4-pro')
  assert.equal(f.posts.length,1)
  assert.ok(!f.notices.includes('DISCORD_SCOPE'))
  file.settings.DEEPSEEK_BASE_URL='https://api.deepseek.com/v1'
  await f.open()
  await f.say('第三轮')
  assert.ok(f.notices.includes('WORLD_BINDING'))
  assert.equal(f.posts.length,1)
})

test('LIVE: normalize an old Chat setting before opening a store and reuse it on Flash',async t=>{
  const file=localFile(t,{DEEPSEEK_API_KEY:randomUUID(),DEEPSEEK_MODEL:'deepseek-chat'})
  const f=await lab(t,{localFile:true})
  await f.say('一个蓝色书架')
  file.settings.DEEPSEEK_MODEL='deepseek-flash'
  await f.open()
  await f.say('我说过什么？')
  assert.deepEqual(f.prompts.map(p=>p.model),['deepseek-flash','deepseek-flash'])
  assert.match(f.prompts[1].messages[1].content,/蓝色书架/)
  assert.equal(f.posts.length,2)
})

test('LIVE: missing witness remains isolated; no replacement or false permission report',async t=>{
  const f=await lab(t)
  await f.say('你好')
  f.bot.close()
  for(const row of readdirSync(f.directory,{withFileTypes:true})) if(row.isDirectory())
    renameSync(join(f.directory,row.name,'w.sqlite'),join(f.directory,row.name,'missing'))
  for(const k of ['DISCORD_DIARY_CHANNEL_ID','DISCORD_DISCOVERY_CHANNEL_ID']) delete process.env[k]
  await f.open()
  await f.say('再见')
  assert.ok(f.notices.includes('WORLD_STORAGE'))
  assert.ok(!f.notices.includes('DISCORD_SCOPE'))
  assert.equal(f.posts.length,1)
})

test('LIVE: real DM and channel identity failures stay distinct from local restore errors',async t=>{
  let mismatch='recipient'
  const f=await lab(t,{room:id=>mismatch==='recipient'
    ? {...room(id),recipients:[{id:D.friend}]} : {...room(id),id:D.friendDM}})
  await f.say('收件人核对')
  assert.equal(f.notices.at(-1),'DISCORD_DM')
  mismatch='channel'
  await f.say('频道核对')
  assert.equal(f.notices.at(-1),'DISCORD_SCOPE')
  assert.equal(f.prompts.length,0)
  assert.equal(f.posts.length,0)
})

const friend = {who:D.friend}
const stranger = {who:D.guest}
const server = {server:true}

for (const [mode,ids] of [['owner_only',[D.dm]],['allowlist',[D.dm,D.friendDM]],['open',[D.dm,D.friendDM,D.guestDM]]])
  test('admission '+mode+' on exact string IDs and no bot loops',async t=>{
    const f=await lab(t,{mode})
    for (const extra of [{author:{id:D.owner,bot:true}},{author:{id:D.bot}},
      {author:{id:D.owner,system:true}},{webhook_id:D.bot},{application_id:D.bot},
      {type:7},{type:20},{channel_id:D.diary},{member:{}},{attachments:[{}]},
      {timestamp:'unknown'},{message_snapshots:[{}]},{author:{id:Number(D.owner)}}])
      f.emit('不该出现',{extra})
    f.emit('你好')
    f.emit('朋友',friend)
    f.emit('路过',stranger)
    await f.bot.drain()
    assert.deepEqual(f.posts.map(r=>r.id),ids)
    assert.equal(f.prompts.length,ids.length)
    assert.doesNotMatch(JSON.stringify(f.prompts),/不该出现/)
    assert.ok(f.auth)
    assert.equal(f.bot.type,undefined)
    assert.equal(f.bot.take,undefined)
  })

test('DM, server room and each speaker have separate SQLite history, emotion and relationship after restart',async t=>{
  const f=await lab(t,{mode:'allowlist',model:(_,i)=>completion(i===1?'我很信任你。':'你好呀。')})
  await f.say('我们一起完成了粉色纸船。')
  await f.say('我叫青苔。',friend)
  await f.say('今天提到紫色风车。',server)
  await f.say('见到小鸟。',{...server,...friend})
  for (const p of f.prompts.slice(1)) assert.doesNotMatch(JSON.stringify(p),/粉色纸船|我很信任你|快乐|兴奋/)
  await f.open()
  await f.say('接着说。',friend)
  await f.say('接着说。',server)
  await f.say('接着说。',{...friend,...server})
  await f.say('接着说。')
  const turns = f.prompts.slice(-4).map(p=>p.messages[1].content)
  assert.match(turns[0],/青苔/)
  assert.doesNotMatch(turns[0],/风车|小鸟|纸船|很信任/)
  assert.match(turns[1],/紫色风车/)
  assert.doesNotMatch(turns[1],/青苔|小鸟|纸船|很信任/)
  assert.match(turns[2],/小鸟/)
  assert.doesNotMatch(turns[2],/青苔|风车|纸船|很信任/)
  assert.match(turns[3],/粉色纸船/)
  assert.match(turns[3],/信任：我很信任你/)
  assert.doesNotMatch(turns[3],/青苔|风车|小鸟/)
  assert.deepEqual(f.posts.slice(-4).map(p=>p.id),[D.friendDM,D.chat,D.chat,D.dm])
})

test('only actual single-user DMs or explicitly selected guild text channel; reject masquerade and group DMs',async t=>{
  const f=await lab(t,{mode:'open',room:id=>id===D.friendDM ? {...room(id),type:3}:room(id)})
  await f.say('群聊',friend)
  await f.say('错误的收件人',{extra:{channel_id:D.guestDM}})
  await f.say('错误的服务器',{server:true,extra:{guild_id:D.guest}})
  await f.say('专栏',{server:true,extra:{channel_id:D.discovery}})
  await f.say('未登记',{server:true,extra:{channel_id:D.dm}})
  assert.equal(f.prompts.length,0)
  assert.equal(f.posts.length,0)
})

test('owner DM commands never enter cognition. Friends and the owner in guild cannot administer',async t=>{
  const f=await lab(t,{mode:'open'})
  for (const options of [server,friend,stranger,{...friend,...server}]) {
    for (const cmd of ['!主动开','!静音','!日记','!发现','!检查','!维护','!发布日记','!发布发现','!状态','!帮助','/admin'])
      f.emit(cmd,options)
  }
  await f.bot.drain()
  assert.equal(f.posts.length,0)
  assert.equal(f.calls.length,1)
  await f.say('!状态')
  assert.match(f.posts[0].body.content,/已关闭/)
  const first=await f.say('!主动开')
  await f.say('!静音')
  await f.open()
  await f.say('!主动开',{id:first})
  await f.say('!状态')
  assert.match(f.posts.at(-1).body.content,/已关闭/)
  await f.say('!维护')
  assert.match(f.posts.at(-1).body.content,/维护记录/)
  assert.equal(f.prompts.length,0)
  assert.ok(f.posts.every(p=>p.id===D.dm))
})

test('non-owner quota is per user over DMs and guild, survives restart, never debits owner',async t=>{
  const f=await lab(t,{mode:'open'})
  for(let i=0;i<6;i++) f.emit('消息'+i,{...friend,server:i%2===0})
  await f.bot.drain()
  assert.equal(f.posts.length,5)
  assert.ok(f.notices.includes('DISCORD_SLOW'))
  await f.open()
  await f.say('太快',friend)
  await f.say('第二人',stranger)
  await f.say('主人')
  assert.equal(f.posts.length,7)
  f.advance(60001)
  await f.say('下一分钟',friend)
  assert.equal(f.posts.length,8)
  assert.doesNotMatch(JSON.stringify(f.prompts),/太快/)
})

test('replay, original ordering and no-cloud closure, including persisted origin after reconnect',async t=>{
  const f=await lab(t)
  const later=f.emit('稍后的一朵云')
  f.emit('更早的雨',{at:f.now-1000})
  f.emit('重复',{id:later})
  await f.bot.drain()
  assert.equal(f.posts.length,2)
  assert.doesNotMatch(JSON.stringify(f.prompts[0]),/稍后/)
  assert.match(JSON.stringify(f.prompts[1]),/更早的雨/)
  await f.say('/本地 我喜欢这个秘密蓝色。')
  await f.say(process.env.DISCORD_BOT_TOKEN)
  await f.say(process.env.DEEPSEEK_API_KEY)
  assert.equal(f.posts.length,2)
  f.advance(hour)
  await f.open()
  await f.say('重投',{id:later})
  await f.say('说点别的')
  assert.equal(f.posts.length,3)
  const trace = JSON.stringify([f.posts,f.prompts,f.notices])
  assert.doesNotMatch(trace,/秘密蓝色|重投|遮蔽/)
  assert.ok(!trace.includes(process.env.DISCORD_BOT_TOKEN) && !trace.includes(process.env.DEEPSEEK_API_KEY))
})

test('changing from open to owner_only stops guest admission even for a previously known peer',async t=>{
  const f=await lab(t,{mode:'open'})
  await f.say('你好',friend)
  process.env.DISCORD_CHAT_MODE='owner_only'
  await f.open()
  await f.say('第二次',friend)
  assert.equal(f.posts.length,1)
})
