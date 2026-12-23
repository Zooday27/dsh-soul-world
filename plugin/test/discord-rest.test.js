import test from 'node:test'
import assert from 'node:assert/strict'
import { D,lab,room,config } from './fixtures/discord-lab.mjs'
import { discordREST } from '../src/discord/rest.js'
import { randomUUID } from 'node:crypto'

test('429 respects retry_after, reuses nonce and reply reference, no second generation',async t=>{
  const f=await lab(t,{post:(_,__,n)=>n===1 ? Response.json({retry_after:.02},{status:429}):undefined})
  const id=await f.say('你好')
  assert.equal(f.prompts.length,1)
  assert.equal(f.posts.length,2)
  assert.deepEqual(f.posts[0],f.posts[1])
  const {body}=f.posts[0]
  assert.ok(body.enforce_nonce && body.nonce.length<=25)
  assert.deepEqual(body.allowed_mentions,{parse:[],replied_user:false})
  assert.deepEqual(body.message_reference,{message_id:id,channel_id:D.dm,fail_if_not_exists:true})
  assert.ok(f.notices.includes('DISCORD_LIMIT'))
})

for (const code of [401,403,404,429,500,502,200]) test('response '+code+' never sends a different message or repeats after restart',async t=>{
  const f=await lab(t,{post:()=>Response.json({retry_after:0.01},{status:code})})
  const id=await f.say('再见')
  const count=code===429 ? 2 : 1
  assert.equal(f.posts.length,count)
  await f.open()
  await f.say('重投',{id})
  assert.equal(f.posts.length,count)
  assert.equal(f.prompts.length,1)
})

test('recheck DM recipient before release and cancel on change',async t=>{
  let count=0
  const f=await lab(t,{room:id=>++count>1?room(D.guestDM):room(id)})
  await f.say('内容')
  assert.equal(f.prompts.length,1)
  assert.equal(f.posts.length,0)
})

test('drop transport diagnostics and require correct response channel',async t=>{
  const f=await lab(t,{post:(_,id,n)=>{
    if (n===1) throw Error(process.env.DISCORD_BOT_TOKEN)
    return Response.json({id:D.dm,channel_id:D.friendDM})
  }})
  await f.say('画什么呢')
  await f.say('看起来真好')
  assert.ok(!f.notices.includes('SENT'))
  assert.equal(f.posts.length,2)
  assert.ok(!JSON.stringify(f.notices).includes(process.env.DISCORD_BOT_TOKEN))
})

test('token and arbitrary error body never exposed on discovery failure',async ()=>{
  const cfg=config()
  for (const fetcher of [()=>{throw Error(cfg.token)},()=>new Response(cfg.token,{status:401}),
    ()=>Response.json({url:'wss://bad.invalid'}),()=>Response.json({session_start_limit:{remaining:0}})]) {
    const api=discordREST(cfg,{fetcher})
    await assert.rejects(api.discover(),e=>!e.message.includes(cfg.token) && /DISCORD/.test(e.message))
    api.close()
  }
})

const reply=(status,body={},headers={})=>()=>Response.json(body,{status,headers})
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
test('avatar: only the bot itself, and each answer of Discord has a meaning of its own',async ()=>{
  const cfg=config(), seen=[]
  let answer
  const api=discordREST(cfg,{fetcher:(url,init)=>{seen.push([url,init.method,JSON.parse(init.body)]);return answer(init)}})
  for (const [next,want] of [
    [reply(200,{id:D.bot}),{state:'DONE'}],
    [reply(429,{retry_after:12.5,global:false}),{state:'LIMIT',pause:12500}],
    [reply(429,{},{'retry-after':'40'}),{state:'LIMIT',pause:40000}],
    [reply(400,{errors:{avatar:{_errors:[{code:'AVATAR_RATE_LIMIT'}]}}}),{state:'LIMIT'}],
    [reply(400,{errors:{avatar:{_errors:[{code:'IMAGE_INVALID'}]}}}),{state:'REFUSED'}],
    [reply(400,{errors:'odd'}),{state:'REFUSED'}],[()=>new Response(cfg.token,{status:400}),{state:'REFUSED'}],[reply(413),{state:'REFUSED'}],
    [reply(401),{state:'DENIED'}],[reply(403),{state:'DENIED'}],[reply(404),{state:'DENIED'}],
    [reply(500),{state:'UNKNOWN'}],[reply(503),{state:'UNKNOWN'}],[()=>{throw Error(cfg.token)},{state:'UNKNOWN'}]]) {
    answer=next
    assert.deepEqual(await api.avatar(png),want)
  }
  assert.ok(seen.every(([url,method,body])=>url==='https://discord.com/api/v10/users/@me' && method==='PATCH' &&
    JSON.stringify(body)===JSON.stringify({avatar:'data:image/png;base64,'+png.toString('base64')})))
  for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),Buffer.alloc(4*1024*1024+1),'data:image/png;base64,x'])
    await assert.rejects(api.avatar(bad),/DISCORD_IMAGE/)
  api.close()
})

test('a limit on the profile holds back no message, a global one holds back everything',async ()=>{
  const cfg=config(), waits=[]
  let limit
  const api=()=>discordREST(cfg,{wait:async ms=>{waits.push(ms);await new Promise(go=>setTimeout(go,ms+5))},fetcher:(url,init)=>init.method==='PATCH' ? limit() :
    init.method==='POST' ? Response.json({id:'200000000000000009',channel_id:D.dm}) : Response.json({id:D.dm,type:1,recipients:[{id:D.owner}]})})
  for (const next of [reply(429,{retry_after:3600,global:false}),reply(200,{id:D.bot},{'x-ratelimit-remaining':'0','x-ratelimit-reset-after':'900'}),
    reply(400,{},{'x-ratelimit-remaining':'0','x-ratelimit-reset-after':'900'})]) {
    limit=next
    const one=api()
    await one.avatar(png)
    await one.verify({channel:D.dm,guild:null,peer:D.owner},D.bot)
    assert.deepEqual(await one.send(D.dm,'k','在的。'),{delivered:true})
    // The other bridge changes its profile through the same door.
    await one.patch(null,{username:'x'}).catch(()=>{})
    assert.deepEqual(await one.send(D.dm,'l','还在。'),{delivered:true})
    one.close()
  }
  assert.deepEqual(waits,[])
  limit=reply(429,{retry_after:.05,global:true})
  const one=api()
  assert.equal((await one.avatar(png)).state,'LIMIT')
  assert.equal((await one.send(D.dm,'m','现在呢')).notSent,true)
  assert.equal(await one.verify({channel:D.dm,guild:null,peer:D.owner},D.bot),undefined)
  assert.ok(waits.length>0 && waits.every(ms=>ms>0 && ms<=50))
  one.close()
})

test('keys, untrusted targets and message length fail before handing off',async ()=>{
  let requests=0
  const cfg=config()
  const api=discordREST(cfg,{fetcher:()=>{requests++; throw Error('unexpected')}})
  for (const body of [cfg.token,'Bot '+randomUUID(),'x'.repeat(2001),'   '])
    assert.equal((await api.send(D.dm,'reply',body)).delivered,false)
  assert.equal((await api.send('../other','reply','你好')).delivered,false)
  assert.equal(requests,0)
  api.close()
})
