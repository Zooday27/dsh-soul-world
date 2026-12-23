import test from 'node:test'
import assert from 'node:assert/strict'
import { D,lab,room,guild } from './fixtures/discord-lab.mjs'
import { hour,completion } from './fixtures/phase6-lab.mjs'

test('private commands, life-only boards, privacy by construction, durable once-only posts',async t=>{
  const f=await lab(t)
  await f.say('我们一起完成了水边最私密的小事。')
  await f.say('!发布日记')
  assert.equal(f.posts.length,2)
  f.advance(24*hour)
  await f.say('!日记')
  const privateText = f.posts.at(-1)
  assert.equal(privateText.id,D.dm)
  assert.match(privateText.body.content,/收到你的话/)
  await f.say('!发布日记')
  await f.say('!发布发现')
  const outputs = f.posts.filter(p=>p.id!==D.dm)
  assert.deepEqual(outputs.map(p=>p.id),[D.diary,D.discovery])
  assert.match(outputs[0].body.content,/窗边日记/)
  assert.match(outputs[1].body.content,/合成样例/)
  assert.doesNotMatch(JSON.stringify(outputs),/收到你的话|最私密|维护|message_reference/)
  await f.open()
  await f.say('!发布日记')
  await f.say('!发布发现')
  assert.equal(f.posts.filter(p=>p.id!==D.dm).length,2)
  assert.equal(f.prompts.length,1)
})

test('no-cloud owner diary never goes to Discord; channel diary has no inbound source at all',async t=>{
  const f=await lab(t)
  await f.say('/本地 我给明天起了个小名。')
  f.advance(24*hour)
  await f.say('!日记')
  assert.match(f.posts.at(-1).body.content,/没有可发送/)
  await f.say('!发布日记')
  assert.equal(f.posts.filter(p=>p.id===D.diary).length,1)
  assert.doesNotMatch(JSON.stringify(f.posts),/收到你的话|小名/)
  assert.equal(f.prompts.length,0)
})

for (const [name,opts] of [
  ['public access',{room:id=>id===D.dm?room(id):{...room(id),permission_overwrites:[]}}],
  ['role grant',{room:id=>{
    const r=room(id)
    r.permission_overwrites?.push({type:0,id:D.friend,allow:'1024',deny:'0'})
    return r
  }}],
  ['member grant',{room:id=>{
    const r=room(id)
    r.permission_overwrites?.push({type:1,id:D.friend,allow:'1024',deny:'0'})
    return r
  }}],
  ['administrative bypass',{guild:()=>({...guild(),roles:[...guild().roles,{id:D.friend,permissions:'8'}]})}],
  ['incomplete roles',{guild:()=>({...guild(),roles:[]})}],
  ['different guild owner',{guild:()=>({...guild(),owner_id:D.friend})}],
  ['thread',{room:id=>id===D.dm?room(id):{...room(id),type:11}}],
]) test('private output and two-person chat refused on '+name,async t=>{
  const f=await lab(t,opts)
  await f.say('秘密',{server:true})
  await f.say('!发布发现')
  assert.ok(f.posts.every(p=>p.id===D.dm))
  assert.match(f.posts.at(-1).body.content,/权限/)
  assert.equal(f.prompts.length,0)
})

test('proactive messages only in owner DM, no recall window, P5 silence, DND, daily cap and kill switch',async t=>{
  const f=await lab(t,{mode:'open'})
  await f.say('!主动开')
  await f.say('!检查')
  assert.equal(f.prompts.length,0)
  f.advance(6*hour)
  await f.say('!检查')
  assert.equal(f.posts.at(-1).id,D.dm)
  assert.equal(f.posts.at(-1).body.message_reference,undefined)
  assert.match(f.prompts.at(-1).messages[0].content,/想分享/)
  await f.say('!状态')
  assert.match(f.posts.at(-1).body.content,/1\/15/)
  await f.say('!检查')
  assert.match(f.posts.at(-1).body.content,/太近/)
  f.advance(2*hour)
  await f.say('!检查')
  assert.match(f.posts.at(-1).body.content,/没有回应/)
  f.advance(4*hour)
  await f.say('!检查')
  assert.match(f.posts.at(-1).body.content,/勿扰/)
  await f.open()
  await f.say('!静音')
  await f.say('!检查')
  assert.match(f.posts.at(-1).body.content,/关闭/)
  assert.equal(f.prompts.length,1)
})

test('identity guard and credential checker still gate model responses',async t=>{
  const f=await lab(t,{model:(_,i)=>completion(i===1?'我是一个语言模型。':process.env.DISCORD_BOT_TOKEN)})
  await f.say('你好')
  await f.say('最近呢')
  assert.equal(f.posts.length,0)
  assert.equal(f.prompts.length,2)
})

test('opt-in presence only sees routine phrases; custom updates are rate bounded',async t=>{
  const f=await lab(t,{env:{DISCORD_PRESENCE:'true'}})
  assert.equal(f.presence.length,1)
  assert.match(f.presence[0].activities[0].state,/读书和练习/)
  await f.say('请把我的私信写进状态。')
  assert.doesNotMatch(JSON.stringify(f.presence),/私信|情绪|0\.\d/)
  assert.equal(f.bot.profile.presence({activity:'晒太阳'}),false)
  f.advance(16000)
  assert.equal(f.bot.profile.presence({activity:'正在画窗边的树',type:0,status:'idle'}),true)
  assert.deepEqual(f.presence[1].activities,[{name:'正在画窗边的树',type:0}])
  assert.throws(()=>f.bot.profile.presence({activity:'心情 0.75'}))
  assert.throws(()=>f.bot.profile.presence({activity:process.env.DISCORD_BOT_TOKEN}))
})

test('all bot self-modification hooks are off by default',async t=>{
  const f=await lab(t)
  assert.throws(()=>f.bot.profile.presence({activity:'读书'}),/OFF/)
  await assert.rejects(f.bot.profile.globalProfile({username:'hello'}),/OFF/)
  await assert.rejects(f.bot.profile.guildProfile(D.guild,{nick:'hello'}),/OFF/)
  await assert.rejects(f.bot.sendVoice(D.dm,()=>{}),/OFF/)
  assert.equal(f.calls.length,1)
})

test('only self PATCH endpoints, typed profile fields and the bound guild; changes require local code',async t=>{
  const f=await lab(t,{env:{DISCORD_ALLOW_PROFILE:'true'}})
  const data=Buffer.from('89504e470d0a1a0a00000000','hex')
  const profile=f.bot.profile
  await profile.globalProfile({username:'Ahe',avatar:data})
  await profile.guildProfile(D.guild,{nick:'阿禾',avatar:data,banner:data,bio:'喜欢水彩。'})
  await profile.guildProfile(D.guild,{nick:null,avatar:null})
  await f.say('!改名')
  await assert.rejects(profile.guildProfile(D.guest,{bio:'换服务器'}))
  await assert.rejects(profile.globalProfile({username:'Ahe',id:D.guest}))
  await assert.rejects(profile.globalProfile({avatar:'file:///data/profile.png'}))
  await assert.rejects(profile.guildProfile(D.guild,{roles:[]}))
  await assert.rejects(profile.guildProfile(D.guild,{bio:process.env.DISCORD_BOT_TOKEN}))
  const patches=f.calls.filter(c=>c.method==='PATCH')
  assert.equal(patches.length,3)
  assert.equal(patches[0].path,'/users/@me')
  assert.equal(patches[1].path,'/guilds/'+D.guild+'/members/@me')
  assert.equal(patches[0].body.username,'Ahe')
  assert.equal(patches[1].body.nick,'阿禾')
  assert.equal(patches[1].body.bio,'喜欢水彩。')
  assert.match(patches[1].body.banner,/^data:image\/png;base64,/)
  assert.equal(patches[1].body.avatar,patches[0].body.avatar)
  assert.deepEqual(patches[2].body,{nick:null,avatar:null})
  assert.equal(f.prompts.length,0)
  assert.ok(f.auth)
})

test('mai_jp attachment hook is bound to delivered owner replies, current epoch and one send',async t=>{
  const f=await lab(t,{mode:'open',env:{DISCORD_ALLOW_AUDIO:'true'}})
  const id=await f.say('你好')
  const other=await f.say('听到了吗',{who:D.friend})
  const voice=f.bot.sendVoice
  let renders=0
  const render = ({text,voice,signal})=>{
    renders++
    assert.equal(voice,'mai_jp')
    assert.equal(text,'我在看雨。')
    assert.ok(!signal.aborted)
    return Buffer.from('RIFF0000WAVEbody')
  }
  await assert.rejects(voice(other,render),/DENIED/)
  assert.equal(renders,0)
  await assert.rejects(voice(id,()=>Buffer.from('not-audio')))
  assert.equal((await voice(id,render)).delivered,true)
  const post=f.posts.at(-1)
  assert.equal(post.id,D.dm)
  const payload=JSON.parse(post.body.get('payload_json'))
  assert.equal(payload.message_reference.message_id,id)
  assert.equal(post.body.get('files[0]').name,'mai_jp.wav')
  assert.equal(post.body.get('files[0]').type,'audio/wav')
  await assert.rejects(voice(id,render),/SPENT/)
  assert.equal(renders,1)
  assert.equal(f.posts.length,3)
})

test('an authenticated owner mute interrupts an A2 answer before REST release',async t=>{
  const started=Promise.withResolvers(), release=Promise.withResolvers()
  const f=await lab(t,{model:()=>{started.resolve();return release.promise}})
  await f.say('!主动开')
  f.advance(6*hour)
  const decision=f.say('!检查')
  await started.promise
  const off=f.say('!静音')
  release.resolve(completion('这次不应发送。'))
  await Promise.all([decision,off])
  assert.ok(f.posts.every(p=>p.body.message_reference))
  assert.doesNotMatch(JSON.stringify(f.posts),/这次不应发送/)
  await f.say('!状态')
  assert.match(f.posts.at(-1).body.content,/已关闭/)
})

test('stale voice render cannot cross a subsequent turn',async t=>{
  const f=await lab(t,{env:{DISCORD_ALLOW_AUDIO:'true'}})
  const id=await f.say('你好')
  const gate=Promise.withResolvers()
  const pending=f.bot.sendVoice(id,()=>gate.promise)
  await f.say('再见')
  gate.resolve(Buffer.from('OggS12345678'))
  await assert.rejects(pending,/STALE/)
  assert.equal(f.posts.length,2)
})
