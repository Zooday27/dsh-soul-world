// The settings page as the owner meets it, in the complete installed Desktop
// 0.3.0-rc.4 with a throw-away profile. Installs the package through the window,
// uses the page with mouse and keyboard, writes in the file by hand as well, and
// looks at what the model then gets. Synthetic text, no network, no real window.
//   node scripts/page-test.mjs [--artifact] [--pictures <folder>]
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {pack,artifact} from './desktop-pack.mjs'
import {browser,control,desktop,home,install,missing,model} from './page-host.mjs'

const data=dirname(artifact), title='Soul World · 心世界', name='dsh-soul-world'
const log=label=>console.log('SW064 '+label)
let stage='START'
function check(ok,label) {if (!ok) {stage=label;throw Error('CHECK')}}
const at=process.argv.indexOf('--pictures'), pictures=at>0 && process.argv[at+1]

mkdirSync(data,{recursive:true})
if (missing()) {
  log('MISSING '+missing())
  process.exit(3)
}
const root=mkdtempSync(join(data,'sw64-'))
let host,window,mind
try {
  const release=process.argv.includes('--artifact') ? artifact : join(root,'dsh-soul-world-test.tgz')
  if (release!==artifact) pack(release)
  // The two kinds of request that the model gets, and one deed in her own time.
  const has=(r,tool)=>r.tools?.some(t=>t.name===tool), used=r=>r.messages.some(m=>Array.isArray(m.content) && m.content.some(c=>c.type==='tool_use'))
  mind=await model(r=>has(r,'soul_life') && !has(r,'soul_remember') && !used(r) ? {name:'soul_life',args:{event:'给薄荷浇了水。'}} : '好。')
  const said=r=>[r.system ?? [],...r.messages.filter(m=>m.role==='system').map(m=>m.content)].flat().map(p=>typeof p==='string' ? p : p.text).join('\n')
  // DSH also has the model find a title for a chat. That request has no tools.
  const asked=text=>mind.requests.find(r=>r.tools?.length && JSON.stringify(r.messages).includes(text))
  const place=home(root,mind.url)
  writeFileSync(place.patch,place.row)
  host=await desktop(place)
  const settings=async()=>(await host.call('settings/describe')).value?.namespaces.find(n=>n.ns==='soulworld')
  const file=()=>readFileSync(place.patch,'utf8')
  log('HOST')

  window=await browser(join(root,'edge'))
  // The Plugins page behind has a button of the same name.
  const tab=`[...document.querySelectorAll('nav button')].find(b=>b.innerText.trim()===${JSON.stringify(title)})`
  const field=key=>`document.querySelector('[data-field=${key}]')`
  const lines=key=>window.run(`[...${field(key)}.querySelectorAll('.soulw-line')].map(l=>l.dataset.state+' '+l.textContent)`)
  const shows=(key,part)=>window.until(`${field(key)}?.textContent.includes(${JSON.stringify(part)})`)
  const lit=()=>window.run(`${field('autonomy')}.querySelector('[role=switch]').getAttribute('aria-checked')==='true'`)
  const flip=()=>window.click(field('autonomy')+`.querySelector('[role=switch]')`)
  const enter=()=>window.key('Enter',13,{text:'\r'})
  const picture=async n=>{if (pictures) {await window.rest(250);await window.picture(join(pictures,n+'.png'))}}
  async function type(key,text) {
    await window.click(field(key)+`.querySelector('input')`)
    await window.key('a',65,{modifiers:2})
    await window.type(text)
  }
  async function open() {
    await window.click(`[...document.querySelectorAll('button')].find(b=>/^(?:设置|更多)$/.test(b.innerText.trim()) && b.getBoundingClientRect().top>innerHeight*0.7)`)
    await window.rest(300)
    const entry=`[...document.querySelectorAll('button,[role=menuitem]')].find(b=>b.innerText.trim().startsWith('设置') && b.getClientRects().length)`
    if (!await window.run(`!!document.querySelector('[aria-current]') && /通用设置/.test(document.body.innerText)`)) await window.click(entry)
    await window.until(`/通用设置/.test(document.body.innerText)`)
  }

  stage='INSTALL'
  await window.open(host)
  await install(window,release)
  for (let i=0;i<100 && (await settings())?.autoGenerate!==false;i++) await window.rest(100)
  check((await settings())?.autoGenerate===false,'ONE_FORM')
  log('INSTALLED')

  // No reload and no restart in between.
  stage='PAGE'
  await open()
  check(!/soulworld/.test(file()),'CLEAN_FILE')
  await window.click(tab)
  await window.until(`!!${field('dataDir')}`)
  check((await window.run(`[...document.querySelectorAll('[data-field]')].map(e=>e.dataset.field).join()`))==='autonomy,personaFile,handoverDir,seedreamFile,dataDir','FIELDS')
  // The lines are asked for once the page stands.
  await shows('dataDir','默认位置还没有记忆库')
  check(!await lit(),'DEFAULTS')
  await picture('1-page')
  log('PAGE')

  stage='SWITCH'
  await flip()
  await shows('autonomy','还不会开始')
  check(await lit() && (await settings()).value.autonomy===true && /id: soulworld\s+name: dsh-soul-world\s+config:\s+autonomy: true/.test(file()),'STORED')
  await picture('2-switch')
  log('SWITCH')

  stage='PERSONA'
  const folder=join(root,'资料'), persona=join(folder,'人物说明.md')
  mkdirSync(folder)
  writeFileSync(persona,'合成人物：说话慢，喜欢雨天。')
  // As Explorer copies it, with quotation marks.
  await type('personaFile','"'+persona+'"')
  await shows('personaFile','改了还没存')
  await enter()
  await shows('personaFile','正在用，共 14 字。')
  await shows('autonomy','下一次在')
  check((await settings()).value.personaFile===persona && file().includes(persona),'PATH')
  await type('personaFile',join(folder,'没有.md'))
  await enter()
  await shows('personaFile','没有保存。找不到这个文件。原来的设置没有变。')
  check((await settings()).value.personaFile===persona,'KEPT')
  await picture('3-persona')
  await window.click(`[...${field('personaFile')}.querySelectorAll('button')].find(b=>b.innerText==='还原')`)
  await window.until(`${field('personaFile')}.querySelector('input').value.endsWith('人物说明.md')`)
  log('PERSONA')

  stage='OTHERS'
  const env=join(folder,'.env.local'), notes=join(folder,'背景')
  writeFileSync(env,'SEEDREAM_API_KEY=synthetic-key-000000\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028\n')
  mkdirSync(notes)
  writeFileSync(join(notes,'小笺.md'),'木铃的代号为青竹。')
  await type('seedreamFile',env)
  await window.click(`[...${field('seedreamFile')}.querySelectorAll('button')].find(b=>b.innerText==='保存')`)
  await shows('seedreamFile','今天还能画 3 张')
  await type('handoverDir',notes)
  await enter()
  await shows('handoverDir','读得到 1 个文件。')
  await type('dataDir',join(root,'别处'))
  await enter()
  await shows('dataDir','请新开一个会话再聊')
  const five={autonomy:true,personaFile:persona,handoverDir:notes,seedreamFile:env,dataDir:join(root,'别处')}, stored=await settings()
  check([stored.value,stored.user].every(v=>Object.keys(v).length===5 && Object.keys(five).every(k=>v[k]===five[k])),'ALL_FIVE')
  await picture('4-others')
  await window.click(`[...${field('dataDir')}.querySelectorAll('button')].find(b=>b.innerText==='清空')`)
  await shows('dataDir','改回默认位置了')
  check(!/dataDir/.test(file()) && !file().includes('synthetic-key'),'CLEARED')
  log('OTHERS')

  // The model gets what was set here. Another session shows that this Desktop
  // does offer its computer control, and her own time must not have it.
  stage='EFFECT'
  check(await place.ask('chat',{agentPreset:'soul-world',text:'你好呀'})==='DONE' && said(asked('你好呀'))==='合成人物：说话慢，喜欢雨天。','CHAT')
  check(await place.ask('chat',{agentPreset:'standard',text:'早上好'})==='DONE' && has(asked('早上好'),'cua_run_code') && has(asked('早上好'),'soul_recall'),'STANDARD')
  const visit=await place.ask('visit'), hour=(Date.now()/3600000+8)%24, night=visit==='REST'
  check(night ? hour<7.1 || hour>=23 : visit==='DONE' || visit==='QUIET','VISIT')
  if (!night) {
    const own=asked('这段时间是你自己的')
    check(own.tools.every(t=>t.name.startsWith('soul_')) && !has(own,'soul_remember') && said(own)==='合成人物：说话慢，喜欢雨天。','OWN_TOOLS')
    await window.run(`dispatchEvent(new Event('focus'))`)
    await shows('autonomy','今天已经有过 1 次')
  }
  log('EFFECT'+(night ? ' NIGHT' : ''))

  stage='BY_HAND'
  writeFileSync(place.patch,file().replace(/^ +autonomy: true\r?\n/m,''))
  await window.until(`${field('autonomy')}.querySelector('[role=switch]').getAttribute('aria-checked')==='false'`)
  // The very row that the owner is told to write, below everything else.
  const row='- id: soulworld\n  name: "dsh-soul-world"\n  config: { autonomy: true }\n'
  const whole=file()
  writeFileSync(place.patch,whole+row)
  await window.until(`${field('autonomy')}.querySelector('[role=switch]').getAttribute('aria-checked')==='true'`)
  check((await settings()).value.personaFile==='','LAST_ROW_COUNTS')
  await window.until(`${field('handoverDir')}.querySelector('input').value==='' && !${field('handoverDir')}.textContent.includes('已保存')`)
  // One step too far in, and the file cannot be read any more.
  writeFileSync(place.patch,whole+row.replace(/^/gm,'      '))
  await window.rest(1200)
  await flip()
  await shows('autonomy','写坏了，现在什么设置都存不进去')
  check(/第 \d+ 行附近/.test((await lines('autonomy')).join()) && await lit(),'WHERE')
  await picture('5-broken')
  writeFileSync(place.patch,whole)
  await window.until(`${field('personaFile')}.querySelector('input').value.endsWith('人物说明.md') && ${field('autonomy')}.querySelector('[role=switch]').getAttribute('aria-checked')==='false'`)
  await flip()
  await shows('autonomy','已保存，马上生效')
  log('BY HAND')

  stage='LOOKS'
  await window.theme('dark')
  await picture('6-dark')
  await window.theme('light')
  await window.size(420,820)
  await window.rest(300)
  check(await window.run(`(()=>{const p=document.querySelector('.soulw-page').getBoundingClientRect();return p.width>200 && p.right<=innerWidth+1 && [...document.querySelectorAll('.soulw-page *')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)})()`),'NARROW')
  await picture('7-narrow')
  await window.size(1280,860)
  log('LOOKS')

  stage='PLUGIN'
  await host.call('pluginManager/setBundleEnabled',{name,enabled:false})
  await window.until(`!${tab} && !document.querySelector('.soulw-page')`)
  await host.call('pluginManager/setBundleEnabled',{name,enabled:true})
  await window.press(tab,`!!${field('autonomy')}`)
  check(await lit(),'BACK_AS_BEFORE')
  await window.key('Escape',27)
  await window.click(control('插件'))
  await window.click(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes(${JSON.stringify(title)}) && b.getClientRects().length)`)
  await window.press(`document.querySelector('button[aria-label=${JSON.stringify('配置 '+title)}]')`,`!!${field('autonomy')}`)
  await picture('8-plugins')
  check(!window.errors.length,'WINDOW_ERRORS')
  log('PLUGIN')

  stage='RESTART'
  const before=JSON.stringify((await settings()).value)
  await window.close()
  window=null
  await host.stop()
  host=await desktop(place)
  check(JSON.stringify((await settings()).value)===before && before.includes('"autonomy":true') && before.includes('人物说明.md'),'SAME')
  await host.call('pluginManager/removeBundle',{name})
  check(!await settings() && /id: soulworld/.test(file()),'REMOVED')
  await host.stop()
  // The broken file at the next start, which is what the app's error window is about.
  writeFileSync(place.patch,whole+row.replace(/^/gm,'      '))
  host=null
  const refused=await desktop(place).then(h=>{host=h},error=>error)
  check(refused?.message==='FATAL' && /failed to parse/.test(refused.reason),'NEXT_START')
  log('RESTART')
  log('TRIED OUTSIDE '+place.tried())
  log('DONE')
} catch (error) {
  log('STOP '+stage+(error.message==='CHECK' ? '' : ' '+(/^[A-Z ]{2,20}$/.test(error.message) ? error.message : 'ERROR'))+(error.on ? ' FOR '+error.on : ''))
  log('SHOWS '+(await window?.shows().catch(()=>'') ?? ''))
  if (process.env.SW064_TRACE) console.error(error,await window?.run(`document.body.innerText.slice(0,1500)`).catch(()=>''),window?.errors)
  if (pictures && window) await window.picture(join(pictures,'stop.png')).catch(()=>{})
  process.exitCode=1
} finally {
  await window?.close().catch(()=>{})
  await host?.stop().catch(()=>{})
  mind?.close()
  if (realpathSync.native(root)!==root || dirname(root)!==data || !basename(root).startsWith('sw64-')) throw Error('CLEANUP')
  rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:250})
  log('CLEAN')
}
