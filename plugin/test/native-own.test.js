import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { due,heartbeat,moments } from '../src/native/heart.js'
import { awake,clock,lab,page,webOf } from './fixtures/own-lab.mjs'

const hour=3600000, minute=60000
const reads=async({call,text})=>{
  if (!text.includes('soul_search')) return '好'
  await call('search',{query:'雨声'})
  await call('read',{item:'1'})
  await call('discovery',{text:'原来荷叶上的雨声最低，屋檐的滴水让人犯困。',source:'1'})
  await call('share',{text:'想说说荷叶上的雨声。'})
}

test('own time: each moment has one start a day inside its window, another one the next day',()=>{
  const free=()=>false, starts=[]
  for (let d=1;d<=20;d++) for (const m of moments) {
    const day=clock(0,0,d), open=[]
    for (let at=day;at<day+24*hour;at+=minute) {
      const next=due(at,'seed',(date,slot)=>slot!==m.slot || date!=='2026-12-'+String(d).padStart(2,'0'))
      if (next) open.push(at-day)
    }
    assert.ok(open[0]>=m.from && open.at(-1)<m.to && open[0]<=m.from+0.8*(m.to-m.from)+minute,m.slot)
    if (m.slot==='reading') starts.push(open[0])
  }
  assert.ok(new Set(starts).size>15)
  // Nobody is woken at night, and what was missed is not made up for. Only
  // the page may still be written the next morning.
  for (const h of [23,23.9,0,3,6.9]) assert.equal(due(clock(0)+h*hour,'seed',free),null)
  assert.deepEqual([due(clock(8),'seed',free)].map(m=>[m.slot,m.date,m.late]),[['diary','2026-12-21',true]])
  assert.equal(due(clock(12,30),'seed',free),null)
})

test('own time: off by default, once each, postponed while the owner is around',async()=>{
  let at=clock(17), on=false, busy=false
  const spent=new Set(), ran=[]
  const heart=heartbeat({now:()=>at,seed:'x',on:()=>on,busy:()=>busy,timer:false,
    spent:date=>[...spent].filter(s=>s.startsWith(date)).map(s=>s.slice(10)),
    run:async({date,slot})=>{spent.add(date+slot);ran.push(slot);return 'DONE'}})
  assert.equal(await heart.beat(),'OFF')
  assert.equal(await heart.visit(),'OFF')
  on=true;busy=true
  assert.equal(await heart.beat(),'BUSY')
  busy=false
  assert.equal(await heart.beat(),'DONE')
  assert.equal(await heart.beat(),'IDLE')
  assert.equal(await heart.visit(),'DONE')
  assert.equal(await heart.visit(),'DONE')
  assert.equal(await heart.visit(),'SPENT')
  assert.deepEqual(ran,['reading','evening','morning'])
  at=clock(23,30)
  assert.equal(await heart.visit(),'REST')
  heart.close()
  assert.equal(await heart.beat(),'STOPPED')
})

test('own time: nothing happens on its own until the owner says so, and a mute lasts across restarts',async t=>{
  const f=await lab(t,reads)
  await f.tell('下午好')
  f.at=clock(17)
  const before=f.rows().length
  assert.deepEqual(await f.beat(),{moment:'OFF',outreach:'OFF'})
  assert.equal(f.own().length,0)
  assert.equal(f.rows().length,before)
  assert.match(await awake(f),/^已打开/)
  assert.match((await f.tell('!静音'))[0],/^已静音/)
  await f.open()
  f.at+=11*minute
  assert.deepEqual(await f.beat(),{moment:'OFF',outreach:'OFF'})
  assert.match((await f.tell('!状态'))[0],/已关闭/)
  assert.equal(f.own().length,0)
})

test('own time: reading leaves a sourced find and one message in the owner\'s own chat',async t=>{
  const f=await lab(t,reads)
  await awake(f)
  f.at=clock(17)
  f.mind=async input=>input.kind==='user' ? '真的。' : input.text.includes('荷叶上的雨声') && !input.text.includes('soul_search')
    ? '刚读到，荷叶上的雨声最低。' : reads(input)
  assert.deepEqual(await f.beat(),{moment:'DONE',outreach:'SENT'})
  assert.deepEqual(f.sent(),['刚读到，荷叶上的雨声最低。'])
  assert.deepEqual(f.web.fetched,['https://www.example.com/rain'])
  // A session of her own: only the reading tools, no host tool, no chat text.
  const [own]=f.own()
  assert.deepEqual([...own.tools.keys()].sort(),['soul_discovery','soul_read','soul_search','soul_share'])
  assert.doesNotMatch(own.asked[0],/下午好|对方说/)
  assert.ok(own.agent.closed)
  assert.equal(f.chats().length,1)
  assert.match((await f.tell('!发现'))[0],/荷叶上的雨声最低[^]*来源 https:\/\/www\.example\.com\/rain$/)
  // The answer meets the same agent, which knows what it wrote.
  assert.deepEqual(await f.tell('真的吗'),['真的。'])
  assert.equal(f.chats().length,1)
  // The slot is spent, also for a new process.
  await f.open()
  f.at=clock(17,25)
  assert.equal((await f.beat()).moment,'IDLE')
})

test('own time: without a persona or a few notes there is nobody to have a day',async t=>{
  const f=await lab(t,reads)
  await f.tell('下午好')
  await f.tell('!主动开')
  f.at=clock(17)
  assert.equal((await f.beat()).moment,'NOBODY')
  assert.equal(f.rows('p5-moment').length,0)
  const personaFile=join(f.home,'persona.md')
  writeFileSync(personaFile,'合成人物：喜欢雨天。')
  await f.open({personaFile})
  assert.equal((await f.beat()).moment,'DONE')
  assert.equal(f.own()[0].sections[0].text(),'合成人物：喜欢雨天。')
})

test('own time: what the host hangs on every agent, like its computer control, stays out of it',async t=>{
  const f=await lab(t,reads,{at:clock(16,40),hung:'computer_control'})
  await awake(f)
  f.at+=11*minute
  assert.equal((await f.beat()).moment,'DONE')
  const [own]=f.own()
  assert.ok(own.tools.has('computer_control'))
  assert.deepEqual(own.offered().map(x=>x.name).sort(),['soul_discovery','soul_read','soul_search','soul_share'])
  // Where she cannot have a list of her own, the moment does not take place.
  const old=await lab(t,reads,{at:clock(16,40),hung:'computer_control',roots:false})
  await awake(old)
  old.at+=11*minute
  assert.equal((await old.beat()).moment,'FAILED')
  assert.equal(old.own()[0].asked.length,0)
  assert.deepEqual(old.ctx.log,['Soul World: private moment stopped: TOOLS'])
})

test('own time: a mute stops a private turn that is under way, and it can no longer write',async t=>{
  const f=await lab(t)
  await awake(f)
  f.at=clock(17)
  let late
  const reached=new Promise(yes=>{f.mind=async({call,kind})=>{
    if (kind==='user') return '好。'
    late=()=>call('share',{text:'来不及说的话。'})
    yes()
    return new Promise(()=>{})
  }})
  const running=f.beat()
  await reached
  assert.match((await f.tell('!静音'))[0],/^已静音/)
  assert.deepEqual(await running,{moment:'FAILED',outreach:'OFF'})
  assert.deepEqual(await late(),{error:'unavailable'})
  assert.equal(f.rows('p5-dsh-share').length,0)
  assert.ok(f.ctx.log.includes('Soul World: private moment stopped: STOPPED'))
  // The moment is spent. Switching on again does not repeat it.
  await f.tell('!主动开')
  f.at+=11*minute
  assert.equal((await f.beat()).moment,'IDLE')
})

test('own time: a quiet day is a full day',async t=>{
  const f=await lab(t)
  await awake(f)
  f.mind=()=>'好'
  const states=[]
  for (const at of [clock(17),clock(20,20),clock(22,55)]) {
    f.at=at
    states.push(await f.beat())
  }
  assert.deepEqual(states.map(s=>s.moment),['QUIET','QUIET','QUIET'])
  assert.deepEqual(states.map(s=>s.outreach),['SILENT','SILENT','DND'])
  assert.deepEqual(f.sent(),[])
  // Looking for something to say every quarter of an hour leaves no trace.
  const before=f.rows().length
  f.at=clock(9,0,23)
  for (let i=0;i<40;i++) {f.at+=15*minute;await f.beat()}
  assert.ok(f.rows().length-before<=3)
})

test('diary: written from what was noted, not twice, and the next morning at the latest',async t=>{
  const f=await lab(t)
  await awake(f)
  const asked=[]
  f.mind=async({text,call,kind})=>{
    if (kind==='user') return '嗯。'
    asked.push(text)
    if (text.includes('soul_diary')) await call('diary',{text:'第'+asked.length+'页，薄荷又长高了。'})
  }
  f.at=clock(22,50)
  assert.equal((await f.beat()).moment,'DONE')
  assert.match(asked[0],/一天快过完了[^]*对方说：下午好[^]*阳台上有两盆薄荷/)
  assert.match((await f.tell('!日记'))[0],/第1页/)
  // Nothing new since that page.
  f.at=clock(8,0,24)
  assert.equal((await f.beat()).moment,'NOTHING')
  // A day without a page can still get one the next morning. It says so.
  f.at=clock(15,0,24)
  await f.tell('今天去了旧书店')
  f.at=clock(8,30,25)
  assert.equal((await f.beat()).moment,'DONE')
  assert.match(asked.at(-1),/补昨天那一页[^]*今天去了旧书店/)
  assert.equal(f.rows('p5-dsh-diary').at(-1).day,'2026-12-24')
  assert.equal(f.rows('p5-moment').filter(m=>m.slot==='diary').length,2)
})

test('diary: a day without a trace does not cost the next morning',async t=>{
  const f=await lab(t)
  await awake(f)
  f.mind=()=>'好'
  // Two days later. The day between held nothing, so there is no page for it.
  f.at=clock(11,55,24)
  assert.equal((await f.beat()).moment,'NOTHING')
  assert.equal((await f.beat()).moment,'QUIET')
  assert.match(f.own().at(-1).asked[0],/这会儿你真的会做什么/)
  assert.deepEqual(f.rows('p5-moment').map(m=>[m.date,m.slot]),[['2026-12-24','morning']])
})

test('growth: three days of the same small liking make a habit, and nothing personal ever does',async t=>{
  const f=await lab(t)
  await awake(f)
  const results=[]
  let vote=['兴趣','听雨声','雨天坐在窗边很舒服。']
  f.mind=async({text,call,facts,kind})=>{
    if (kind==='user') return facts
    if (!text.includes('soul_reflect')) return
    results.push(await call('reflect',{facet:vote[0],value:vote[1],why:vote[2]}))
    results.push(await call('reflect',{facet:vote[0],value:vote[1],why:'再说一次。'}))
  }
  const evening=async day=>{
    f.at=clock(18,30,day)
    await f.tell('第'+day+'天的雨')
    f.at=clock(22,55,day)
    await f.beat()
  }
  await evening(22)
  vote=['兴趣','听雨声呀','还是喜欢。']
  await evening(23)
  assert.deepEqual(results.map(r=>[r.value,r.days,r.settled]),[['听雨声',1,false],['听雨声',1,false],['听雨声',2,false],['听雨声',2,false]])
  assert.doesNotMatch((await f.tell('在吗'))[0],/慢慢养成的/)
  await evening(24)
  assert.deepEqual(results[4],{value:'听雨声',days:3,settled:true})
  assert.match((await f.tell('在吗'))[0],/慢慢养成的：听雨声/)
  // Who she is, and what she thinks of someone, is not decided this way.
  const before=f.rows('p5-dsh-lean').length
  for (const [i,value] of ['我的新名字','永远听话','讨厌对方','换个性别','我是人工智能'].entries()) {
    vote=['习惯',value,'想试试。']
    results.length=0
    await evening(25+i)
    assert.ok(results.length && results.every(r=>r.error==='not_saved'),value)
  }
  assert.equal(f.rows('p5-dsh-lean').length,before)
})

test('reading: a find must come from a page of this sitting, in her own words',async t=>{
  const f=await lab(t)
  await awake(f)
  const got=[]
  f.mind=async({call,kind})=>{
    if (kind==='user') return '好。'
    got.push(await call('discovery',{text:'凭空写的。',source:'https://www.example.com/rain'}))
    got.push(await call('discovery',{text:'凭空写的。',source:'1'}))
    await call('search',{query:'雨声'})
    got.push(await call('discovery',{text:page.slice(0,70),source:'1'}))
    await call('read',{item:'1'})
    got.push(await call('discovery',{text:page.slice(0,70),source:'1'}))
    got.push(await call('discovery',{text:'荷叶上的雨声最低，听着踏实。',source:'1'}))
  }
  f.at=clock(17)
  assert.equal((await f.beat()).moment,'DONE')
  assert.deepEqual(got.map(r=>r.saved ?? r.reason),['input','input',true,'input',true])
  assert.deepEqual(f.rows('p5-dsh-discovery').map(r=>[r.source,r.skimmed]),
    [['https://www.example.com/rain',true],['https://www.example.com/rain',undefined]])
})

test('reading: a page she has noted is not offered again, and a dead network costs one moment',async t=>{
  const f=await lab(t,reads)
  await awake(f)
  f.at=clock(17)
  await f.beat()
  let second
  f.mind=async({call,text})=>{if (text.includes('soul_search')) second=await call('search',{query:'雨声'})}
  f.at=clock(17,0,23)
  await f.beat()
  assert.deepEqual(second,[])
  f.web.search=async()=>{throw Error('getaddrinfo ENOTFOUND secret-host')}
  f.at=clock(17,0,24)
  assert.equal((await f.beat()).moment,'QUIET')
  assert.deepEqual(second,{error:'unavailable'})
  assert.doesNotMatch(f.ctx.log.join('\n'),/ENOTFOUND|雨声/)
  f.ctx.services.web=undefined
  f.at=clock(17,0,25)
  assert.equal((await f.beat()).moment,'UNAVAILABLE')
  assert.equal(f.rows('p5-moment').filter(m=>m.slot==='reading').length,3)
})
