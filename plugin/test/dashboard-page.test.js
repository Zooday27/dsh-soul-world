import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { missing } from '../scripts/page-host.mjs'
import { shell } from './fixtures/desktop-shell.mjs'
import { clock } from './fixtures/own-lab.mjs'
import { all,load,words } from './fixtures/page-lab.mjs'
import { weeks } from './fixtures/weeks-lab.mjs'

const hour=3600000, minute=60000
// The page with the answers of the real plugin behind it, or with one made up here.
async function page(t,{at=clock(16),filled=true,answer}={}) {
  t.mock.timers.enable({apis:['Date'],now:at})
  const world=shell(t,undefined,'owner',{services:{agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})}}}), own=join(world.root,'画')
  mkdirSync(own)
  writeFileSync(join(own,'.env.local'),'SEEDREAM_API_KEY=synthetic-key-000000\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028')
  if (filled) {
    mkdirSync(world.config.dataDir)
    await weeks({store:world.store,identity:world.identity,now:at,settings:own})
    Object.assign(world.config,{seedreamFile:join(own,'.env.local'),autonomy:true})
  }
  const host=world.page(), ui=load('client.dashboard.js'), asked=[]
  const f={world,ui,asked,answer,async ask(wanted) {
    asked.push(JSON.parse(JSON.stringify(wanted)))
    return f.answer ? f.answer(wanted) : host.send(JSON.stringify(wanted))
  }}
  const Page=ui.half.dashboardOf({title:'心世界',ask:f.ask,picture:name=>'pic:'+name})
  const props={renderFactorySlot:(...args)=>{f.slot=args;return {type:'settings-page',props:{}}}}
  return Object.assign(f,{
    draw:()=>ui.settle(Page,props),
    async text() {return words(await f.draw())},
    async find(type,text) {return all(await f.draw(),n=>n.type===type && (text===undefined || words(n)===text))},
    async press(type,text) {
      const [found]=await f.find(type,text)
      assert.ok(found,text)
      found.props.onClick()
      return f.draw()
    },
    async tab(name) {
      const [tabs]=await f.find('SegmentedTabs')
      tabs.props.onChange(tabs.props.items.find(i=>i.label===name).value)
      return f.draw()
    },
    // Everything that the page wanted to do a little later.
    async wait(most) {
      for (const [id,{run,wait}] of [...ui.timers]) if (wait<=most) {ui.timers.delete(id);await run()}
      return f.draw()
    }})
}
const card=(tree,name)=>all(tree,n=>n.props.className==='soulw-tile').find(c=>words(all(c,n=>n.type==='h2')[0])===name)
const tag=node=>all(node,n=>n.type==='Tag').map(n=>[n.props.tone,words(n)])[0]
const notes=tree=>all(tree,n=>n.props.className==='soulw-note')

test('dashboard page: a file of the same package, and every class that it uses is dressed',()=>{
  const {made,half}=load('client.dashboard.js'), css=made[0].meta().stylesheets['src/client/dashboard.css'].text()
  assert.deepEqual([made.length,made[0].id,made[0].chunk],[1,'dsh-soul-world','client.dashboard.js'])
  assert.equal(typeof half.dashboardOf,'function')
  const source=readFileSync('src/client/client.dashboard.js','utf8').split('},meta:')[0]
  const styles=css+readFileSync('src/client/settings.js','utf8')
  for (const [,names] of source.matchAll(/className:'([^']+)'/g)) for (const name of names.split(' ')) assert.match(styles,new RegExp('\\.'+name+'(?![\\w-])'),name)
  // Colours come from the theme of DSH alone, so the page follows light and dark.
  assert.doesNotMatch(css,/#[0-9a-f]{3,8}\b|rgba?\(/i)
})

test('dashboard page: the overview says how she is and what is left of the day',async t=>{
  const f=await page(t), tree=await f.draw(), whole=words(tree)
  assert.deepEqual(f.asked,[{part:'present'}])
  assert.match(words(card(tree,'近况')),/在做在整理夏天拍的照片。 今天 .*心情快乐 窗台上的薄荷冒了新芽。.*好奇 想知道桂花糕要蒸多久。.*关系觉得对方愿意把事情听完.*养成的清晨散步最近的日记翻到一本讲纸船的旧书/)
  assert.equal(all(tree,n=>n.type==='img')[0].props.src,'pic:'+'2026-12-20-c4581e.png')
  const own=card(tree,'自己的时间')
  assert.deepEqual(tag(own),['success','开着'])
  assert.match(words(own),/今天 0\/4 次/)
  assert.deepEqual(all(own,n=>n.type==='li').map(n=>words(n)),['上午 · 过日子09:30–12:00过去了','下午 · 上网看看14:00–17:30接下来','傍晚 · 过日子18:30–20:30还没到','夜里 · 写日记21:30–23:00还没到'])
  const dm=card(tree,'Discord 主动私信'), draw=card(tree,'画图'), store=card(tree,'记忆库')
  assert.deepEqual([tag(dm),tag(draw),tag(store)],[['success','开着'],['success','可以画'],['success','正常']])
  assert.match(words(dm),/今天主动发了 0\/15 条勿扰北京时间 22:00–08:00上一条12月17日 .*，送到了/)
  assert.match(words(draw),/今天画了 1\/3 张没画成1\/6 次，不占张数重新算北京时间 00:00.*换头像现在可以换，在 Discord 里/)
  assert.ok(words(store).includes(f.world.store) && /一共 39 条.*自己选的文件夹.*桌面版今天 .*聊过.*Discord12月18日 .*聊过.*聊天记录4 句/.test(words(store)))
  const [meter]=all(draw,n=>n.props.role==='meter')
  assert.deepEqual([meter.props['aria-valuenow'],meter.props['aria-valuemax'],meter.props['data-full']],[1,3,undefined])
  assert.doesNotMatch(whole,/她|他|undefined|null|NaN|\[object/)
})

test('dashboard page: a switch that is off, a silence, a full day and broken settings are named',async t=>{
  const f=await page(t), tagOf=async name=>tag(card(await f.draw(),name))
  const change=async(edit)=>{
    f.answer=async wanted=>{const v=await (await f.world.page().send(JSON.stringify(wanted))).json();edit(v);return Response.json(v)}
    await f.press('Button','刷新')
  }
  await change(v=>{v.on=false;v.lines.autonomy=null;v.next=null})
  assert.deepEqual(await tagOf('自己的时间'),['outline','关着'])
  assert.match(words(card(await f.draw(),'自己的时间')),/打开后，角色每天最多有四次自己的时间。/)
  await change(v=>{v.muted=true;v.next=null;v.reach.on=false})
  assert.deepEqual([await tagOf('自己的时间'),await tagOf('Discord 主动私信')],[['warning','先停着'],['outline','已静音']])
  await change(v=>{v.lines.autonomy={state:'wait',text:'开着，但还不会开始。'};v.reach=null})
  assert.deepEqual([await tagOf('自己的时间'),await tagOf('Discord 主动私信')],[['warning','还没开始'],['outline','没开过']])
  await change(v=>{v.drawing={cap:3,used:3,failed:0,remaining:0};v.change=v.at+hour})
  assert.deepEqual(await tagOf('画图'),['warning','今天画完了'])
  assert.match(words(card(await f.draw(),'画图')),/换头像今天 .* 以后可以换/)
  assert.equal(all(card(await f.draw(),'画图'),n=>n.props.role==='meter')[0].props['data-full'],true)
  for (const [drawing,mark] of [['SETUP',['danger','设置有问题']],[null,['outline','没有设置']],[{cap:3,used:0,failed:6,remaining:0,halted:true},['warning','今天先停']]]) {
    await change(v=>{v.drawing=drawing})
    assert.deepEqual(await tagOf('画图'),mark)
  }
  // A store that does not open takes away what lies in it, and nothing else.
  await change(v=>{for (const k of ['state','feelings','slots','count','reach','change','next']) delete v[k];v.trouble='ISOLATE';v.lines.dataDir={state:'bad',text:'记忆库在这里，但是打不开（ISOLATE）。'}})
  const tree=await f.draw()
  assert.ok(card(tree,'记忆库打不开') && !card(tree,'近况') && card(tree,'画图'))
  assert.deepEqual(tag(card(tree,'记忆库')),['danger','打不开'])
})

test('dashboard page: before the first chat every tab says what will come',async t=>{
  const f=await page(t,{filled:false})
  assert.match(await f.text(),/还没有近况。聊过几次以后/)
  assert.match(await f.text(),/默认位置|自己选的文件夹/)
  for (const [name,text] of [['记忆',/还没有记录。聊天时/],['生活',/还没有日记。.*还没有记下心情。.*还没有记下生活里的事。.*还没有养成什么。.*还没有读到什么。/],['图片',/还没有图片。/]])
    assert.match(words(await f.tab(name)),text)
})

test('dashboard page: notes in use and old ones look different, a later one is pointed to',async t=>{
  const f=await page(t), tree=await f.tab('记忆')
  assert.deepEqual(f.asked.at(-1),{part:'browse',query:'',state:'',most:30,kinds:[]})
  assert.match(words(tree),/一共 39 条，新的在前面。/)
  assert.equal(notes(tree).length,30)
  const shops=notes(tree).filter(n=>words(n).includes('旧书店周五关门早。'))
  assert.deepEqual(shops.map(n=>[n.props['data-now'],tag(n)]),[[true,['success','在用']],[false,['neutral','后来又记过']]])
  const more=notes(await f.press('Button','再看 30 条'))
  assert.equal(more.length,39)
  assert.equal(f.asked.at(-1).most,60)
  assert.match(words(more.find(n=>words(n).includes('手冲咖啡'))),/在用有后续.*又记了相关的一条，说法不同时以那条为准。/)
  assert.equal((await f.find('Button','再看 30 条')).length,0)
})

test('dashboard page: words are looked up when the typing pauses, every other choice at once',async t=>{
  const f=await page(t)
  await f.tab('记忆')
  const type=async text=>{(await f.find('Input'))[0].props.onChange({target:{value:text}});return f.draw()}, before=f.asked.length
  for (const text of ['咖','咖啡']) await type(text)
  assert.equal(f.asked.length,before)
  assert.match(words(await f.wait(300)),/找到 2 条，最对得上的在前面。/)
  assert.deepEqual(f.asked.slice(before).map(a=>a.query),['咖啡'])
  await f.press('Pill','心情')
  assert.deepEqual([f.asked.at(-1).query,f.asked.at(-1).kinds],['咖啡',['feeling']])
  assert.match(await f.text(),/没有找到。换个词，或者放宽条件。/)
  // What was typed counts as well when something else is chosen meanwhile.
  await type('红茶')
  await f.press('Pill','全部')
  assert.deepEqual([f.asked.at(-1).query,f.asked.at(-1).kinds],['红茶',[]])
  const dates=(await f.find('input')).filter(n=>n.props.type==='date')
  dates[0].props.onChange({target:{value:'2026-12-18'}})
  await f.draw()
  ;(await f.find('input')).filter(n=>n.props.type==='date')[1].props.onChange({target:{value:'2026-12-19'}})
  await f.draw()
  const {from,to}=f.asked.at(-1)
  assert.deepEqual([from,to],[new Date(2026,11,18).getTime(),new Date(2026,11,20).getTime()])
  await f.press('Button','清空条件')
  assert.deepEqual(f.asked.at(-1),{part:'browse',query:'',state:'',most:30,kinds:[]})
  assert.equal((await f.find('Button','清空条件')).length,0)
  // A year that is still being typed is no date yet.
  const {question}=f.ui.half
  assert.deepEqual(JSON.parse(JSON.stringify(question({text:'',group:'',state:'',from:'0002-01-01',to:'275761-01-01'},30))),{part:'browse',query:'',state:'',most:30,kinds:[]})
})

test('dashboard page: from a count and from her days to the full list, and to the settings',async t=>{
  const f=await page(t)
  await f.press('Pill','日记 2')
  assert.deepEqual(f.asked.at(-1).kinds,['diary'])
  const days=await f.tab('生活')
  assert.deepEqual(all(days,n=>n.type==='a').map(n=>[n.props.href,n.props.target,n.props.rel,words(n)]),
    [['https://www.example.org/osmanthus','_blank','noreferrer noopener','example.org ↗'],['https://www.example.com/rain','_blank','noreferrer noopener','example.com ↗']])
  assert.match(words(card(days,'心情和关系')),/快乐.*还在.*现在的看法.*疲惫.*已经过去.*以前的看法/)
  assert.match(words(card(days,'喜好和习惯')),/习惯「清晨散步」.*偏好「桂花茶」 香味很淡/)
  // Every such button leads to as many notes as it says.
  for (const [name,kinds] of [['看全部 2 条',['diary']],['看心情 4 条',['feeling']],['看关系 2 条',['relationship']],['看全部 8 条',['event','routine']],['看全部 6 条',['trait','lean']]]) {
    await f.tab('生活')
    const list=notes(await f.press('Button',name))
    assert.deepEqual([f.asked.at(-1).kinds,list.length],[kinds,Number(/\d+/.exec(name)[0])])
  }
  await f.tab('概览')
  await f.press('Button','去设置')
  // The settings page itself, by the way in which DSH shows it anywhere else.
  const [name,{id,close}]=f.slot, count=f.asked.length
  assert.deepEqual([name,id],['settings.section.view','soul-world'])
  assert.equal((await f.find('settings-page')).length,1)
  assert.equal(f.asked.length,count)
  close()
  assert.ok(card(await f.draw(),'近况'))
})

test('dashboard page: pictures open large, a lost one says so, and the last tries are listed',async t=>{
  const f=await page(t), tree=await f.tab('图片')
  assert.equal(f.asked.at(-1).most,24)
  const wall=node=>all(node,n=>n.props.className==='soulw-gallery').flatMap(n=>n.props.children)
  assert.deepEqual(wall(tree).map(n=>tag(n) ?? null),[['success','正在当头像'],null,['neutral','当过头像']])
  assert.deepEqual(all(tree,n=>n.type==='img').map(n=>[n.props.src,n.props.loading]),['2026-12-20-c4581e','2026-12-17-7b20de','2026-12-13-1f3a9c'].map(n=>['pic:'+n+'.png','lazy']))
  assert.match(words(card(tree,'最近几次画图')),/画好一张。.*没有画成：连上了，等了 120 秒/)
  all(tree,n=>n.type==='button' && n.props['aria-label']?.startsWith('放大'))[1].props.onClick()
  const [large]=await f.find('ImageLightbox')
  assert.equal(large.props.src,'pic:2026-12-17-7b20de.png')
  large.props.onClose()
  assert.equal((await f.find('ImageLightbox')).length,0)
  all(await f.draw(),n=>n.type==='img')[0].props.onError()
  assert.match(words(wall(await f.draw())[0]),/^图片读不出来/)
  f.answer=async()=>Response.json({at:clock(16),total:1,tries:[],pictures:[{name:'x.png',at:clock(9),here:false}]})
  assert.match(words(wall(await f.press('Button','刷新'))[0]),/^文件不在了.*没有留下说明。/)
})

test('dashboard page: it looks again by itself, and a broken line does not take away what is there',async t=>{
  const f=await page(t)
  await f.draw()
  const count=()=>f.asked.length
  assert.equal(count(),1)
  await f.ui.heard.get('focus')()
  assert.equal(count(),2)
  const each=[...f.ui.timers.values()].find(w=>w.wait===minute)
  await each.run()
  assert.equal(count(),3)
  // Not while nobody can see it.
  f.ui.window.document.hidden=true
  await each.run()
  assert.equal(count(),3)
  f.answer=()=>{throw Error('NETWORK')}
  assert.match(words(await f.press('Button','刷新')),/连接断了，下面是刚才的内容。.*在整理夏天拍的照片。/)
  assert.match(words(await f.tab('记忆')),/连接断了，请稍后点「刷新」。/)
  f.answer=async()=>new Response(null,{status:500})
  assert.match(words(await f.press('Button','刷新')),/DSH 后台没有回答/)
  f.answer=async()=>new Response(null,{status:404})
  assert.match(words(await f.press('Button','刷新')),/只在 DSH 桌面版里运行/)
  f.answer=undefined
  const back=words(await f.press('Button','刷新'))
  assert.ok(/一共 39 条/.test(back) && !/断了|没有回答|只在/.test(back))
})

test('dashboard page: an answer that comes late does not replace a newer one',async t=>{
  const f=await page(t)
  await f.tab('记忆')
  const held=[]
  f.answer=wanted=>new Promise(go=>held.push(()=>go(Response.json({at:clock(16),total:1,matched:true,notes:[{id:1,kind:'memory',at:clock(9),text:'答案 '+(wanted.kinds[0] ?? 'all'),now:true,tag:'在用'}]}))))
  await f.press('Pill','记忆')
  await f.press('Pill','日记')
  held[1]()
  assert.match(await f.text(),/答案 diary/)
  held[0]()
  assert.match(await f.text(),/答案 diary/)
})

test('dashboard page: a long text shows its beginning, a hidden one only that it is there',async t=>{
  const long='雨声'.repeat(100), f=await page(t)
  f.answer=async({part})=>new Response(part==='browse' ? JSON.stringify({at:clock(16),total:3,matched:true,notes:[{id:3,kind:'diary',at:clock(9),text:long,day:'2026-12-21',now:true,tag:''},
    {id:2,kind:'memory',at:clock(8),text:'',veiled:true,now:true,tag:'在用'},{id:1,kind:'discovery',at:clock(7),text:'一条见闻。',now:true,tag:''}]}) : null,{status:part==='browse' ? 200 : 503})
  let list=notes(await f.tab('记忆'))
  assert.match(words(list[0]),/写的是 2026-12-21.*… 展开$/)
  assert.ok(!words(list[0]).includes(long))
  all(list[0],n=>n.type==='button')[0].props.onClick()
  list=notes(await f.draw())
  assert.ok(words(list[0]).includes(long+' 收起'))
  assert.match(words(list[1]),/这条里像是有密码或密钥，不在这里显示。/)
  assert.match(words(list[2]),/来源链接用不了。/)
})

test('dashboard page: the complete installed Desktop, every tab, and nothing left behind by looking',{
  timeout:240000,skip:process.platform!=='win32' || !!missing()
},()=>{
  const run=spawnSync(process.execPath,['scripts/dashboard-test.mjs'],{timeout:230000,encoding:'utf8',windowsHide:true})
  assert.equal(run.status,0,run.stdout)
  for (const stage of ['HOST','INSTALLED','EMPTY','PRESENT','SETTINGS','BROWSE','DAYS','GALLERY','ROUTES','LOOKS','WAYS','DONE','CLEAN'])
    assert.ok(run.stdout.includes('SW068 '+stage),stage)
})
