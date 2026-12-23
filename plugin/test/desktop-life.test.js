import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { apply } from '../src/native/chat.js'
import { clock,host,webOf } from './fixtures/own-lab.mjs'
import { sandbox,shell } from './fixtures/desktop-shell.mjs'

const minute=60000
function desk(t,mind=()=>'好',box=sandbox(t),services={}) {
  const f={mind}
  const {ctx,sessions}=host(input=>f.mind(input))
  const world=shell(t,box,'owner',{create:ctx.agents.create,services:{web:webOf(),
    agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})},...services}})
  return Object.assign(f,{world,sessions,life:world.provided.soulWorldLife})
}
const at=(t,now)=>{t.mock.timers.enable({apis:['Date'],now});return ms=>t.mock.timers.setTime(ms)}
async function notes(world) {
  const chat=world.session()
  chat.command()
  for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await chat.call('remember',{text})
  world.emit('status',{agent:chat.agent,status:'idle'})
  return chat
}

test('desktop life: off by default. No session, no store, no routine in her state',async t=>{
  at(t,clock(17))
  const {world,sessions,life}=desk(t)
  assert.equal(await life.beat(),'OFF')
  assert.equal(await life.visit(),'OFF')
  assert.equal(sessions.length,0)
  assert.equal(existsSync(world.config.dataDir),false)
  const chat=await notes(world)
  chat.command()
  assert.equal(chat.facts(),'')
})

test('desktop life: a private session on the default model, unlisted, with her own tools only',async t=>{
  const set=at(t,clock(16))
  const f=desk(t)
  await notes(f.world)
  f.world.config.autonomy=true
  set(clock(17))
  f.mind=async({text,call})=>{
    if (!text.includes('soul_search')) return
    await call('search',{query:'薄荷'})
    await call('discovery',{text:'薄荷剪了会长得更密。',source:'1'})
    await call('share',{text:'薄荷要常剪，剪了更密。'})
  }
  assert.equal(await f.life.beat(),'DONE')
  const [own]=f.sessions
  assert.deepEqual(own.meta,{origin:'subagent'})
  assert.deepEqual(own.agentOptions,{provider:'deepseek-account',model:'deepseek-flash'})
  assert.ok(own.restricted && own.agent.closed)
  assert.equal(own.sections[0].text(),'请用中文自然地聊天。')
  assert.equal(await f.life.beat(),'IDLE')
  // The host announces her prompt like any other. It never opens an owner turn.
  const private_=f.world.session({origin:'subagent',cwd:undefined})
  private_.command('（现在没有人找你）',{kind:'soul-world',rpcId:undefined})
  assert.deepEqual(private_.names(),[])
})

test('desktop life: what she wants to tell comes up once, only in her own kind of chat',async t=>{
  const set=at(t,clock(16))
  const f=desk(t,async({text,call})=>{if (text.includes('soul_share')) await call('share',{text:'楼下的猫认得我了。'})})
  await notes(f.world)
  f.world.config.autonomy=true
  set(clock(17))
  assert.equal(await f.life.beat(),'DONE')
  const made=new Map()
  apply({systemPrompt:{section(){},suppressRuntimeContext(){},context:c=>made.set(c.name,c)}},{profile:f.world.identity})
  const told=chat=>made.get('soul-world').text({agent:chat.agent})
  set(clock(18))
  const first=f.world.session()
  first.command()
  // The ordinary context, as in a coding session, stays plain.
  assert.equal(first.facts(),'近况：出去走走')
  assert.match(told(first),/想告诉对方：楼下的猫认得我了。$/)
  assert.match(told(first),/想告诉对方/)
  f.world.emit('status',{agent:first.agent,status:'idle'})
  first.command()
  assert.doesNotMatch(told(first),/想告诉对方/)
  const second=f.world.session()
  second.command()
  assert.doesNotMatch(told(second),/想告诉对方/)
})

test('desktop life: the setting is the switch, also in the middle of a turn, and the owner comes first',async t=>{
  const set=at(t,clock(16))
  const f=desk(t)
  const chat=await notes(f.world)
  f.world.config.autonomy=true
  set(clock(17))
  chat.command()
  assert.equal(await f.life.beat(),'BUSY')
  set(clock(17,11))
  const begun=new Promise(yes=>{f.mind=()=>{yes();return new Promise(()=>{})}})
  const running=f.life.beat()
  await begun
  f.world.config.autonomy=false
  assert.equal(await running,'FAILED')
  assert.equal(await f.life.beat(),'OFF')
  f.world.config.autonomy=true
  f.world.stop()
  assert.equal(await f.life.beat(),'STOPPED')
})

test('desktop life: a persona file is enough to begin. A missing model or web service costs nothing',async t=>{
  const set=at(t,clock(17))
  const f=desk(t,()=>'好',sandbox(t),{agentDefaultModel:undefined})
  f.world.config.autonomy=true
  assert.equal(await f.life.beat(),'NOBODY')
  const file=join(f.world.root,'persona.md')
  writeFileSync(file,'合成人物：喜欢雨天。')
  f.world.config.personaFile=file
  assert.equal(await f.life.beat(),'UNAVAILABLE')
  assert.equal(f.sessions.length,0)
  const g=desk(t)
  g.world.config.autonomy=true
  g.world.config.personaFile=file
  g.world.config.dataDir=join(g.world.root,'second')
  set(clock(17,1))
  assert.equal(await g.life.beat(),'QUIET')
  assert.equal(g.sessions[0].sections[0].text(),'合成人物：喜欢雨天。')
})

test('desktop life: every row is written in a way 0.3.1 can still open',async t=>{
  const set=at(t,clock(16))
  const f=desk(t,async({text,call})=>{
    if (text.includes('soul_diary')) {await call('diary',{text:'薄荷又长高了。'});await call('reflect',{facet:'兴趣',value:'剪薄荷',why:'很解压。'})}
    await call('share',{text:'薄荷长高了。'})
  })
  await notes(f.world)
  f.world.config.autonomy=true
  set(clock(17))
  await f.life.beat()
  set(clock(22,55))
  assert.equal(await f.life.beat(),'DONE')
  f.world.stop()
  const db=new DatabaseSync(join(f.world.store,'f.sqlite'),{readOnly:true})
  try {assert.deepEqual(db.prepare('SELECT DISTINCT kind FROM receipts ORDER BY kind').all().map(r=>r.kind),['PERSONA','SOCIAL'])}
  finally {db.close()}
})
