import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync,spawnSync } from 'node:child_process'
import { existsSync,mkdirSync,mkdtempSync,rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname,join } from 'node:path'
import { artifact,pack,release } from '../scripts/desktop-pack.mjs'
import { missing } from '../scripts/page-host.mjs'
import { all,load,pageLab,words } from './fixtures/page-lab.mjs'

const manifest=JSON.parse(readFileSync('package.json','utf8'))
// The schema library belongs to DSH, so the entry's source is read instead.
const declared=[...readFileSync('src/desktop.js','utf8').matchAll(/^ {2}(\w+):z\./gm)].map(m=>m[1])
const keys=['autonomy','personaFile','handoverDir','seedreamFile','dataDir']

test('settings tab: it is there exactly while DSH runs the plugin, under its own name',async()=>{
  const asked=[], opened=[]
  let answer=async()=>{throw Error('OFFLINE')}
  const {made,half,settle}=load('settings.js',file=>{asked.push(file);return answer()})
  assert.equal(made.length,1)
  assert.equal(made[0].id,manifest.name)
  assert.deepEqual([...half.inject],['slots','remote','remote.settings','configForms'])
  const registered=[], removed=[]
  let watched, register
  half.apply({effect:run=>run(),remote:{settings:{}},get:name=>name==='layout' ? {selectPanel:id=>opened.push(id)} : undefined,
    configForms:{get:()=>({getSnapshot(){},subscribe(){}}),whileServed(names,run) {watched=names;register=run;return ()=>{}}},
    slots:{inject:(name,run)=>{run();return ()=>removed.push(name)},register:(options,component)=>registered.push({...options,component})}})
  // Nothing before DSH offers the plugin's settings.
  assert.deepEqual([...watched],['soulworld'])
  assert.equal(registered.length,0)
  const off=register()
  // The page in the main area and its row in the sidebar go by the same name.
  assert.deepEqual(registered.map(r=>[r.name,r.id ?? r.key,r.label?.()]),
    [['settings.section','soul-world','Soul World · 心世界'],['settings.section.icon','soul-world',undefined],
      ['main','soul-world',undefined],['sidebar.panellist','soul-world','心世界']])
  assert.ok(registered.every(r=>typeof r.component==='function'))
  off()
  assert.deepEqual(removed,['settings.section','settings.section.icon','main','sidebar.panellist'])
  assert.match(made[0].meta().stylesheets['src/client/settings.css'].text(),/^\s*\.soulw-page\{/)
  // Its file is asked for when it is opened, and once more when that failed.
  const Panel=registered[2].component
  assert.deepEqual(asked,[])
  const lost=await settle(Panel)
  assert.equal(words(lost),'这一页没有载入。再试一次')
  answer=async()=>({dashboardOf:({title})=>function Dashboard({more}) {return {type:'p',props:{children:title+more}}}})
  all(lost,n=>n.type==='Button')[0].props.onClick()
  assert.equal(words(await settle(Panel,{more:'！'})),'心世界！')
  assert.deepEqual(asked,['./client.dashboard.js','./client.dashboard.js'])
})

test('settings tab: from here to the page about the character, and out of the settings on the way',async()=>{
  const ways=[], f=pageLab({visit:()=>ways.push('page')})
  const to=async props=>all(await f.draw(props),n=>n.type==='Button' && words(n)==='看近况、记忆和图片')[0]?.props.onClick()
  await to({close:()=>ways.push('closed')})
  await to({})
  assert.deepEqual(ways,['page','closed','page'])
  // Not where the plugin itself stays idle.
  f.status=404
  await f.lab.heard.get('focus')()
  await to({})
  assert.equal(ways.length,3)
})

test('settings tab: every setting has a field, in words an owner can use, and no character is preset',async()=>{
  const f=pageLab(), tree=await f.draw()
  assert.deepEqual(all(tree,n=>n.props['data-field']).map(n=>n.props['data-field']),keys)
  assert.deepEqual([...keys].sort(),declared.sort())
  assert.equal((await f.toggle()).checked,false)
  for (const key of keys.slice(1)) {
    const input=await f.input(key)
    assert.equal(input.value,'')
    assert.match(input.placeholder,/^(?:例如 |留空)/)
    assert.equal(await f.button(key,'清空'),undefined)
    assert.equal((await f.button(key,'保存')).disabled,true)
    assert.deepEqual(await f.lines(key),[])
  }
  const page=words(tree)
  assert.doesNotMatch(page,/autonomy|personaFile|undefined|null|\[object/)
  assert.doesNotMatch(page,/她|他/)
})

test('settings tab: the switch is stored at once and says what holds it up',async()=>{
  const f=pageLab()
  f.look={autonomy:{state:'wait',text:'开着，但还不会开始。'}}
  await (await f.toggle()).onChange(true)
  assert.deepEqual(f.sent,[{op:'set',path:['autonomy'],value:true}])
  assert.equal((await f.toggle()).checked,true)
  assert.deepEqual(await f.lines('autonomy'),['saved 已保存，马上生效。','wait 开着，但还不会开始。'])
  await (await f.toggle()).onChange(false)
  // Off is the usual state and leaves nothing behind in the file.
  assert.deepEqual(f.sent.at(-1),{op:'unset',path:['autonomy']})
  assert.deepEqual(await f.lines('autonomy'),['saved 已保存，已经停下。记下的内容都还在。'])
})

test('settings tab: a path is checked, stored on Enter without its quotation marks, and can be cleared',async()=>{
  const f=pageLab()
  const good={state:'good',text:'正在用，共 9 字。'}
  await f.type('personaFile','  "D:\\资料\\人物.md" ')
  assert.deepEqual(await f.lines('personaFile'),['wait 改了还没存。点「保存」或按回车。'])
  assert.equal((await f.button('personaFile','保存')).disabled,false)
  f.check={personaFile:good};f.look={personaFile:good}
  await f.enter('personaFile')
  assert.deepEqual(f.asked.filter(Boolean),[{personaFile:'D:\\资料\\人物.md'}])
  assert.deepEqual(f.sent,[{op:'set',path:['personaFile'],value:'D:\\资料\\人物.md'}])
  assert.equal((await f.input('personaFile')).value,'D:\\资料\\人物.md')
  assert.deepEqual(await f.lines('personaFile'),['saved 已保存。下一条消息起生效，不用重启，也不用新开会话。','good 正在用，共 9 字。'])
  f.look={}
  ;(await f.button('personaFile','清空')).onClick()
  await f.draw()
  assert.deepEqual(f.sent.at(-1),{op:'unset',path:['personaFile']})
  assert.deepEqual([(await f.input('personaFile')).value,...await f.lines('personaFile')],['','saved 已保存。下一条消息起改用中性设定。'])
  for (const [typed,meant] of [['“D:\\a.md”','D:\\a.md'],["'D:\\a.md'",'D:\\a.md'],['D:\\我 的\\a.md ','D:\\我 的\\a.md'],['""',''],['"','"']])
    assert.equal(f.lab.half.tidy(typed),meant)
})

test('settings tab: what cannot be used is not stored, and the old value stays in force',async()=>{
  const f=pageLab({value:{dataDir:'D:\\库'}})
  f.look={dataDir:{state:'good',text:'正在用这里的记忆库。'}}
  f.check={dataDir:{state:'bad',text:'要填文件夹的完整路径。'}}
  await f.type('dataDir','相对')
  await f.enter('dataDir')
  assert.deepEqual(f.sent,[])
  assert.deepEqual(await f.lines('dataDir'),['bad 没有保存。要填文件夹的完整路径。原来的设置没有变。'])
  assert.equal((await f.input('dataDir')).value,'相对')
  ;(await f.button('dataDir','还原')).onClick()
  assert.equal((await f.input('dataDir')).value,'D:\\库')
  assert.deepEqual(await f.lines('dataDir'),['good 正在用这里的记忆库。'])
  // One that has gone bad since is shown as such.
  const g=pageLab({value:{personaFile:'D:\\没了.md'},look:{personaFile:{state:'bad',text:'找不到这个文件。'}}})
  assert.deepEqual(await g.lines('personaFile'),['bad 用不了。找不到这个文件。'])
  // Without an answer to the question the owner's word counts.
  g.status=503
  await g.type('personaFile','D:\\新.md')
  await g.enter('personaFile')
  assert.deepEqual(g.sent,[{op:'set',path:['personaFile'],value:'D:\\新.md'}])
})

test('settings tab: a refused change says why, above all when the file was broken by hand',async()=>{
  let answer={ok:true}
  const f=pageLab({accept:()=>false,describe:async()=>answer})
  await (await f.toggle()).onChange(true)
  assert.match((await f.lines('autonomy'))[0],/^bad 没有保存，DSH 没有接受这次修改/)
  assert.equal((await f.toggle()).checked,false)
  answer={ok:false,error:{message:'dsh: failed to parse overlay D:\\x\\cordis.patch.yml: YAMLParseError: Invalid escape sequence \\p at line 12, column 27:\n\n secret'}}
  await (await f.toggle()).onChange(true)
  assert.deepEqual(await f.lines('autonomy'),['bad 没有保存。DSH 的配置文件第 12 行附近写坏了，现在什么设置都存不进去，重开 DSH 也会启动失败。请点 DSH 设置右上角的「打开配置文件」，改好或删掉那几行，再回来保存。'])
  answer={ok:false,error:{message:'dsh: overlay D:\\x\\cordis.patch.yml must be a top-level YAML array of loader patch entries'}}
  await (await f.toggle()).onChange(true)
  assert.match((await f.lines('autonomy'))[0],/配置文件写坏了/)
  f.accept=()=>{throw Error('NETWORK')}
  await (await f.toggle()).onChange(true)
  assert.deepEqual(await f.lines('autonomy'),['bad 没有保存，和 DSH 后台的连接断了。请稍后再试。'])
})

test('settings tab: a change made elsewhere shows up, but never over something half typed',async()=>{
  const f=pageLab({value:{personaFile:'D:\\一.md'}})
  await f.draw()
  f.change({value:{personaFile:'D:\\二.md',autonomy:true}})
  assert.equal((await f.input('personaFile')).value,'D:\\二.md')
  assert.equal((await f.toggle()).checked,true)
  await f.type('personaFile','D:\\正在打')
  f.change({value:{personaFile:'D:\\三.md'}})
  assert.equal((await f.input('personaFile')).value,'D:\\正在打')
  // Then what was said about storing the old value is over as well.
  await (await f.toggle()).onChange(false)
  assert.equal((await f.lines('autonomy')).length,1)
  f.change({value:{autonomy:true}})
  assert.deepEqual(await f.lines('autonomy'),[])
  await f.type('dataDir','D:\\库')
  await f.enter('dataDir')
  assert.match((await f.lines('dataDir'))[0],/^saved 已保存。/)
  f.change({value:{dataDir:''}})
  assert.deepEqual([(await f.input('dataDir')).value,...await f.lines('dataDir')],[''])
  // Back in the window after an edit in another program, the lines are asked for again.
  const before=f.asked.length
  f.look={personaFile:{state:'good',text:'正在用，共 1 字。'}}
  await f.lab.heard.get('focus')()
  assert.ok(f.asked.length>before)
})

test('settings tab: read-only settings, a stopped plugin and a window that is not Desktop',async()=>{
  const f=pageLab({writable:false})
  const locked=async lab=>[(await lab.toggle()).disabled,(await lab.input('personaFile')).disabled,(await lab.button('personaFile','保存')).disabled]
  assert.deepEqual(await locked(f),[true,true,true])
  assert.match(words(await f.draw()),/只读/)
  // The route is missing where the plugin itself stays idle.
  const other=pageLab({status:404})
  assert.deepEqual(await locked(other),[true,true,true])
  assert.match(words(await other.draw()),/只在 DSH 桌面版里运行/)
  // It was only being restarted.
  other.status=200
  await other.lab.heard.get('focus')()
  assert.deepEqual(await locked(other),[false,false,true])
  // No connection takes away the lines, not the page.
  const lost=pageLab({status:'gone'})
  assert.deepEqual(await locked(lost),[false,false,true])
  f.change({status:'unavailable'})
  assert.equal(words(await f.draw()),'心世界现在没有运行。请在「插件」里打开它。')
})

test('settings tab: the package hands DSH the page, the source folder does not',{skip:process.platform!=='win32'},t=>{
  // The Phase 1 runtime on 0.2.2-rc.5 mounts files of the source folder by path.
  // Its web part would take each of them for a source of the page.
  assert.equal(manifest.dsh.client,undefined)
  assert.equal(manifest.exports,undefined)
  assert.deepEqual(release.dsh,{bundle:manifest.dsh.bundle,client:{platform:'web',inject:['@deepseek-ai/dsh-client-ui-settings']}})
  mkdirSync(dirname(artifact),{recursive:true})
  const box=mkdtempSync(join(dirname(artifact),'sw-pack-')), home=join(box,'node_modules',manifest.name)
  t.after(()=>rmSync(box,{recursive:true,maxRetries:4}))
  pack(join(box,'it.tgz'))
  mkdirSync(home,{recursive:true})
  execFileSync(join(process.env.SystemRoot,'System32','tar.exe'),['-xzf',join(box,'it.tgz'),'-C',home,'--strip-components','1'],{windowsHide:true})
  assert.deepEqual(JSON.parse(readFileSync(join(home,'package.json'),'utf8')),release)
  // DSH looks for the second file of the pages beside the first one.
  assert.ok(existsSync(join(home,'src/client/client.dashboard.js')))
  // As the host and its preset ask for them.
  const find=createRequire(join(box,'index.js')).resolve
  for (const [name,file] of [['','src/desktop.js'],['/client','src/client/settings.js'],['/src/native/chat.js'],['/package.json'],['/locale/zh.json'],['/icon.svg'],['/cordis.patch.yml']])
    assert.equal(find(manifest.name+name),join(home,file ?? name.slice(1)))
})

test('settings tab: the complete installed Desktop, with mouse, keyboard, hand-made edits and a restart',{
  timeout:240000,skip:process.platform!=='win32' || !!missing()
},()=>{
  const run=spawnSync(process.execPath,['scripts/page-test.mjs'],{timeout:230000,encoding:'utf8',windowsHide:true})
  assert.equal(run.status,0,run.stdout)
  for (const stage of ['HOST','INSTALLED','PAGE','SWITCH','PERSONA','OTHERS','EFFECT','BY HAND','LOOKS','PLUGIN','RESTART','DONE','CLEAN'])
    assert.ok(run.stdout.includes('SW064 '+stage),stage)
})
