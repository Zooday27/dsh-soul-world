import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync,linkSync,mkdirSync,readdirSync,readFileSync,rmSync,symlinkSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openSharedWorld } from '../src/phase2/runtime.js'
import { imageBudget } from '../src/model/image-budget.js'
import { dashboard } from '../src/native/dashboard.js'
import { appendLong,appendRaw,shell } from './fixtures/desktop-shell.mjs'
import { clock } from './fixtures/own-lab.mjs'
import { painting,weeks,written } from './fixtures/weeks-lab.mjs'

const hour=3600000, day=24*hour
const model={agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})}}
const keys=['SEEDREAM_API_KEY=synthetic-key-000000','SEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3','SEEDREAM_MODEL=doubao-seedream-5-5-261028']

// Tuesday 2026-12-22, 16:00 in Beijing, after three invented weeks.
async function lab(t,{at=clock(16),filled=true,settings=true,...rest}={}) {
  t.mock.timers.enable({apis:['Date'],now:at})
  const world=shell(t,undefined,'owner',{services:model,...rest}), own=join(world.root,'画'), env=join(own,'.env.local')
  mkdirSync(own)
  writeFileSync(env,keys.join('\n'))
  let files=[]
  if (filled) {
    mkdirSync(world.config.dataDir)
    files=(await weeks({store:world.store,identity:world.identity,now:at,settings:settings && own})).files
  }
  if (settings) world.config.seedreamFile=env
  return Object.assign(world,{files,own,media:join(world.store,'media'),...world.page()})
}
// How far the ledger of the store has come.
const ledger=store=>{
  const db=new DatabaseSync(join(store,'f.sqlite'),{readOnly:true})
  try {return db.prepare('SELECT count(*) AS n FROM receipts').get().n} finally {db.close()}
}
const texts=list=>list.map(n=>n.text)

test('dashboard: before the first chat every part is empty, and looking makes nothing',async t=>{
  const f=await lab(t,{filled:false,settings:false})
  const v=await f.view('present')
  assert.deepEqual(v.place,{custom:true,path:f.config.dataDir})
  assert.deepEqual([v.on,v.drawing,v.lines.autonomy,v.state,v.slots,v.reach],[false,null,null,undefined,undefined,undefined])
  assert.deepEqual(v.lines.dataDir,{state:'note',text:'还没有这个文件夹，下次聊天时新建，里面是空的。'})
  assert.deepEqual(await f.view('browse'),{at:clock(16),total:0,matched:true,notes:[]})
  assert.deepEqual((await f.view('days')).diary,[])
  const g=await f.view('gallery')
  assert.deepEqual([g.total,g.pictures,g.tries],[0,[],[]])
  assert.equal((await f.picture('2026-12-22-000000.png')).status,404)
  assert.equal(existsSync(f.config.dataDir),false)
  // Nor inside a folder that is there already.
  mkdirSync(f.config.dataDir)
  for (const part of ['present','browse','days','gallery']) assert.equal((await f.view(part)).trouble,undefined)
  assert.deepEqual(readdirSync(f.config.dataDir),[])
  assert.deepEqual(f.log,[])
})

test('dashboard: only three ways in, and nothing but a question is taken',async t=>{
  const f=await lab(t)
  assert.deepEqual([...f.routes.values()].map(r=>[r.path,...r.methods]),
    [['/api/soul-world','GET','POST'],['/api/soul-world/view','POST'],['/api/soul-world/picture','GET']])
  for (const body of ['','{','1','null','[]','{}','{"part":"toString"}','{"part":"show"}','{"part":"browse","kinds":"memory"}','{"part":"browse","kinds":["reply"]}',
    '{"part":"browse","query":7}','{"part":"browse","state":"gone"}','{"part":"browse","from":-1}','{"part":"browse","to":"x"}','{"part":"browse","most":0}','{"part":"gallery","most":-3}'])
    assert.equal((await f.send(body)).status,400,body)
  assert.equal((await f.send(JSON.stringify({part:'browse',query:'长'.repeat(201)}))).status,400)
  const answer=await f.send('{"part":"present"}')
  assert.deepEqual([answer.headers.get('cache-control'),answer.headers.get('x-content-type-options')],['private, no-store','nosniff'])
})

test('dashboard: how she is and what is left of the day, and looking writes nothing',async t=>{
  const f=await lab(t), before=ledger(f.store), at=clock(16), midnight=clock(0)
  const v=await f.view('present')
  // The words that she is told herself, with the notes behind them.
  assert.deepEqual(v.state,{activity:'在整理夏天拍的照片。',relationship:'觉得对方愿意把事情听完，也记得那些小事。',mood:['好奇','快乐'],habits:['清晨散步'],
    avatar:'浅绿色的水面上有一只纸船，太阳刚升起来。'})
  assert.deepEqual(v.feelings.map(n=>[n.emotion,n.at]),[['快乐',at-3*hour],['好奇',at-26*hour]])
  assert.deepEqual([v.doing.text,v.relationship.text,v.habits[0].text,v.avatar.file],['在整理夏天拍的照片。','觉得对方愿意把事情听完，也记得那些小事。','清晨散步',f.files[2]])
  assert.match(v.diary.text,/^翻到一本讲纸船的旧书/)
  assert.deepEqual([v.on,v.muted,v.next,v.lines.autonomy],[false,false,null,null])
  assert.deepEqual(v.slots.map(s=>[s.slot,(s.from-midnight)/hour,(s.to-midnight)/hour,s.had]),
    [['morning',9.5,12,false],['reading',14,17.5,false],['evening',18.5,20.5,false],['diary',21.5,23,false]])
  assert.deepEqual(v.reach,{on:true,used:0,limit:15,quiet:['22:00','08:00'],resting:false,last:{at:clock(10,30,17),result:'SENT'}})
  assert.deepEqual([v.drawing,v.tries,v.resets,v.change],[{cap:3,remaining:2,used:1,failed:1,halted:false},6,midnight+day,0])
  assert.deepEqual(v.place,{custom:true,path:f.store,desktop:at-40*60000,discord:clock(12,0,18)})
  assert.deepEqual(v.count,{memory:8,feeling:4,relationship:2,event:7,routine:1,diary:2,discovery:2,share:2,trait:1,lean:5,picture:3,avatar:2})
  assert.deepEqual([v.talk,v.gone],[4,0])
  for (const part of ['browse','days','gallery']) assert.equal((await f.view(part,part==='browse' && {query:'咖啡'})).trouble,undefined)
  assert.equal((await f.picture(f.files[0])).status,200)
  assert.equal(ledger(f.store),before)
  assert.deepEqual(f.log,[])
})

test('dashboard: the switch, the silence and a spent moment show on the day',async t=>{
  const f=await lab(t)
  f.config.autonomy=true
  let v=await f.view('present')
  assert.deepEqual([v.on,v.next],[true,{slot:'reading',from:clock(14),to:clock(17,30)}])
  assert.match(v.lines.autonomy.text,/^开着。下一次在北京时间今天 14:00 到 17:30 之间。$/)
  const shared=job=>{
    const world=openSharedWorld({directory:f.store,scheduler:false,contact:{send:async()=>({delivered:true})}})
    try {return job(world)} finally {world.close()}
  }
  shared(w=>w.native.claim('2026-12-22','reading'))
  v=await f.view('present')
  assert.deepEqual([v.slots.map(s=>s.had),v.next.slot],[[false,true,false,false],'evening'])
  // Said in Discord, it holds here too.
  shared(w=>w.interaction.configure({enabled:false}))
  v=await f.view('present')
  assert.deepEqual([v.muted,v.next,v.reach.on,v.lines.autonomy.state],[true,null,false,'wait'])
  // After the last window of the day the next one is tomorrow's.
  shared(w=>w.interaction.configure({enabled:true}))
  t.mock.timers.setTime(clock(23,30))
  v=await f.view('present')
  assert.deepEqual([v.next,v.reach.resting,v.resets],[{slot:'morning',from:clock(9,30,23),to:clock(12,0,23)},true,clock(0,0,23)])
})

test('dashboard: the overview looks at the store once for everything, and once for her own words',async t=>{
  // Every look holds up the host, and the page asks again each minute.
  const f=await lab(t), world=openSharedWorld({directory:f.store,scheduler:false}), calls=[], seen=[]
  const journal=new Proxy({},{get:(_,name)=>(...args)=>{calls.push(name);return world.native[name](...args)}})
  const page=dashboard({look:day=>{seen.push(day.muted(),day.grounded(),day.spent('2026-12-22'));return {}},settings:()=>({autonomy:true}),folder:()=>'',
    store:()=>({journal,path:f.store,near:{last:()=>-Infinity},away:{last:()=>-Infinity}}),studio:{},drawing:()=>null,now:()=>clock(16)})
  const v=page.show({part:'present'})
  world.close()
  assert.deepEqual([calls,seen],[['shelf','inspect'],[false,true,[]]])
  assert.deepEqual([v.place.desktop,v.place.discord,v.next.slot,v.state.habits],[null,null,'reading',['清晨散步']])
})

test('dashboard: what still counts and what is old, for every kind of note',async t=>{
  const f=await lab(t), {notes,total}=await f.view('browse',{most:300})
  assert.equal(total,39)
  assert.deepEqual(notes.map(n=>n.at),notes.map(n=>n.at).toSorted((a,b)=>b-a))
  const tags=kind=>notes.filter(n=>n.kind===kind).map(n=>[n.text.slice(0,6),n.now,n.tag])
  assert.deepEqual(tags('feeling').map(n=>n.slice(1)),[[true,'还在'],[true,'还在'],[false,'已经过去'],[false,'已经过去']])
  assert.deepEqual(tags('relationship').map(n=>n.slice(1)),[[true,'现在的看法'],[false,'以前的看法']])
  assert.deepEqual(tags('avatar').map(n=>n.slice(1)),[[true,'正在用'],[false,'以前用过']])
  assert.deepEqual(tags('routine').map(n=>n.slice(1)),[[true,'正在做']])
  assert.deepEqual(tags('trait'),[['清晨散步',true,'现在这样']])
  assert.deepEqual(tags('lean'),[['桂花茶',true,'还在琢磨，2/3 天'],['桂花茶',false,'后来又记过'],...Array(3).fill(['清晨散步',false,'已经养成'])])
  assert.deepEqual(tags('share'),[['今天折的纸船',true,'还没说'],['薄荷插在水里',false,'发私信说了']])
  assert.ok(notes.filter(n=>['event','diary','discovery','picture'].includes(n.kind)).every(n=>n.now && !n.tag))
  // The same sentence twice is one memory with the later date. One that was
  // written with an older one in view points back to it.
  assert.deepEqual(tags('memory').filter(([text])=>text==='旧书店周五关'),[['旧书店周五关',true,'在用'],['旧书店周五关',false,'后来又记过']])
  const [tea,coffee]=['对方现在改喝红茶了','对方喜欢在周末早上'].map(s=>notes.find(n=>n.text.startsWith(s)))
  assert.deepEqual([coffee.now,coffee.tag,coffee.later,tea.later],[true,'在用',tea.at,undefined])
  // Time passes.
  t.mock.timers.setTime(clock(16,0,25))
  const later=(await f.view('browse',{most:300})).notes, tag=(kind,start)=>later.find(n=>n.kind===kind && n.text.startsWith(start)).tag
  assert.deepEqual([tag('feeling','窗台上'),tag('routine','在整理'),tag('share','今天折'),tag('relationship','觉得对方'),tag('memory','对方现在')],
    ['已经过去','已经过去','过了几天，没有说','现在的看法','在用'])
})

test('dashboard: things to tell end up in a chat, wait for a day or stay unsaid',async t=>{
  const f=await lab(t), chat=openSharedWorld({directory:f.store,scheduler:false,contact:{online:()=>true,compose:async()=>null,send:async()=>({delivered:false})}})
  const {native}=chat, share=(text,more)=>native.save(native.open(),'share',text,more ?? {})
  native.told(share('说过的一件小事。'))
  share('等到圣诞以后的一件事。',{after:'2026-12-26'})
  chat.close()
  const tags=async()=>Object.fromEntries((await f.view('browse',{kinds:['share'],most:300})).notes.map(n=>[n.text.slice(0,4),n.tag]))
  assert.deepEqual(await tags(),{等到圣诞:'2026-12-26 以后再说',说过的一:'在聊天里说了',今天折的:'还没说',薄荷插在:'发私信说了'})
  t.mock.timers.setTime(clock(9,0,26))
  assert.equal((await tags()).等到圣诞,'还没说')
})

test('dashboard: search answers like her own recall, only without its limit',async t=>{
  const f=await lab(t), chat=f.session()
  chat.command()
  for (const query of ['咖啡','团子','猫','对方喜欢喝什么','旧书店','桂花','窗外有什么','打雷','书桌','火车','天气','周末']) {
    const hers=await chat.call('recall',{query}), mine=await f.view('browse',{kinds:['memory'],query,most:300})
    const matched=Array.isArray(hers)
    assert.equal(mine.matched,matched,query)
    if (matched) assert.ok(hers.every(n=>texts(mine.notes).includes(n.text)),query)
    // Nothing fits: she gets the closest and the latest ones, the page only the closest.
    else assert.ok(mine.notes.length<=4 && texts(mine.notes).every(s=>written.some(w=>w[3]===s)),query)
  }
  const found=await f.view('browse',{query:'咖啡'})
  assert.deepEqual([found.total,...texts(found.notes)],[2,'对方现在改喝红茶了，咖啡喝了睡不着。','对方喜欢在周末早上喝手冲咖啡。'])
  assert.deepEqual(texts((await f.view('browse',{query:'好奇'})).notes),['想知道桂花糕要蒸多久。'])
  // An old one is found only where old ones are asked for.
  assert.equal((await f.view('browse',{query:'旧书店',state:'now'})).total,1)
  assert.deepEqual((await f.view('browse',{query:'旧书店',state:'old'})).notes.map(n=>n.tag),['后来又记过'])
})

test('dashboard: kind, date and state narrow the list down, and the page grows in steps',async t=>{
  const f=await lab(t)
  const only=async ask=>(await f.view('browse',{most:300,...ask})).notes
  assert.deepEqual([...new Set((await only({kinds:['trait','lean']})).map(n=>n.kind))].sort(),['lean','trait'])
  const two=await only({from:clock(0,0,18),to:clock(0,0,20)})
  assert.ok(two.length>=4 && two.every(n=>n.at>=clock(0,0,18) && n.at<clock(0,0,20)))
  assert.ok((await only({state:'old'})).every(n=>!n.now) && (await only({state:'now'})).every(n=>n.now))
  assert.equal((await only({state:'old'})).length+(await only({state:'now'})).length,39)
  const first=await f.view('browse',{most:5})
  assert.deepEqual([first.total,first.notes.length],[39,5])
  assert.equal((await f.view('browse',{})).notes.length,30)
  assert.deepEqual((await f.view('browse',{kinds:['diary'],to:clock(0,0,1)})),{at:clock(16),total:0,matched:true,notes:[]})
})

test('dashboard: diary, days, moods, habits and finds with their sources',async t=>{
  const f=await lab(t), v=await f.view('days')
  assert.deepEqual(v.diary.map(n=>n.at),[clock(22,0,17),clock(22,0,13)])
  assert.deepEqual([v.events[0].kind,v.events[0].tag,v.events.length],['routine','正在做',8])
  assert.deepEqual(v.moods.map(n=>n.kind==='feeling' ? n.emotion : n.tag),['快乐','好奇','现在的看法','疲惫','平静','以前的看法'])
  assert.deepEqual([v.habits.map(n=>[n.facet,n.text]),v.open.map(n=>[n.facet,n.text,n.why,n.days])],[[['习惯','清晨散步']],[['偏好','桂花茶','香味很淡，不抢话。',2]]])
  assert.deepEqual(v.found.map(n=>[n.source,n.skimmed]),[['https://www.example.org/osmanthus',true],['https://www.example.com/rain',undefined]])
  assert.deepEqual([v.count.diary,v.count.event],[2,7])
})

test('dashboard: a source that is no plain public page gets no link',async t=>{
  const f=await lab(t)
  appendRaw(f,['http://www.example.com/a','https://user:word@www.example.com/a','https://router.lan/a','https://www.example.com/a?token=abcdef','javascript:alert(1)','https://www.example.net/ok']
    .map((source,i)=>['dsh-discovery',{text:`第${i}条见闻。`,source}]))
  const {notes}=await f.view('browse',{kinds:['discovery']})
  assert.deepEqual(notes.slice(0,6).map(n=>n.source ?? null),['https://www.example.net/ok',null,null,null,null,null])
})

test('dashboard: every picture with its time, its words and what became of it',async t=>{
  const f=await lab(t), [first,second,third]=f.files
  writeFileSync(join(f.media,'自己放的.png'),painting([[10,20,30],[40,50,60],[70,80,90]],32))
  rmSync(join(f.media,second))
  const v=await f.view('gallery')
  assert.deepEqual(v.pictures.map(p=>[p.name,p.here,p.worn ?? '',p.text ?? null]),[['自己放的.png',true,'',null],
    [third,true,'now','浅绿色的水面上有一只纸船，太阳刚升起来。'],[second,false,'','傍晚的窗边，一只白色的纸船。'],[first,true,'before','一只纸船停在清晨的湖面上，远处有薄雾。']])
  assert.deepEqual(v.pictures.slice(1).map(p=>p.at),[clock(9,0,20),clock(18,0,17),clock(9,0,13)])
  assert.deepEqual(v.tries.map(r=>[r.ok,r.text.slice(0,4)]),[[true,'画好一张'],[false,'没有画成'],[true,'画好一张']])
  assert.deepEqual([(await f.view('gallery',{most:2})).pictures.length,v.total],[2,4])
  // Without drawing settings, or with broken ones, the pictures are still there.
  f.config.seedreamFile=''
  assert.deepEqual([(await f.view('gallery')).total,(await f.view('gallery')).tries],[4,[]])
  f.config.seedreamFile=join(f.own,'.env.local')
  writeFileSync(f.config.seedreamFile,keys.join('\n').replace('https','http'))
  const broken=await f.view('gallery')
  assert.deepEqual([broken.total,broken.tries,(await f.view('present')).drawing],[4,[],'SETUP'])
})

test('dashboard: a picture is given out by its name, from that one folder and only if it is one',async t=>{
  const f=await lab(t), get=name=>f.picture(name)
  const good=await get(f.files[1])
  assert.deepEqual([good.status,...['content-type','cache-control','x-content-type-options','content-security-policy','cross-origin-resource-policy'].map(k=>good.headers.get(k))],
    [200,'image/png','private, no-store','nosniff',"sandbox; default-src 'none'",'same-origin'])
  assert.deepEqual(Buffer.from(await good.arrayBuffer()),readFileSync(join(f.media,f.files[1])))
  const other=join(f.root,'外面.png')
  writeFileSync(other,painting([[1,2,3],[4,5,6],[7,8,9]],32))
  symlinkSync(f.root,join(f.media,'去外面'),'junction')
  linkSync(other,join(f.media,'同一个.png'))
  writeFileSync(join(f.media,'文字.png'),'不是图片，只有文字')
  writeFileSync(join(f.media,'记录.txt'),'文字')
  for (const name of ['','没有.png','记录.txt','文字.png','同一个.png','去外面/外面.png','..\\外面.png','../../外面.png',other,'../main.sqlite','../../../画/.env.local',f.files[1]+'\0','%2e%2e%2f'])
    assert.equal((await get(name)).status,404,name)
  // The folder itself must not lead anywhere else.
  rmSync(f.media,{recursive:true})
  symlinkSync(f.root,f.media,'junction')
  assert.equal((await get('外面.png')).status,404)
  assert.equal((await f.view('gallery')).trouble,'PICTURE_FOLDER')
})

test('dashboard: no key, no written background and no withdrawn note comes along',async t=>{
  const f=await lab(t), notes=join(f.root,'背景')
  mkdirSync(notes)
  writeFileSync(join(notes,'小笺.md'),'木铃的代号为青竹。')
  Object.assign(f.config,{handoverDir:notes,autonomy:true})
  const [leak]=appendRaw(f,[['dsh-memory',{text:'后台登录密码是 Zx9-Kd82-Qp'}],['dsh-lean',{facet:'兴趣',value:'抄写',why:'api_key=sk-abcdefghijklmnop1234',date:'2026-12-22',days:['2026-12-22']}]])
  const shared=openSharedWorld({directory:f.store,scheduler:false})
  const ids=Object.fromEntries((await f.view('browse',{most:300})).notes.map(n=>[n.text.slice(0,5),n.id]))
  shared.forget(ids['对方的书桌'])
  shared.fade(ids['把书架按颜'])
  shared.forbidCloud(ids['团子怕打雷'])
  shared.close()
  const all=await Promise.all([f.view('present'),f.view('browse',{most:300}),f.view('browse',{query:'密码 书桌 书架'}),f.view('days'),f.view('gallery')])
  const whole=JSON.stringify(all)
  for (const word of ['synthetic-key','SEEDREAM','Zx9','sk-abc','青竹','小笺','书桌','书架','.env.local']) assert.ok(!whole.includes(word),word)
  assert.deepEqual([all[0].gone,all[0].count.memory,all[0].count.event],[2,8,6])
  const kept=all[1].notes
  assert.deepEqual(kept.filter(n=>n.veiled).map(n=>[n.kind,n.text,n.why]),[['lean','',undefined],['memory','',undefined]])
  assert.equal(kept.find(n=>n.id===leak).veiled,true)
  // She cannot look this one up any more. The owner still sees that it is there.
  assert.deepEqual(kept.filter(n=>n.text.startsWith('团子怕')).map(n=>[n.now,n.tag]),[[false,'只留在本机']])
})

test('dashboard: a note that the store does not hand out is left out, the others stay',async t=>{
  const f=await lab(t)
  appendLong(f,130)
  const {notes,total}=await f.view('browse',{kinds:['memory'],most:300}), chain=notes.filter(n=>n.text.startsWith('链条'))
  assert.equal(total,138)
  // 128 with the profile at the beginning is what a reader follows.
  assert.deepEqual([chain.length,chain[0].text,chain.at(-1).text],[127,'链条第 127 条。','链条第 1 条。'])
  assert.equal(notes.length,135)
})

test('dashboard: a store that does not open is named, and the rest of the overview stays',async t=>{
  const f=await lab(t)
  writeFileSync(join(f.store,'synthetic-world.v2'),'x')
  const v=await f.view('present')
  assert.match(v.trouble,/^[A-Z_]+$/)
  assert.deepEqual([v.state,v.drawing.used,v.place.path,v.on],[undefined,1,f.config.dataDir,false])
  assert.match(v.lines.dataDir.text,/^记忆库在这里，但是打不开（[A-Z_]+）。$/)
  for (const part of ['browse','days','gallery']) assert.deepEqual(await f.view(part),{at:clock(16),trouble:v.trouble})
  assert.equal((await f.picture(f.files[0])).status,404)
  // A folder that may not hold a store is refused in the same way.
  f.config.dataDir='相对'
  assert.equal((await f.view('browse')).trouble,'LOCATION')
  // Too many failed drawings are said, whatever else is wrong.
  const count=imageBudget(3,join(f.own,'data'))
  for (let i=0;i<5;i++) count.settle(count.reserve(),{result:'IMAGE_LOST',stage:'ANSWER',waited:1})
  assert.equal((await f.view('present')).drawing.halted,true)
})
