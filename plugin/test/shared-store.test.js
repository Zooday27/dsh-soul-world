import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { apply } from '../src/native/chat.js'
import { demo } from '../src/discord/mock.js'
import { openDesktopJournal } from '../src/phase2/runtime.js'
import { checkedStore,ensureStore,profileIdentity,sharedPlace,storeName } from '../src/native/store.js'
import { clock,host,lab,webOf } from './fixtures/own-lab.mjs'
import { sandbox,shell } from './fixtures/desktop-shell.mjs'
import { dataURL,ok } from './fixtures/seedream-lab.mjs'

const minute=60000, hour=60*minute
const rows=(store,type)=>{
  const db=new DatabaseSync(join(store,'main.sqlite'),{readOnly:true})
  try {
    return db.prepare('SELECT id,kind,body,material FROM p2_items ORDER BY id').all()
      .map(r=>({...r,...(r.body?.startsWith('{') && JSON.parse(r.body))})).filter(r=>!type || r.type===type)
  } finally {db.close()}
}
// Both surfaces on one store, on one clock. mind() plays both models.
async function both(t,mind=()=>'好。',now=clock(14,5),extra={}) {
  t.mock.timers.enable({apis:['Date'],now})
  const pair={mind}
  const {ctx,sessions}=host(input=>pair.mind({...input,side:'desktop'}))
  const box={root:mkdtempSync(join(tmpdir(),'shared-')),closes:[]}
  const world=shell(t,box,'owner',{create:ctx.agents.create,services:{web:webOf(),
    agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})}}})
  const shared={directory:world.store,identity:world.identity}
  mkdirSync(world.config.dataDir)
  const f=await lab(t,input=>pair.mind({...input,side:'discord'}),{at:now,options:{shared,...extra}})
  // Runs after the one of lab, which closes the Discord side first.
  t.after(()=>{
    for (const close of box.closes) close()
    rmSync(box.root,{recursive:true,force:true,maxRetries:4})
  })
  return Object.assign(pair,{world,sessions,f,life:world.provided.soulWorldLife,
    set(at) {t.mock.timers.setTime(at);f.at=at},
    // One Desktop message in the preset of her own. chatting stays the same session.
    async desk(text='在吗',run=async()=>{},chat=world.session()) {
      chat.command(text)
      const contexts=[]
      apply({systemPrompt:{section(){},suppressRuntimeContext(){},context:c=>contexts.push(c)}},{profile:world.identity})
      const facts=contexts.at(-1).text({agent:chat.agent})
      const result=await run(chat)
      world.emit('status',{agent:chat.agent,status:'idle'})
      return {chat,facts,result,plain:chat.facts}
    }})
}

test('shared store: what she notes on one side she knows on the other, while both are open and after a restart',async t=>{
  const p=await both(t)
  await p.desk('记一下',chat=>chat.call('remember',{text:'纸船叫银杏。'}))
  p.mind=async({call})=>{
    const found=await call('recall',{query:'纸船的名字'})
    await call('remember',{text:'主人周五要去复诊。'})
    return found[0]?.text ?? '不记得。'
  }
  assert.deepEqual(await p.f.tell('纸船叫什么'),['纸船叫银杏。'])
  const {result}=await p.desk('周五有什么事',chat=>chat.call('recall',{query:'周五'}))
  assert.equal(result[0].text,'主人周五要去复诊。')
  // Closing either side leaves the store alone, and the other goes on.
  await p.f.bridge.close()
  await p.desk('再记一条',chat=>chat.call('remember',{text:'阳台上有两盆薄荷。'}))
  p.world.stop()
  await p.f.open()
  p.mind=async({call})=>(await call('recall',{query:'薄荷'}))[0].text
  assert.deepEqual(await p.f.tell('薄荷呢'),['阳台上有两盆薄荷。'])
  assert.deepEqual(readdirSync(p.world.config.dataDir).sort(),[storeName(p.world.identity),'discord'].sort())
  // One class of content, and only receipts that 0.3.1 and 0.3.2 can read too.
  assert.ok(rows(p.world.store).every(r=>r.material===2))
  const db=new DatabaseSync(join(p.world.store,'f.sqlite'),{readOnly:true})
  try {assert.deepEqual(db.prepare('SELECT DISTINCT kind FROM receipts ORDER BY kind').all().map(r=>r.kind),['PERSONA','SOCIAL'])}
  finally {db.close()}
})

test('shared store: what was said in Discord is known once in her own kind of Desktop chat, never in a work chat',async t=>{
  const p=await both(t)
  p.mind=()=>'祝你顺利呀。'
  await p.f.tell('我下午三点要去面试')
  p.set(clock(20))
  const first=await p.desk('面试结束了',async chat=>{await chat.call('remember',{text:'主人今天去面试了。'});await chat.call('remember',{text:'窗外下雨了。'})})
  assert.match(first.facts,/在 Discord 聊过的：\n\d\d-\d\d \d\d:\d\d 对方说：我下午三点要去面试\n\d\d-\d\d \d\d:\d\d 你说：祝你顺利呀。/)
  assert.doesNotMatch((await p.desk('嗯',undefined,first.chat)).facts,/Discord/)
  await p.f.tell('晚点再聊')
  assert.match((await p.desk('在',undefined,first.chat)).facts,/聊过的：\n\S+ \S+ 对方说：晚点再聊\n/)
  const work=p.world.session()
  work.command('改一下这段代码')
  assert.doesNotMatch(work.facts(),/Discord|面试/)
  // Only the note that draws on that message depends on it.
  const db=new DatabaseSync(join(p.world.store,'main.sqlite'),{readOnly:true})
  try {
    const parents=text=>JSON.parse(db.prepare('SELECT parents FROM p2_items WHERE body LIKE ?').get('%"text":"'+text+'"%').parents)
    assert.ok(parents('主人今天去面试了。').length>1)
    assert.deepEqual(parents('窗外下雨了。'),[1])
  } finally {db.close()}
})

test('shared store: a wish is told once, and not in Discord while they talk in Desktop',async t=>{
  let asked=0
  const p=await both(t,async({text,call})=>{
    if (text.includes('你之前想告诉对方')) {asked++;return '薄荷长高了，你也来看看。'}
    if (text.includes('soul_share')) await call('share',{text:'薄荷长高了。'})
    return '好。'
  })
  await p.desk('早',async chat=>{for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await chat.call('remember',{text})})
  await p.f.tell('下午好')
  await p.f.tell('!主动开')
  p.set(clock(17))
  await p.desk('我回来了')
  // Her own time waits as well, the owner is around.
  assert.deepEqual(await p.f.beat(),{moment:'BUSY',outreach:'ELSEWHERE'})
  p.set(clock(17,11))
  assert.deepEqual(await p.f.beat(),{moment:'DONE',outreach:'SENT'})
  assert.deepEqual(p.f.sent(),['薄荷长高了，你也来看看。'])
  p.world.config.autonomy=true
  assert.doesNotMatch((await p.desk('在吗')).facts,/想告诉对方/)
  assert.equal(asked,1)
  // The afternoon is spent for both sides.
  p.set(clock(17,29))
  assert.equal(await p.life.beat(),'IDLE')
})

test('shared store: asked for in Discord she answers there, also right after a Desktop chat',async t=>{
  const p=await both(t,async({text,call})=>{
    if (text.includes('你之前想告诉对方')) return '窗台来了只麻雀。'
    if (text.includes('soul_share')) await call('share',{text:'窗台来了只麻雀。'})
    return '好。'
  })
  await p.desk('早',async chat=>{for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await chat.call('remember',{text})})
  await p.f.tell('!主动开')
  assert.deepEqual(await p.f.tell('!检查'),['窗台来了只麻雀。'])
})

test('shared store: !静音 stops her own time in Desktop too, until !主动开 or the setting is switched again',async t=>{
  const p=await both(t)
  const {config}=p.world
  await p.desk('早',async chat=>{for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await chat.call('remember',{text})})
  config.autonomy=true
  assert.equal(await p.life.beat(),'BUSY')
  p.set(clock(17))
  await p.f.tell('在')
  await p.f.tell('!静音')
  p.set(clock(17,20))
  assert.equal(await p.life.beat(),'OFF')
  assert.equal(p.sessions.length,0)
  await p.f.tell('!主动开')
  p.f.bridge && await p.f.bridge.close()
  assert.equal(await p.life.beat(),'QUIET')
  await p.f.open()
  await p.f.tell('!静音')
  p.set(clock(20,15))
  assert.equal(await p.life.beat(),'OFF')
  config.autonomy=false
  assert.equal(await p.life.beat(),'OFF')
  config.autonomy=true
  assert.equal(await p.life.beat(),'QUIET')
  // That was about Desktop. In Discord she still keeps quiet.
  assert.match((await p.f.tell('!状态'))[0],/已关闭/)
})

test('shared store: the settings page explains a !静音, and a quick off and on is enough to end it',async t=>{
  const p=await both(t), {config,listeners}=p.world, {look}=p.world.page()
  await p.desk('早',async chat=>{for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await chat.call('remember',{text})})
  config.autonomy=true
  assert.equal((await look()).autonomy.state,'good')
  await p.f.tell('在')
  await p.f.tell('!静音')
  assert.match((await look()).autonomy.text,/^先停着。你在 Discord 发过 !静音，把这个开关关掉再打开/)
  // DSH tells of each change at once, so nobody has to wait between the two.
  for (const on of [false,true]) {
    config.autonomy=on
    listeners.get('loader/volatile-update')()
  }
  assert.equal((await look()).autonomy.state,'good')
})

test('shared store: a picture from Desktop can be put on in Discord, and both sides know the avatar and the count',async t=>{
  // The same owner settings on both sides, as one file beside one count.
  const own=mkdtempSync(join(tmpdir(),'settings-')), settings=join(own,'.env.local')
  t.after(()=>rmSync(own,{recursive:true,force:true,maxRetries:4}))
  writeFileSync(settings,'SEEDREAM_API_KEY=made-up-key-0001\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028\n')
  t.mock.method(globalThis,'fetch',async()=>ok())
  const p=await both(t,undefined,clock(14,5),{pictures:settings})
  p.world.config.seedreamFile=settings
  const {result:made}=await p.desk('画一张',chat=>chat.call('picture',{prompt:'一盏挂在树上的灯笼。'}))
  assert.deepEqual([made.saved,made.left],[true,2])
  const told=[]
  p.mind=async({call,facts})=>{
    told.push(facts)
    const {pictures,left}=await call('picture')
    told.push(pictures[0].about,left)
    told.push(await call('avatar',{picture:pictures[0].picture}))
    return '换上了。'
  }
  assert.deepEqual(await p.f.tell('换成桌面版画的那张'),['换上了。'])
  assert.deepEqual(told.slice(1),['一盏挂在树上的灯笼。',2,{changed:true,picture:made.picture}])
  assert.deepEqual(p.f.demo.avatars,[dataURL])
  assert.match((await p.desk('你头像是什么')).facts,/自己换上的头像：一盏挂在树上的灯笼。/)
  // Rows of these kinds do not trouble a reader that has never heard of them.
  assert.ok(rows(p.world.store).every(r=>r.material===2))
})

test('shared store: another Discord account gets nothing out of it unless the owner names it',async t=>{
  const p=await both(t,({text})=>text==='你好' ? '你好呀。' : '好。')
  assert.deepEqual(await p.f.tell('你好'),['你好呀。'])
  const notices=[]
  const stranger=()=>({...p.f.demo.config,owner:demo.friend,peers:new Set()})
  await p.f.bridge.close()
  for (const renew of [false,true]) {
    const lane=await lab(t,()=>'你好呀。',{at:p.f.at,options:{shared:{directory:p.world.store,identity:p.world.identity},renew,notice:code=>notices.push(code)},
      wrap:x=>({...x,config:stranger()})})
    lane.demo.type('你好','friend')
    await lane.bridge.drain()
    assert.deepEqual(lane.sent(),renew ? ['你好呀。'] : ['（这个记忆库连着另一个 Discord 账号，没有打开。请看看运行窗口。）'])
    assert.equal(lane.sessions.length,renew ? 1 : 0)
    await lane.bridge.close()
  }
  assert.ok(notices.includes('WORLD_LINK'))
  assert.ok(rows(p.world.store,'p5-link').every(r=>/^[0-9a-f]{64}$/.test(r.who)))
})

test('shared store: Discord finds the Desktop store, makes the one Desktop will look for, and never guesses',async t=>{
  const {root}=sandbox(t)
  const home=join(root,'home','.dsh'), env={LOCALAPPDATA:join(root,'local')}
  mkdirSync(env.LOCALAPPDATA)
  const base=join(env.LOCALAPPDATA,'DSH-Soul-World')
  const place=sharedPlace('',{env,home})
  const identity=profileIdentity(join(home,'profiles','desktop'))
  assert.deepEqual(place,{directory:join(base,storeName(identity)),identity,found:false})
  assert.equal(existsSync(home),false)
  ensureStore(place.directory,place.identity)
  assert.equal(sharedPlace('',{env,home}).found,true)
  // Desktop opens it under its own binding.
  openDesktopJournal(place.directory,false,identity).close()
  assert.throws(()=>openDesktopJournal(place.directory,false,'someone-else'),/PEER/)
  // A Desktop profile somewhere else: the only store there is the one.
  const other={env,home:join(root,'elsewhere')}
  assert.equal(sharedPlace('',other).directory,place.directory)
  const second=join(base,storeName('f'.repeat(64)))
  ensureStore(second,'f'.repeat(64))
  assert.equal(sharedPlace('',{env,home}).directory,place.directory)
  assert.throws(()=>sharedPlace('',other),/STORE_CHOICE/)
  assert.equal(sharedPlace(second,other).directory,second)
  mkdirSync(join(root,'mine'))
  assert.equal(sharedPlace(join(root,'mine'),{env,home}).directory,join(root,'mine',storeName(identity)))
  for (const bad of ['relative',home,'\\\\host\\share',join(root,'.dsh','x')]) assert.throws(()=>sharedPlace(bad,{env,home}),/LOCATION/)
  for (const bad of ['',base,join(base,'desktop-1'),'desktop-'+'a'.repeat(16)]) assert.throws(()=>checkedStore(bad),/DSH_STORE/)
  assert.equal(checkedStore(place.directory),place.directory)
})

test('shared store: a half-made or damaged store is reported, never replaced or deleted',async t=>{
  const world=shell(t)
  mkdirSync(world.store,{recursive:true})
  writeFileSync(join(world.store,'f.sqlite'),'half')
  const chat=world.session()
  for (let i=0;i<2;i++) {
    chat.command()
    assert.deepEqual(chat.names(),[])
  }
  assert.deepEqual(world.log,['Soul World: store not opened: ISOLATE'])
  assert.deepEqual(readdirSync(world.store),['f.sqlite'])
  assert.deepEqual(readdirSync(world.config.dataDir),[storeName(world.identity)])
})

test('shared store: four processes that start at once and keep writing lose nothing',{timeout:120000},async t=>{
  const root=mkdtempSync(join(tmpdir(),'shared-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  const identity='a'.repeat(64), directory=join(root,storeName(identity))
  const script=fileURLToPath(new URL('./fixtures/shared-writer.mjs',import.meta.url))
  const run=side=>new Promise((yes,no)=>{
    const child=spawn(process.execPath,[script,directory,identity,side,'3','8'],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    let out='', err=''
    child.stdout.on('data',s=>{out+=s})
    child.stderr.on('data',s=>{err+=s})
    child.on('error',no)
    child.on('close',()=>yes({out:out.split('\n').filter(Boolean),err}))
  })
  const all=await Promise.all(['desktop','discord','desktop','discord'].map(run))
  assert.deepEqual(all.map(r=>r.out.at(-1)),['OK','OK','OK','OK'],JSON.stringify(all.map(r=>[r.out.at(-1),r.err.slice(-300)])))
  assert.equal(rows(directory,'p5-dsh-memory').length,4*3*8)
  // Each moment was given out exactly once.
  const claims=all.flatMap(r=>r.out.filter(l=>l.startsWith('CLAIM')))
  assert.equal(claims.length,3*8)
  assert.equal(new Set(claims).size,3*8)
  assert.deepEqual(readdirSync(root),[storeName(identity)])
  openDesktopJournal(directory,false,identity).close()
})
