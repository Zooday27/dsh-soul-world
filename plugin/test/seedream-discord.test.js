import test from 'node:test'
import assert from 'node:assert/strict'
import { lab, D, room } from './fixtures/discord-lab.mjs'
import { hour, completion } from './fixtures/phase6-lab.mjs'
import { dataURL,ok,localFile,png,sample } from './fixtures/seedream-lab.mjs'

async function studio(t,{settings,make,profile=true,...options}={}) {
  const file=localFile(t,settings)
  let authorized=true
  const calls=[]
  const f=await lab(t,{mode:'open',env:{DISCORD_ALLOW_PROFILE:String(profile)},...options,
    imageFetch:async (url,init)=>{
      authorized &&= init.headers.Authorization==='Bearer '+file.settings.SEEDREAM_API_KEY
      calls.push(JSON.parse(init.body))
      return make ? make(init) : ok()
    }})
  return {f,calls,file,auth:()=>authorized && f.auth}
}

test('global and per-server avatars and banner use signed-in self only, shared quota, no raw keys',async t=>{
  const {f,calls,file,auth}=await studio(t)
  await f.bot.images.updateAvatar({...sample,referenceImages:[png]})
  await f.bot.images.updateAvatar(sample,D.guild)
  await f.bot.images.updateBanner(D.guild,sample)
  assert.ok(auth())
  assert.equal(calls[0].image,dataURL)
  assert.equal(calls[0].size,'2048x2048')
  assert.equal(calls[2].size,'3200x1280')
  const patches=f.calls.filter(c=>c.method==='PATCH')
  assert.deepEqual(patches.map(p=>p.path),['/users/@me','/guilds/'+D.guild+'/members/@me',
    '/guilds/'+D.guild+'/members/@me'])
  assert.deepEqual(patches.map(p=>p.body),[{avatar:dataURL},{avatar:dataURL},{banner:dataURL}])
  assert.ok(!JSON.stringify([patches,calls,f.notices,f.bot.images]).includes(file.settings.SEEDREAM_API_KEY))
  await f.open()
  await assert.rejects(f.bot.images.generateImage(sample),/IMAGE_DAILY_CAP/)
  await f.say('!画额')
  assert.match(f.posts.at(-1).body.content,/3\/3/)
  assert.equal(calls.length,3)
})

test('disabled or invalid profile target never spends a generation',async t=>{
  const {f,calls}=await studio(t,{profile:false})
  await assert.rejects(f.bot.images.updateAvatar(sample),/PROFILE_OFF/)
  await assert.rejects(f.bot.images.updateBanner(D.guild,sample),/PROFILE_OFF/)
  process.env.DISCORD_ALLOW_PROFILE='true'
  await f.open()
  await assert.rejects(f.bot.images.updateAvatar(sample,D.guest),/ROOM/)
  await assert.rejects(f.bot.images.updateBanner(undefined,sample),/GUILD/)
  await assert.rejects(f.bot.images.updateAvatar({prompt:process.env.DISCORD_BOT_TOKEN}),/IMAGE_INPUT/)
  assert.equal(calls.length,0)
  assert.ok(!f.calls.some(c=>c.method==='PATCH'))
})

test('off by default: no upload of a mock to live Discord and normal text posts still work',async t=>{
  const {f,calls} = await studio(t,{settings:{SEEDREAM_API_KEY:''}})
  assert.equal(f.bot.images.status().mode,'mock')
  await assert.rejects(f.bot.images.updateAvatar(sample),/IMAGE_DISABLED/)
  await f.say('!配图发现')
  assert.equal(f.posts.length,1)
  assert.equal(f.posts[0].id,D.dm)
  assert.match(f.posts[0].body.content,/未启用/)
  await f.say('!发布发现')
  assert.equal(f.posts[1].id,D.discovery)
  assert.equal(typeof f.posts[1].body.content,'string')
  f.advance(6*hour)
  await f.say('!主动开')
  await f.say('!检查')
  assert.equal(f.posts.at(-1).body.content,'我在看雨。')
  assert.equal(calls.length,0)
})

test('only explicit owner DM decisions illustrate read-only public pages, dedup before billing',async t=>{
  const {f,calls,file}=await studio(t)
  await f.say('我喜欢一张不应寄出的明信片。')
  await f.say('/本地 夜风是我的秘密。')
  await f.say('!配图日记',{who:D.friend})
  await f.say('!配图发现',{server:true})
  await f.say('!配图发现 随便加指令')
  assert.equal(calls.length,0)
  f.advance(24*hour)
  await f.say('!配图日记')
  await f.say('!配图发现')
  await f.open()
  await f.say('!配图日记')
  await f.say('!发布发现')
  assert.equal(calls.length,2)
  assert.doesNotMatch(JSON.stringify(calls),/明信片|夜风|我在看雨|收到你的话|随便加指令/)
  assert.match(calls[1].prompt,/读到/)
  const boards=f.posts.filter(p=>p.id!==D.dm)
  assert.deepEqual(boards.map(p=>p.id),[D.diary,D.discovery])
  for (const p of boards) {
    const payload=JSON.parse(p.body.get('payload_json'))
    assert.deepEqual(payload.allowed_mentions,{parse:[],replied_user:false})
    const part=p.body.get('files[0]')
    assert.equal(part.type,'image/png')
    assert.equal(part.name,'seedream.png')
    assert.deepEqual(Buffer.from(await part.arrayBuffer()),png)
    assert.ok(!payload.content.includes(file.settings.SEEDREAM_API_KEY))
  }
})

test('initial ACL denial suppresses paid work, revoked ACL after render suppresses board POST',async t=>{
  let closed=true
  const {f,calls}=await studio(t,{
    room(id) {
      const channel=room(id)
      if (id===D.discovery && closed) channel.permission_overwrites=[]
      return channel
    },
    make() {closed=true;return ok()},
  })
  await f.say('!配图发现')
  assert.equal(calls.length,0)
  closed=false
  await f.say('!配图发现')
  assert.equal(calls.length,1)
  assert.ok(f.posts.every(p=>p.id===D.dm))
  assert.equal(f.bot.images.status().used,1)
})

test('first eligible offer only, no photo prompt from a private draft; no charge on silence or DND',async t=>{
  const {f,calls}=await studio(t,{settings:{SEEDREAM_DAILY_SHARE:'true'},
    model:(_,n)=>completion(['画了一条鱼。','月亮落进茶杯。','明天再折纸船。','我们去散步吧。'][n-1])})
  await f.say('!主动开')
  await f.say('!检查')
  assert.equal(calls.length,0)
  await f.say('我喜欢青柠。')
  f.advance(6*hour)
  await f.say('!检查')
  assert.equal(calls.length,1)
  const photo=f.posts.at(-1)
  assert.equal(photo.id,D.dm)
  const payload=JSON.parse(photo.body.get('payload_json'))
  assert.equal(payload.content,'月亮落进茶杯。')
  assert.doesNotMatch(calls[0].prompt,/月亮|茶杯|青柠|鱼/)
  await f.say('!检查')
  await f.say('我们还没聊完雨天的故事。')
  await f.open()
  f.advance(3*hour)
  await f.say('!检查')
  assert.equal(f.posts.at(-1).body.content,'我们去散步吧。')
  assert.equal(f.prompts.length,4)
  f.advance(3*hour)
  await f.say('!检查')
  assert.match(f.posts.at(-1).body.content,/勿扰/)
  assert.equal(calls.length,1)
})

test('daily sharing opt-in is independent of profile settings; image error degrades to text once',async t=>{
  const {f,calls}=await studio(t,{settings:{SEEDREAM_DAILY_SHARE:'true'},profile:false,
    make:()=>new Response(null,{status:500})})
  await f.say('!主动开')
  f.advance(6*hour) // start the world before its first studio slot
  await f.say('!检查')
  assert.equal(calls.length,1)
  assert.equal(f.posts.at(-1).body.content,'我在看雨。')
  assert.deepEqual([f.bot.images.status().remaining,f.bot.images.status().failed],[3,1])
  assert.ok(f.notices.includes('SEEDREAM_SKIPPED'))
})

test('owner mute while image is pending blocks both text and attachment',async t=>{
  const entered=Promise.withResolvers(), finish=Promise.withResolvers()
  const {f}=await studio(t,{settings:{SEEDREAM_DAILY_SHARE:'true'},
    make(){entered.resolve();return finish.promise}})
  await f.say('!主动开')
  f.advance(6*hour)
  const active=f.say('!检查')
  await entered.promise
  const stop=f.say('!静音')
  finish.resolve(ok())
  await Promise.all([active,stop])
  assert.ok(f.posts.every(p=>p.id===D.dm && p.body.message_reference))
  assert.equal(f.bot.images.status().used,1)
})

test('no late PATCH after shutdown, even if an injected transport ignores abort',async t=>{
  const entered=Promise.withResolvers(), finish=Promise.withResolvers()
  const {f}=await studio(t,{make(){entered.resolve();return finish.promise}})
  const active=f.bot.images.updateBanner(D.guild,sample)
  await entered.promise
  f.bot.close()
  finish.resolve(ok())
  await assert.rejects(active,/IMAGE_ABORTED/)
  assert.ok(!f.calls.some(r=>r.method==='PATCH'))
})
