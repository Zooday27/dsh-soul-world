import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { appendOldChain,sandbox,shell } from './fixtures/desktop-shell.mjs'

const hour=3600000, day=24*hour
const saved={saved:true}
function clock(t,now=new Date(2026,0,5,9,0).getTime()) {
  t.mock.timers.enable({apis:['Date'],now})
  return ms=>t.mock.timers.tick(ms)
}
// One ordinary message: the host claims it, reads the state line, then runs
// the tools the model asked for.
async function turn(chat,...calls) {
  chat.command()
  chat.facts()
  const results=[]
  for (const [key,args] of calls) results.push(await chat.call(key,args))
  return results
}
function rows(world) {
  const db=new DatabaseSync(join(world.store,'main.sqlite'),{readOnly:true})
  try {
    return db.prepare('SELECT id,parents,body FROM p2_items ORDER BY id').all()
      .map(r=>({id:r.id,parents:JSON.parse(r.parents),...(r.body?.startsWith('{') && JSON.parse(r.body))}))
  } finally { db.close() }
}

test('memory: a mood that is already in view never blocks the next note of the same message',async t=>{
  const pass=clock(t)
  const chat=shell(t).session()
  await turn(chat,['feel',{emotion:'快乐',text:'散步很开心。'}])
  for (const [key,args] of [['remember',{text:'她送了一本书。'}],['diary',{text:'今天收到了书。'}],
    ['relationship',{text:'更愿意和她商量了。'}],['life',{event:'把书放上书架。'}]]) {
    pass(hour)
    assert.deepEqual(await turn(chat,['feel',{emotion:'快乐',text:'又想起这件事。'}],[key,args]),[saved,saved],key)
  }
})

test('memory: a year of daily moods and frequent relationship notes saves every note',async t=>{
  const pass=clock(t)
  const world=shell(t)
  const moods=['快乐','平静','好奇','期待','疲惫']
  let chat
  for (let n=1;n<=365;n++) {
    if (n%30===1) chat=world.session()
    pass(day)
    const calls=[['feel',{emotion:moods[n%5],text:'第'+n+'天的心情。'}]]
    if (n%3===0) calls.push(['relationship',{text:'第'+n+'天，更愿意商量了。'}])
    if (n%7===0) calls.push(['remember',{text:'第'+n+'天她说起一件小事。'}])
    const results=await turn(chat,...calls)
    assert.ok(results.every(r=>r.saved),'day '+n+': '+JSON.stringify(results))
  }
  chat=world.session()
  chat.command()
  assert.match(chat.facts(),/第363天，更愿意商量了/)
  assert.equal((await chat.call('recall',{query:'第364天'})).at(-1).text,'第364天她说起一件小事。')
})

test('memory: looking something up before every note never fills up',async t=>{
  const pass=clock(t)
  const chat=shell(t).session()
  for (let n=1;n<=200;n++) {
    pass(hour)
    const [found,result]=await turn(chat,['recall',n%2 ? {query:'纸船'} : {}],['remember',{text:'纸船今天漂到第'+n+'块石头边。'}])
    assert.ok(Array.isArray(found) && result.saved,'note '+n)
  }
})

test('memory: a story told in 200 steps keeps its links and a bounded ancestry',async t=>{
  const pass=clock(t)
  const world=shell(t)
  const chat=world.session()
  // Every step shares one unusual word with the step before it, and no other.
  const word=n=>String.fromCodePoint(0x9000+n*2,0x9001+n*2)
  await turn(chat,['remember',{text:'先是'+word(0)+'。'}])
  for (let n=1;n<=200;n++) {
    pass(hour)
    const [found,result]=await turn(chat,['recall',{query:word(n-1)}],['remember',{text:word(n-1)+'后来变成了'+word(n)+'。'}])
    assert.ok(found.length && result.saved,'step '+n)
  }
  world.stop()
  const list=rows(world), parents=new Map(list.map(r=>[r.id,r.parents]))
  for (const {id} of list) {
    const all=new Set([id])
    for (const n of all) for (const p of parents.get(n)) all.add(p)
    assert.ok(all.size<=128,'ancestry of '+id)
  }
  const linked=list.slice(2).filter(r=>r.parents.includes(r.id-1)).length
  assert.ok(linked>=198,'linked '+linked+' of 200')
})

test('memory: a note keeps its source, and only its source, as a parent',async t=>{
  const pass=clock(t)
  const world=shell(t)
  const chat=world.session()
  await turn(chat,['remember',{text:'纸船叫银杏。'}],['remember',{text:'周三要去复诊。'}])
  await turn(chat,['feel',{emotion:'好奇',text:'在想纸船的事。'}],['relationship',{text:'更愿意和她商量了。'}])
  pass(hour)
  await turn(chat,['recall',{}],['remember',{text:'纸船改名叫白露。'}])
  await turn(chat,['remember',{text:'书店周末关门。'}])
  world.stop()
  const list=rows(world), at=text=>list.find(r=>r.type==='p5-dsh-memory' && r.text===text)
  assert.deepEqual(at('纸船改名叫白露。').parents,[1,at('纸船叫银杏。').id])
  assert.deepEqual(at('书店周末关门。').parents,[1])
})

test('memory: a store that ce4d0246 had locked works again and keeps every old note',async t=>{
  const pass=clock(t)
  const box=sandbox(t)
  const first=shell(t,box)
  await turn(first.session(),['remember',{text:'纸船叫银杏。'}])
  first.stop()
  appendOldChain(first,Array.from({length:127},(_,i)=>'第'+(i+1)+'次聊天后更愿意商量。'))
  const before=rows(first)
  pass(30*day)
  const next=shell(t,box)
  const chat=next.session()
  chat.command()
  assert.equal(chat.facts(),'近况：第127次聊天后更愿意商量。')
  for (const [key,args] of [['remember',{text:'猫叫年糕。'}],['feel',{emotion:'快乐',text:'散步很开心。'}],
    ['diary',{text:'今天很好。'}],['relationship',{text:'第128次聊天后更愿意商量。'}],['life',{event:'买了花。'}]])
    assert.deepEqual(await turn(chat,[key,args]),[saved],key)
  assert.equal((await chat.call('recall',{query:'纸船的名字'}))[0].text,'纸船叫银杏。')
  assert.match(chat.facts(),/第128次/)
  next.stop()
  assert.deepEqual(rows(next).slice(0,before.length),before)
})

test('memory: closing an old promise with no room left still saves the note',async t=>{
  clock(t)
  const box=sandbox(t)
  const first=shell(t,box)
  await turn(first.session(),['remember',{text:'一件小事。'}])
  first.stop()
  appendOldChain(first,[...Array.from({length:124},(_,i)=>'第'+(i+1)+'次。'),'我答应带她去看海。'])
  const next=shell(t,box)
  assert.deepEqual(await turn(next.session(),['relationship',{text:'我履行了承诺带她去看海。'}]),[saved])
  next.stop()
  const promises=rows(next).filter(r=>r.type==='commitment')
  assert.deepEqual(promises.map(r=>r.status),['open'],'only the derived reading was left out')
})

test('memory: a refused note says so, leaves one log line without its text, and differs from a broken store',async t=>{
  const world=shell(t)
  const chat=world.session()
  chat.command()
  for (const [args,reason,code] of [[{text:'她说密码是 bluewhale7。'},'content','SENSITIVE'],
    [{text:'今天把数据导入了新系统。'},'content','NON_NARRATIVE'],[{text:'我是人工智能。'},'content','IDENTITY_BLOCKED'],
    [{text:'蓝鲸',path:'x'},'input','INPUT']]) {
    assert.deepEqual(await chat.call('remember',args),{error:'not_saved',reason})
    assert.deepEqual(world.log.splice(0),['Soul World: soul_remember not saved: '+code])
  }
  for (let i=0;i<8;i++) await chat.call('state')
  assert.deepEqual(await chat.call('remember',{text:'第十三次调用。'}),{error:'not_saved',reason:'limit'})
  assert.equal(world.log.splice(0).length,1)
  const kept=chat.tool('remember')
  world.stop()
  assert.deepEqual(JSON.parse(await kept.execute({text:'蓝鲸'},{agent:chat.agent})),{error:'unavailable'})
  assert.doesNotMatch(world.log.join('\n'),/蓝鲸|bluewhale/)
})

const facts=['纸船叫银杏。','主人的猫叫年糕，今年三岁。','主人不吃香菜。','主人下周三要去复诊。','主人正在写毕业论文。',
  '主人喜欢在雨天听爵士乐。','主人的生日是三月十四。','我们约好春天一起去看海。','主人的弟弟在杭州读大学。','她最怕打雷。',
  '楼下的面包店周一休息。','主人养了一盆薄荷。','她小时候学过两年钢琴。','主人把钥匙放在玄关的蓝碗里。']
const questions=[['纸船的名字',0],['纸船叫什么',0],['纸船 名字',0],['还记得纸船叫什么名字吗',0],['猫的名字',1],['猫几岁了',1],
  ['她家的猫',1],['能不能吃香菜',2],['什么时候复诊',3],['下周三有什么事',3],['毕业 论文',4],['论文进度',4],['论文写得怎么样了',4],
  ['下雨天喜欢做什么',5],['爵士',5],['主人的生日',6],['你知道我生日是哪天吗',6],['春天的约定',7],['去看海的事',7],['弟弟在哪里读书',8],
  ['她怕什么',9],['打雷的时候',9],['面包店哪天休息',10],['那盆薄荷',11],['会不会弹钢琴',12],['钥匙放哪了',13]]
test('memory: ordinary questions find the right note, with its date',async t=>{
  const pass=clock(t)
  const chat=shell(t).session()
  for (const text of facts) { pass(day); await turn(chat,['remember',{text}]) }
  assert.ok(questions.length>=20)
  for (const [query,i] of questions) {
    const [found]=await turn(chat,['recall',{query}])
    assert.ok(Array.isArray(found) && found.length<=3,query+': '+JSON.stringify(found))
    const hit=found.find(r=>r.text===facts[i])
    assert.ok(hit,query)
    assert.equal(hit.when,'2026-01-'+String(6+i).padStart(2,'0')+' 09:00')
  }
})

test('memory: the first mention stays in reach and the latest correction comes last',async t=>{
  const pass=clock(t)
  const chat=shell(t).session()
  await turn(chat,['remember',{text:'主人的猫叫年糕，今年三岁。'}],['remember',{text:'纸船叫银杏。'}])
  for (let n=1;n<=20;n++) { pass(day); await turn(chat,['remember',{text:'猫今天又做了第'+n+'件好笑的事。'}]) }
  for (const query of ['猫','猫的名字','猫叫什么']) {
    const [found]=await turn(chat,['recall',{query}])
    assert.equal(found[0].text,'主人的猫叫年糕，今年三岁。',query)
    assert.equal(found.at(-1).text,'猫今天又做了第20件好笑的事。',query)
  }
  pass(day)
  await turn(chat,['remember',{text:'纸船改名叫白露。'}])
  const [names]=await turn(chat,['recall',{query:'纸船的名字'}])
  assert.deepEqual(names.map(r=>r.text),['纸船叫银杏。','纸船改名叫白露。'])
  assert.ok(names[0].when<names[1].when)
  pass(day)
  await turn(chat,['remember',{text:'纸船改名叫白露。'}])
  const [again]=await turn(chat,['recall',{query:'纸船的名字'}])
  assert.deepEqual(again.map(r=>r.text),names.map(r=>r.text))
  assert.ok(names[1].when<again[1].when,'the same sentence comes once, with its latest date')
})

test('memory: nothing found, no direct match and a failed look-up are three different answers',async t=>{
  const world=shell(t)
  const chat=world.session()
  assert.deepEqual(await turn(chat,['recall',{query:'宠物'}]),[[]])
  await turn(chat,['remember',{text:'主人的猫叫年糕。'}],['remember',{text:'主人不吃香菜。'}])
  const [loose]=await turn(chat,['recall',{query:'宠物'}])
  assert.equal(loose.matched,false)
  assert.deepEqual(loose.recent.map(r=>r.text),['主人的猫叫年糕。','主人不吃香菜。'])
  assert.deepEqual(await chat.call('recall',{query:'x'.repeat(641)}),{error:'unavailable'})
  assert.equal(readdirSync(world.config.dataDir).length,1)
})
