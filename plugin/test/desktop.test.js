import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync,mkdirSync,readdirSync,writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { localDirectory } from '../src/native/desktop.js'
import { sandbox,shell } from './fixtures/desktop-shell.mjs'
import {desktopApp} from '../scripts/desktop-app.mjs'

test('desktop: paths must be explicit, local and outside host data',t=>{
  const {root,profileContext:p}=shell(t)
  for (const target of ['','relative',resolve(root,'..'),p.home,p.dir,join(p.home,'tmp'),join(root,'.dsh','dummy')])
    assert.throws(()=>localDirectory(target,p,true),/LOCATION/)
  assert.equal(existsSync(p.home),false)
  const safe=join(root,'separate')
  assert.equal(localDirectory(safe,p,true),safe)
})

test('desktop: registration is inert until local owner claims an ordinary UI turn',t=>{
  const {registry,session,config}=shell(t)
  assert.deepEqual(registry.getAll(),[])
  for(const [header,source,text] of [
    [{origin:'subagent'}], [{cwd:null}], [{},{principal:{kind:'remote'}}],
    [{},{kind:'schedule'}], [{},{kind:'retry'}], [{},{rpcId:undefined}],
    [{},{},'【禁云】合成文字'],[{},{},'/本地 合成文字'],
  ]){
    const a=session(header)
    a.command(text,source)
    assert.deepEqual(a.names(),[])
    assert.equal(a.facts(),'')
  }
  assert.ok(!existsSync(config.dataDir))
})

test('desktop: claims cannot share another agent, turn, mixed owner or disposed capability',async t=>{
  const s=shell(t)
  const a=s.session(),b=s.session()
  a.command()
  const saved=a.tool('remember')
  assert.ok(saved)
  const unavailable=async agent=>assert.deepEqual(JSON.parse(await saved.execute({text:'测试记录'},{agent})),{error:'unavailable'})
  await unavailable(b.agent)
  a.command('混合来信',{principal:{kind:'other'}},1)
  a.command('同一轮的主人',{},1)
  await unavailable(a.agent)
  a.command()
  a.agent.session.boundary.openTurnStartSeq=null
  await unavailable(a.agent)
  a.command()
  s.emit('status',{agent:a.agent,status:'idle'})
  await unavailable(a.agent)
  a.command()
  s.stop()
  await unavailable(a.agent)
  assert.equal(a.facts(),'')
})

test('desktop: only tool writes persist, with personal classification and no parallel chat transcript',async t=>{
  const box=sandbox(t)
  const a=shell(t,box), first=a.session()
  first.command('这条普通对话不能被复制到插件数据库')
  assert.equal(first.facts(),'')
  assert.equal(first.names().length,10)
  assert.deepEqual(await first.call('remember',{text:'银杏是小船的名字。'}),{saved:true})
  assert.deepEqual(await first.call('remember',{text:'[NO_CLOUD] 蓝夹子'}),{error:'not_saved',reason:'content'})
  assert.deepEqual(await first.call('life',{activity:'整理信纸'}),{saved:true})
  a.stop()
  const dir=a.config.dataDir
  const db=new DatabaseSync(join(dir,readdirSync(dir)[0],'main.sqlite'),{readOnly:true})
  try {
    const stored=db.prepare('SELECT kind,material FROM p2_items').all()
    assert.ok(stored.length>1 && stored.every(r=>r.material===2 && r.kind!=='user'))
  }finally{db.close()}
  const second=shell(t,box).session()
  second.command()
  const [found,...others]=await second.call('recall')
  assert.equal(found.text,'银杏是小船的名字。')
  assert.match(found.when,/^\d{4}-\d\d-\d\d \d\d:\d\d$/)
  assert.equal(others.length,0)
  assert.equal(second.facts(),'近况：整理信纸')
  const guest=shell(t,box,'other-profile').session()
  guest.command()
  assert.deepEqual(await guest.call('recall'),[])
  assert.equal(guest.facts(),'')
})

test('desktop: custom locations isolate, invalid overrides never reopen the default',async t=>{
  const {root,session,config}=shell(t)
  const a=session()
  a.command()
  await a.call('diary',{text:'今天的合成日记。'})
  config.dataDir='relative'
  assert.equal((await a.call('diary')).error,'unavailable')
  a.command()
  assert.deepEqual(a.names(),[])
  config.dataDir=join(root,'new-world')
  a.command()
  assert.deepEqual(await a.call('diary'),[])
})

test('desktop: opt-in written notes use bounded lookup only, a private document takes out only itself',async t=>{
  const {root,session,config,log}=shell(t)
  const a=session()
  a.command()
  assert.equal(a.tool('handover'),undefined)
  config.handoverDir=join(root,'notes')
  mkdirSync(config.handoverDir)
  writeFileSync(join(config.handoverDir,'synthetic.md'),'合成材料中的铅笔叫玉兔。')
  a.command()
  assert.doesNotMatch(a.facts(),/玉兔/)
  assert.deepEqual(await a.call('handover',{query:'铅笔'}),{written:['合成材料中的铅笔叫玉兔。']})
  assert.deepEqual(await a.call('remember',{text:'书面材料里写着：合成材料中的铅笔叫玉兔。'}),{error:'not_saved',reason:'content'})
  assert.deepEqual(await a.call('remember',{text:'主人今天买了一盆迷迭香。'}),{saved:true})
  log.length=0
  writeFileSync(join(config.handoverDir,'local.md'),'---\nno_cloud: true\n---\n合成材料中的铅笔其实很贵。')
  a.command()
  for (let i=0;i<2;i++) assert.deepEqual(await a.call('handover',{query:'铅笔'}),{written:['合成材料中的铅笔叫玉兔。']})
  assert.deepEqual(log,['Soul World: soul_handover: some files were skipped'])
  // Nothing left that may be read is not the same as nothing written.
  writeFileSync(join(config.handoverDir,'synthetic.md'),'【禁云】也不行')
  assert.equal((await a.call('handover',{query:'铅笔'})).error,'unavailable')
})

const app=desktopApp()
test('desktop: real installed manager, toggles, settings, normal session, restart and uninstall', {
  timeout:205000,skip:process.platform!=='win32'||!existsSync(join(app,'resources','app.asar'))
},()=>{
  const run=spawnSync(process.execPath,['scripts/desktop-test.mjs'],{
    cwd:resolve('.'),timeout:200000,encoding:'utf8',windowsHide:true})
  assert.equal(run.status,0,run.stdout)
  for(const stage of ['INSTALLED','ENABLED','STANDARD 10','RESTART','SESSION CONTEXT PRESET','SHARED STORE','PERSONA CLOCK','PICTURES','OWN TIME','SETTINGS 11',
    'TOGGLE','REMOVED','CLEAN']) assert.ok(run.stdout.includes('SW054 '+stage),stage)
})
