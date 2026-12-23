// The page 「心世界」 as the owner meets it, in the complete installed Desktop
// 0.3.0-rc.4 with a throw-away profile and three invented weeks in the store.
// Looks at every tab with mouse and keyboard, and at what looking leaves behind.
// Synthetic text and painted pictures, no network, no real window.
//   node scripts/dashboard-test.mjs [--artifact] [--pictures <folder>]
import {DatabaseSync} from 'node:sqlite'
import {existsSync,mkdirSync,mkdtempSync,readdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {weeks} from '../test/fixtures/weeks-lab.mjs'
import {profileIdentity,storeName} from '../src/native/store.js'
import {pack,artifact} from './desktop-pack.mjs'
import {browser,desktop,home,install,missing,model} from './page-host.mjs'

const data=dirname(artifact)
const log=label=>console.log('SW068 '+label)
let stage='START'
function check(ok,label) {if (!ok) {stage=label;throw Error('CHECK')}}
const at=process.argv.indexOf('--pictures'), pictures=at>0 && process.argv[at+1]

mkdirSync(data,{recursive:true})
if (missing()) {
  log('MISSING '+missing())
  process.exit(3)
}
const root=mkdtempSync(join(data,'sw68-'))
let host,window,mind
try {
  const release=process.argv.includes('--artifact') ? artifact : join(root,'dsh-soul-world-test.tgz')
  if (release!==artifact) pack(release)
  mind=await model(()=>'好。')
  const place=home(root,mind.url)
  writeFileSync(place.patch,place.row)
  host=await desktop(place)
  log('HOST')

  window=await browser(join(root,'edge'),1280,900)
  const world=`document.querySelector('.soulw-world')`, text=`${world}?.innerText ?? ''`
  const button=(name,inside=world)=>`[...(${inside}).querySelectorAll('button')].find(b=>b.innerText.trim()===${JSON.stringify(name)} && b.getClientRects().length && !b.disabled)`
  const tab=name=>`[...document.querySelectorAll('.soulw-tabs [role=tab]')].find(b=>b.innerText.trim()===${JSON.stringify(name)})`
  const card=name=>`[...document.querySelectorAll('.soulw-tile')].find(c=>c.querySelector('h2').innerText===${JSON.stringify(name)})`
  const shows=part=>window.until(`(${text}).includes(${JSON.stringify(part)})`)
  const lines=()=>window.run(`[...document.querySelectorAll('.soulw-stack .soulw-note')].map(n=>n.innerText.replace(/\\s+/g,' ').trim())`)
  const still=()=>window.until(`!document.querySelector('.soulw-panel[data-late]') && document.querySelector('.soulw-panel').getAttribute('aria-busy')==='false'`)
  const picture=async n=>{if (pictures) {await window.rest(300);await window.picture(join(pictures,n+'.png'))}}
  const open=async name=>{await window.click(tab(name));await still()}

  stage='INSTALL'
  await window.open(host)
  await install(window,release)
  const entry=`[...document.querySelectorAll('nav button')].find(b=>b.innerText.trim()==='心世界' && b.getClientRects().length)`
  await window.until(`!!${entry}`,20000)
  log('INSTALLED')

  // Nobody has talked yet. Looking does not make a store.
  stage='EMPTY'
  const folder=join(place.env.LOCALAPPDATA,'DSH-Soul-World')
  await window.press(entry,`(${text}).includes('还没有近况')`)
  for (const [name,part] of [['记忆','还没有记录'],['生活','还没有日记'],['图片','还没有图片'],['概览','默认位置还没有记忆库']]) {
    await open(name)
    await shows(part)
  }
  check(!existsSync(folder),'NOTHING_MADE')
  await picture('1-empty')
  log('EMPTY')

  stage='FILL'
  const identity=profileIdentity(realpathSync.native(place.project)), store=join(folder,storeName(identity)), env=join(root,'画','.env.local')
  mkdirSync(folder)
  mkdirSync(dirname(env))
  writeFileSync(env,'SEEDREAM_API_KEY=synthetic-key-000000\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028\n')
  // Beside its place first, as the store may not be met half filled.
  const draft=join(root,'draft',storeName(identity))
  mkdirSync(dirname(draft))
  const {files}=await weeks({store:draft,identity,now:Date.now(),settings:dirname(env)})
  renameSync(draft,store)
  const state=()=>['f.sqlite','main.sqlite'].map((file,i)=>{
    const db=new DatabaseSync(join(store,file),{readOnly:true})
    try {return JSON.stringify(db.prepare(i ? 'SELECT count(*) AS n, max(id) AS last FROM p2_items' : 'SELECT count(*) AS n FROM receipts').get())} finally {db.close()}
  }).join()+readdirSync(join(store,'media')).join()
  const before=state()

  stage='PRESENT'
  await window.click(button('刷新'))
  await shows('在整理夏天拍的照片。')
  const being=await window.run(`${card('近况')}.innerText`)
  check(['快乐','窗台上的薄荷冒了新芽。','也记得那些小事','清晨散步','有一只总是站不稳'].every(s=>being.includes(s)),'BEING')
  await window.until(`${card('近况')}.querySelector('img')?.naturalWidth===320`)
  check(/关着/.test(await window.run(`${card('自己的时间')}.innerText`)) && /没有设置/.test(await window.run(`${card('画图')}.innerText`)),'OFF')
  const kept=await window.run(`${card('记忆库')}.innerText`)
  check(kept.includes(store) && /默认位置/.test(kept) && /39/.test(kept),'STORE')
  log('PRESENT')

  // The settings in the last tab are the settings page itself.
  stage='SETTINGS'
  await open('设置')
  const field=key=>`document.querySelector('[data-field=${key}]')`
  await window.click(field('seedreamFile')+`.querySelector('input')`)
  await window.type(env)
  await window.key('Enter',13,{text:'\r'})
  await window.until(`${field('seedreamFile')}.textContent.includes('今天还能画 2 张')`)
  await window.click(field('autonomy')+`.querySelector('[role=switch]')`)
  await window.until(`${field('autonomy')}.textContent.includes('已保存')`)
  await picture('2-settings')
  await window.click(button('看近况、记忆和图片'))
  await shows('今天画了 1/3 张')
  const cards=await window.run(`['自己的时间','Discord 主动私信','画图','记忆库'].map(n=>[...document.querySelectorAll('.soulw-tile')].find(c=>c.querySelector('h2').innerText===n).innerText.replace(/\\s+/g,' '))`)
  check(/今天 0\/4 次/.test(cards[0]) && /下一次在/.test(cards[0]) && !/关着/.test(cards[0]),'OWN_TIME')
  check(/开着 今天主动发了 0\/15 条 勿扰 北京时间 22:00–08:00/.test(cards[1]) && /送到了/.test(cards[1]),'REACH')
  check(/没画成 1\/6 次，不占张数/.test(cards[2]) && /北京时间 00:00/.test(cards[2]) && /现在可以换/.test(cards[2]),'DRAWING')
  await picture('3-present')
  log('SETTINGS')

  stage='BROWSE'
  await window.click(`[...${card('记忆库')}.querySelectorAll('button')].find(b=>/^记忆 8$/.test(b.innerText.trim()))`)
  await shows('一共 8 条')
  await still()
  const all=await lines()
  check(all.length===8 && all.filter(l=>l.includes('旧书店周五关门早。')).map(l=>/在用/.test(l) ? 'now' : /后来又记过/.test(l) ? 'old' : '').join()==='now,old','NOW_AND_OLD')
  await window.click(`document.querySelector('.soulw-filters input[type=search]')`)
  await window.type('咖啡')
  await shows('找到 2 条')
  await still()
  const found=await lines()
  check(/改喝红茶/.test(found[0]) && /手冲咖啡/.test(found[1]) && /有后续/.test(found[1]) && !/有后续/.test(found[0]),'SEARCH')
  await picture('4-search')
  await window.click(button('清空条件'))
  await shows('一共 39 条')
  await window.click(button('旧的'))
  await window.until(`(n=>n.length>3 && n.every(e=>e.dataset.now==='false'))([...document.querySelectorAll('.soulw-stack .soulw-note')])`)
  await window.click(button('清空条件'))
  await shows('一共 39 条')
  // Two days of the calendar, in the time of this computer.
  const days=[4,3].map(n=>{const d=new Date(Date.now()-n*86400000);return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(v=>String(v).padStart(2,'0')).join('-')})
  await window.run(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for (const [i,value] of ${JSON.stringify(days)}.entries()) {const e=document.querySelectorAll('.soulw-dates input')[i];set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}))}})()`)
  await window.until(`!/一共 39 条/.test(${text}) && /一共 \\d+ 条/.test(${text})`)
  await still()
  const some=await lines()
  check(some.length>0 && some.length<10 && some.every(l=>!/手冲咖啡/.test(l)),'DATES')
  await window.click(button('清空条件'))
  await shows('一共 39 条')
  await picture('5-notes')
  check(await window.run(`document.querySelectorAll('.soulw-stack .soulw-note').length`)===30,'FIRST_PAGE')
  await window.click(button('再看 30 条'))
  await window.until(`document.querySelectorAll('.soulw-stack .soulw-note').length===39`)
  log('BROWSE')

  stage='DAYS'
  await open('生活')
  await shows('翻到一本讲纸船的旧书')
  const page=await window.run(text)
  check(['觉得对方愿意把事情听完','整理了一整天的旧照片','学会了折一种新的纸船','清晨散步','桂花茶','还在琢磨，2/3 天','example.com ↗','只看过摘要'].every(s=>page.includes(s)),'ALL_KINDS')
  check(await window.run(`[...document.querySelectorAll('.soulw-link')].map(a=>[a.href,a.target,a.rel].join(' ')).join('|')`)===
    'https://www.example.org/osmanthus _blank noreferrer noopener|https://www.example.com/rain _blank noreferrer noopener','LINKS')
  await picture('6-days')
  await window.run(`${world}.scrollTo(0,9999)`)
  await picture('7-days-below')
  // A button at the very end leads to the beginning of the other tab.
  await window.click(`${card('网上读到的')}.querySelector('header button')`)
  await shows('一共 2 条')
  check(await window.run(`${world}.scrollTop`)===0,'TOP')
  log('DAYS')

  stage='GALLERY'
  await open('图片')
  await window.until(`[...document.querySelectorAll('.soulw-gallery img')].filter(i=>i.naturalWidth===320).length===3`)
  const wall=await window.run(`[...document.querySelectorAll('.soulw-gallery li')].map(l=>l.innerText.replace(/\\s+/g,' '))`)
  check(/正在当头像/.test(wall[0]) && !/当/.test(wall[1]) && /当过头像/.test(wall[2]) && /没有画成.*IMAGE_TIMEOUT/.test(await window.run(text)),'STATES')
  await picture('8-pictures')
  await window.click(`document.querySelector('.soulw-gallery button')`)
  await window.until(`!!document.querySelector('[role=dialog] img')?.naturalWidth`)
  await picture('9-one')
  await window.key('Escape',27)
  await window.until(`!document.querySelector('[role=dialog] img')`)
  log('GALLERY')

  // Only the owner's window gets an answer, and only pictures out of that folder.
  stage='ROUTES'
  const ask=(path,cookie='dsh-desktop-session='+host.secret,init={})=>fetch(host.url+path,{...init,headers:{...init.headers,...(cookie && {cookie})}})
  const good='api/soul-world/picture?name='+files[0]
  const answer=await ask(good)
  check(answer.status===200 && answer.headers.get('content-type')==='image/png' && /no-store/.test(answer.headers.get('cache-control')) && /sandbox/.test(answer.headers.get('content-security-policy')),'PICTURE')
  check([401,403].includes((await ask(good,'')).status) && [401,403].includes((await ask('api/soul-world/view','',{method:'POST',body:'{"part":"present"}'})).status),'STRANGER')
  for (const name of ['..%2Fmain.sqlite','main.sqlite','..%2F..%2F..%2F%E7%94%BB%2F.env.local','C%3A%5CWindows%5Cwin.ini','','2026.png']) check((await ask('api/soul-world/picture?name='+name)).status===404,'OTHER_FILES')
  const whole=(await Promise.all(['present','browse','days','gallery'].map(part=>ask('api/soul-world/view',undefined,{method:'POST',body:JSON.stringify({part,most:300})}).then(r=>r.text())))).join()
  check(!/synthetic-key|SEEDREAM_API_KEY|\.env\.local/.test(whole),'NO_KEYS')
  log('ROUTES')

  stage='LOOKS'
  await window.theme('dark')
  await picture('10-pictures-dark')
  await open('概览')
  await picture('11-present-dark')
  await window.size(430,900)
  await window.rest(400)
  for (const name of ['概览','记忆','生活','图片']) {
    await open(name)
    check(await window.run(`[...document.querySelectorAll('.soulw-world *')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)`),'NARROW')
  }
  await open('概览')
  await picture('12-narrow')
  await window.size(1280,900)
  await window.theme('light')
  check(state()===before,'ONLY_LOOKED')
  check(!window.errors.length,'WINDOW_ERRORS')
  log('LOOKS')

  // From the settings window to the page, and away again with the plugin.
  stage='WAYS'
  await window.click(`[...document.querySelectorAll('nav button')].find(b=>b.innerText.trim()==='插件')`)
  await window.click(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Soul World · 心世界') && b.getClientRects().length)`)
  await window.click(`document.querySelector('button[aria-label="配置 Soul World · 心世界"]')`)
  await window.press(button('看近况、记忆和图片','document.body'),`(${text}).includes('在整理夏天拍的照片。')`)
  await host.call('pluginManager/setBundleEnabled',{name:'dsh-soul-world',enabled:false})
  await window.until(`!${entry} && !${world}`)
  await host.call('pluginManager/setBundleEnabled',{name:'dsh-soul-world',enabled:true})
  await window.press(entry,`(${text}).includes('在整理夏天拍的照片。')`)
  check(!window.errors.length,'WINDOW_ERRORS_LATER')
  log('WAYS')
  log('TRIED OUTSIDE '+place.tried())
  log('DONE')
} catch (error) {
  log('STOP '+stage+(error.message==='CHECK' ? '' : ' '+(/^[A-Z ]{2,20}$/.test(error.message) ? error.message : 'ERROR'))+(error.on ? ' FOR '+error.on : ''))
  log('SHOWS '+(await window?.shows().catch(()=>'') ?? ''))
  if (process.env.SW064_TRACE) console.error(error,await window?.run(`document.body.innerText.slice(0,2500)`).catch(()=>''),window?.errors)
  if (pictures && window) await window.picture(join(pictures,'stop.png')).catch(()=>{})
  process.exitCode=1
} finally {
  await window?.close().catch(()=>{})
  await host?.stop().catch(()=>{})
  mind?.close()
  if (realpathSync.native(root)!==root || dirname(root)!==data || !basename(root).startsWith('sw68-')) throw Error('CLEANUP')
  rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:250})
  log('CLEAN')
}
