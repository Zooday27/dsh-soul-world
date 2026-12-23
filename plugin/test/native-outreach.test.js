import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openNativeWorld } from '../src/phase2/runtime.js'
import { discordGateway } from '../src/discord/gateway.js'
import { demo } from '../src/discord/mock.js'
import { pieces } from '../src/discord/bubbles.js'
import { awake,clock,lab } from './fixtures/own-lab.mjs'

const minute=60000, hour=60*minute, day=24*hour
// She leaves one wish in a private moment. In the chat she says what she is asked to.
const wishing=(wish,said,extra={})=>async({text,call,kind,facts})=>{
  if (kind==='user') return typeof extra.chat==='function' ? extra.chat({text,facts}) : '嗯。'
  if (text.includes('你之前想告诉对方')) return typeof said==='function' ? said(text) : said
  if (text.includes('没有发出去')) return extra.again ?? '换个说法。'
  if (text.includes('soul_share') && wish) await call('share',{text:wish,...extra.share})
  return '好'
}

test('outreach: the owner\'s switch, the night, the last talk and an unanswered message each hold her back',async t=>{
  const f=await lab(t)
  await awake(f)
  f.mind=wishing('今天的云像棉花糖。','今天的云像棉花糖，你看到了吗')
  f.at=clock(17)
  await f.tell('我先忙')
  assert.deepEqual(await f.beat(),{moment:'BUSY',outreach:'IN_CONVERSATION'})
  f.at=clock(17,11)
  assert.deepEqual(await f.beat(),{moment:'DONE',outreach:'SENT'})
  assert.equal(f.sent().length,1)
  f.mind=wishing('薄荷开花了。','薄荷开花了。')
  f.at=clock(20,25)
  assert.deepEqual(await f.beat(),{moment:'DONE',outreach:'UNANSWERED'})
  assert.deepEqual(f.sent(),[])
  // The owner answers late. The wish waits for the next morning.
  f.at=clock(21,58)
  f.mind=wishing(null,'薄荷开花了。',{chat:({facts})=>facts.includes('想告诉对方') ? '对了，薄荷开花了。' : '嗯。'})
  assert.deepEqual(await f.tell('刚看到'),['对了，薄荷开花了。'])
  f.at=clock(9,0,23)
  assert.equal((await f.beat()).outreach,'SILENT')
  assert.deepEqual(f.sent(),[])
})

test('outreach: at most 15 a day, at least 90 minutes apart, also across a restart',async t=>{
  const home=mkdtempSync(join(tmpdir(),'reach-'))
  let at=clock(0,1), world
  t.after(()=>{world.close();rmSync(home,{recursive:true,force:true,maxRetries:4})})
  const sent=[], nouns=['云','薄荷','旧书','河灯','风筝','鸽子','面包','雨伞','铜铃','樱桃','毛线','邮票','木船','陶碗','信纸','松果','石桥']
  const open=create=>{world=openNativeWorld({directory:join(home,'w'),create,peerId:'one',clock:()=>at,scheduler:false,
    contact:{online:()=>true,waiting:()=>false,compose:async text=>text,send:async p=>{sent.push(p.text);return {delivered:true}}}})}
  open(true)
  assert.equal(await world.interaction.poll(),'OFF')
  world.interaction.configure({enabled:true})
  assert.deepEqual(world.interaction.status().settings,{enabled:true,limit:15,intervalMinutes:90,quiet:['22:00','08:00'],initiative:'normal'})
  world.interaction.configure({intervalMinutes:0,quiet:null})
  const states=[]
  at=clock(7)
  for (const [i,noun] of nouns.entries()) {
    if (i===7) {world.close();open(false)}
    world.native.begin('native:'+String(i).padStart(64,'0'),'第'+i+'句',false,new Set())
    world.native.save(world.native.open(),'share','说说'+noun+noun+'和第'+i+'件小事。')
    at+=6*minute
    states.push(await world.interaction.poll())
  }
  assert.deepEqual(states,[...Array(15).fill('SENT'),'CAP','CAP'])
  assert.equal(new Set(sent).size,15)
  at=clock(8,0,23)
  world.interaction.configure({intervalMinutes:90,quiet:['22:00','08:00']})
  world.native.begin('native:'+'a'.repeat(64),'早',false,new Set())
  at+=6*minute
  assert.equal(await world.interaction.poll(),'SENT')
  world.native.begin('native:'+'b'.repeat(64),'嗯',false,new Set())
  world.native.save(world.native.open(),'share','说说新买的茶壶。')
  at+=80*minute
  assert.equal(await world.interaction.poll(),'SPACING')
  at+=10*minute
  assert.equal(await world.interaction.poll(),'SENT')
})

test('outreach: she may keep a wish to herself and is not asked about it again',async t=>{
  const f=await lab(t)
  await awake(f)
  let asked=0
  f.mind=wishing('今天有点想你。',()=>{asked++;return '「不说」。'})
  f.at=clock(17)
  assert.deepEqual(await f.beat(),{moment:'DONE',outreach:'DECLINED'})
  f.at=clock(17,30)
  assert.equal((await f.beat()).outreach,'SILENT')
  assert.equal(asked,1)
  assert.deepEqual(f.sent(),[])
  // Nor does it come up in the chat as something still to tell.
  f.mind=wishing(null,'',{chat:({facts})=>facts.includes('想告诉对方') ? '错' : '在的。'})
  assert.deepEqual(await f.tell('在吗'),['在的。'])
})

test('outreach: a wish for later waits for its day',async t=>{
  const f=await lab(t)
  await awake(f)
  f.mind=wishing('问问面试怎么样。','面试怎么样呀',{share:{after:'2026-12-24'}})
  f.at=clock(17)
  assert.deepEqual(await f.beat(),{moment:'DONE',outreach:'SILENT'})
  f.mind=wishing(null,'面试怎么样呀')
  f.at=clock(13,0,23)
  assert.equal((await f.beat()).outreach,'SILENT')
  f.at=clock(13,0,24)
  assert.equal((await f.beat()).outreach,'SENT')
  assert.deepEqual(f.sent(),['面试怎么样呀'])
})

test('outreach: when the owner writes first, her words are not sent and she knows it',async t=>{
  const f=await lab(t)
  await awake(f)
  let write
  const composing=new Promise(yes=>{f.mind=async input=>{
    const reply=await wishing('路上看到彩虹。','路上看到彩虹了！',{chat:({facts})=>facts.includes('没有发出去') ? '我刚想跟你说彩虹。' : '嗯。'})(input)
    if (reply==='路上看到彩虹了！') {
      yes()
      await new Promise(go=>{write=go})
    }
    return reply
  }})
  f.at=clock(17)
  const beat=f.beat()
  await composing
  f.demo.type('在干嘛')
  await new Promise(yes=>setTimeout(yes,80))
  write()
  assert.equal((await beat).outreach,'SILENT')
  await f.bridge.drain()
  assert.deepEqual(f.sent(),['我刚想跟你说彩虹。'])
  assert.equal(f.rows('p5-attempt').length,0)
})

test('outreach: no link, no mention, no claim to be a program, and then a long pause',async t=>{
  for (const said of ['看这个 https://www.example.com/rain','@everyone 看云','我是人工智能，想和你说说云。']) {
    const f=await lab(t)
    await awake(f)
    let asked=0
    f.mind=wishing('今天的云。',()=>{asked++;return said},{again:said})
    f.at=clock(17)
    assert.equal((await f.beat()).outreach,'SILENT',said)
    f.at=clock(17,20)
    await f.beat()
    assert.equal(asked,1,said)
    assert.deepEqual(f.sent(),[])
  }
})

test('outreach: after a restart she can write first, but only to the verified owner',async t=>{
  let stranger=false
  const f=await lab(t,undefined,{wrap:mock=>({...mock,fetcher:(url,init)=>stranger && url.endsWith('/channels/'+demo.dm)
    ? Response.json({id:demo.dm,type:1,recipients:[{id:demo.friend}]}) : mock.fetcher(url,init)})})
  await awake(f)
  await f.open()
  f.mind=wishing('楼下的猫认得我了。','楼下的猫认得我了。')
  f.at=clock(17)
  assert.deepEqual(await f.beat(),{moment:'DONE',outreach:'SENT'})
  assert.deepEqual(f.sent(),['楼下的猫认得我了。'])
  await f.tell('真好')
  f.mind=wishing('它还让我摸了。','它还让我摸了。')
  stranger=true
  f.at=clock(20,25)
  assert.equal((await f.beat()).outreach,'UNCERTAIN')
  assert.deepEqual(f.sent(),[])
  assert.equal(f.rows('p5-attempt').length,2)
})

test('commands: owner only, once each, and never a chat message for the model',async t=>{
  const f=await lab(t)
  await awake(f)
  let asked=0
  f.mind=({kind})=>{if (kind==='user') asked++;return '好的。'}
  assert.match((await f.tell('！状态'))[0],/已打开。\n今天主动发了 0\/15 条，自己的时间用了 0\/4 次。/)
  assert.match((await f.tell('!帮助'))[0],/!主动开 {2}!静音 {2}!检查/)
  assert.match((await f.tell('!静因'))[0],/主人私信命令/)
  assert.equal((await f.tell('!日记'))[0],'还没有日记。')
  assert.equal((await f.tell('!发现'))[0],'还没有读到合适的内容。')
  assert.deepEqual(await f.tell('!静音','friend'),[])
  assert.deepEqual(await f.tell('!静音','owner',true),[])
  assert.match((await f.tell('!状态'))[0],/已打开/)
  assert.equal(asked,0)
  // An excited message is still a message.
  assert.deepEqual(await f.tell('！！！快看外面的雪'),['好的。'])
  assert.equal(asked,1)
})

test('commands: a look ahead uses today\'s moments, tells at most one thing and says why not',async t=>{
  const f=await lab(t)
  assert.match((await f.tell('!检查'))[0],/现在是静音/)
  await awake(f)
  assert.match((await f.tell('!检查'))[0],/刚刚还在聊/)
  f.at+=6*minute
  assert.match((await f.tell('!检查'))[0],/没有特别想说的/)
  assert.equal(f.own().length,1)
  f.mind=wishing('窗台来了只麻雀。','窗台来了只麻雀。')
  assert.deepEqual(await f.tell('!检查'),['窗台来了只麻雀。'])
  assert.match((await f.tell('!检查'))[0],/离上次联系太近/)
  assert.match((await f.tell('!状态'))[0],/主动发了 1\/15 条，自己的时间用了 2\/4 次/)
  f.at=clock(22,30)
  assert.match((await f.tell('!检查'))[0],/勿扰/)
})

test('replies: one more try, then a plain notice instead of silence, and the thread survives',async t=>{
  const f=await lab(t)
  const tries=[]
  let stubborn=false
  f.mind=({text,facts,kind})=>{
    tries.push([kind,facts.includes('之前聊过的'),facts.includes('你上一句没有发出去')])
    if (text==='你是谁') return '我是人工智能。'
    if (/^你到底是谁/.test(text)) stubborn=true
    if (text==='没事') stubborn=false
    if (stubborn) return '我是一个语言模型。'
    return kind==='soul-world' ? '我就是我呀。' : '好。'
  }
  assert.deepEqual(await f.tell('早'),['好。'])
  assert.deepEqual(await f.tell('你是谁'),['我就是我呀。'])
  // Still the same chat, with everything said in it.
  assert.deepEqual(await f.tell('那好吧'),['好。'])
  assert.deepEqual(tries.at(-1),['user',false,false])
  assert.deepEqual(await f.tell('你到底是谁'),['（这条没能回出来，请再发一次。）'])
  assert.deepEqual(await f.tell('没事'),['好。'])
  assert.deepEqual(tries.at(-1),['user',false,true])
  assert.equal(f.sessions.length,1)
  const said=f.rows('p5-dsh-reply').map(r=>r.text)
  assert.deepEqual(said,['好。','我就是我呀。','好。','好。'])
  // Three in a row that cannot be sent. Then a fresh start that knows the thread.
  for (const n of ['一','二','三']) assert.deepEqual(await f.tell('你到底是谁'+n),['（这条没能回出来，请再发一次。）'])
  assert.deepEqual(await f.tell('没事'),['好。'])
  assert.equal(f.sessions.length,2)
  assert.equal(tries.at(-1)[1],true)
})

test('replies: a long answer arrives in a few messages, a recited file does not',async t=>{
  const f=await lab(t)
  const line='今天的云很低，风把巷口的树叶吹得沙沙响，我想起上次一起走过的那条小路。'
  const long=Array.from({length:70},(_,i)=>'第'+(i+1)+'段。'+line).join('\n')
  f.mind=({text})=>text==='讲长一点' ? long : text==='太长了' ? 'x'.repeat(7000) : '好。'
  const parts=await f.tell('讲长一点')
  assert.ok(long.length>2000 && parts.length>=2 && parts.length<=3)
  assert.ok(parts.every(p=>p.length<=2000 && p.endsWith('小路。')))
  assert.equal(parts.join('\n'),long)
  assert.deepEqual(await f.tell('太长了'),['好。'])
  assert.equal(f.sessions.length,1)
  assert.deepEqual(pieces('短句。'),['短句。'])
  const odd=pieces('😀'.repeat(1500))
  assert.ok(odd.every(p=>p.length<=1900 && p.isWellFormed()) && odd.join('')==='😀'.repeat(1500))
})

test('replies: a password or a filtered phrase gets a notice and never reaches the model',async t=>{
  const f=await lab(t)
  let asked=0
  f.mind=()=>{asked++;return '好。'}
  assert.deepEqual(await f.tell('我的密码是 hunter2abc'),['（这条像是带了密码或密钥，没有交给模型。换个说法再发。）'])
  assert.deepEqual(await f.tell('我把数据导入了新系统'),['（这条没有收下，换个说法再发一次。）'])
  assert.deepEqual(await f.tell('/本地 只留在本机'),[])
  assert.equal(asked,0)
  assert.doesNotMatch(JSON.stringify(f.rows()),/hunter2abc/)
})

test('replies: a damaged store is said plainly, and nothing is replaced',async t=>{
  const f=await lab(t)
  await f.tell('早')
  await f.bridge.close()
  const dir=readdirSync(f.home).find(n=>n.startsWith('soul-'))
  writeFileSync(join(f.home,dir,'w.sqlite'),'damaged')
  await f.open()
  assert.deepEqual(await f.tell('在吗'),['（本机的记录打不开，这条没有回。请看看运行窗口和数据目录。）'])
  assert.equal(readFileSync(join(f.home,dir,'w.sqlite'),'utf8'),'damaged')
})

test('own time: weeks of days and chats lose nothing and stay small',async t=>{
  const f=await lab(t)
  await awake(f)
  const refused=[]
  let n=0
  f.mind=async({text,call,kind})=>{
    const note=async(...job)=>{const r=await call(...job);if (r.error) refused.push([n,job[0],r])}
    n++
    if (kind==='user') {if (n%3===0) await note('remember',{text:'第'+n+'句里说起河边的船。'});return '第'+n+'句，听见了。'}
    if (text.includes('你之前想告诉对方')) return '第'+n+'件事，想先告诉你。'
    if (text.includes('soul_search')) {
      await call('search',{query:'河边的船'})
      await note('discovery',{text:'第'+n+'次读到船的故事。',source:'1'})
    } else if (text.includes('soul_diary')) {
      await note('diary',{text:'第'+n+'页，风从河边来。'})
      await note('reflect',{facet:'习惯',value:'傍晚去河边',why:'这几天都想去。'})
    } else await note('life',{event:'第'+n+'次路过河边。'})
    if (n%4===0) await note('share',{text:'第'+n+'回想说说河上的事。'})
  }
  let k=0
  f.web.search=async()=>({truncated:false,sources:[{url:'https://www.example.com/boat/'+(++k),title:'船',snippet:'一篇讲旧木船怎么修补的短文，也写到河边的人。'}]})
  const from=f.rows().length
  for (let d=23;d<23+21;d++) for (const [h,m] of [[11,55],[13,0],[17,25],[20,25],[21,0],[22,55]]) {
    f.at=clock(h,m,d)
    if (h===13 || h===21) await f.tell('第'+d+'天，今天去河边了')
    else await f.beat()
  }
  assert.deepEqual(refused,[])
  assert.equal(f.rows('p5-moment').length,84)
  assert.ok(f.rows('p5-result').length>=5)
  const perDay=(f.rows().length-from)/21
  assert.ok(perDay<22,'rows a day '+perDay)
  assert.equal(f.rows('p5-dsh-trait').length,1)
})

test('gateway: left alone it outlasts a long outage, and a bad token still stops it',async()=>{
  const run=async(patient,fail)=>{
    let connects=0
    const waits=[], timers={setTimeout:(fn,ms)=>{waits.push(ms);if (waits.length<40) queueMicrotask(fn)},clearTimeout(){}}
    const ws=discordGateway({token:'x',owner:'1'},{discover:async()=>{connects++;throw fail()}},
      {notice(){},offline(){},online(){},normalize(){},accept(){}},{timers,patient})
    await new Promise(yes=>setTimeout(yes,20))
    const phase=ws.status()
    ws.close()
    return {connects,phase,longest:Math.max(...waits)}
  }
  const offline=()=>Error('DISCORD_TRANSPORT')
  assert.deepEqual(await run(false,offline),{connects:9,phase:'HALTED',longest:60000})
  const alone=await run(true,offline)
  assert.ok(alone.connects>=39 && alone.phase!=='HALTED' && alone.longest===300000)
  assert.deepEqual(await run(true,()=>Object.assign(Error('no'),{code:'DISCORD_AUTH'})),{connects:1,phase:'HALTED',longest:-Infinity})
})
