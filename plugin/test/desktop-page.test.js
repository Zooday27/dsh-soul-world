import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync,mkdirSync,readdirSync,symlinkSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageBudget } from '../src/model/image-budget.js'
import { clock,host,webOf } from './fixtures/own-lab.mjs'
import { shell } from './fixtures/desktop-shell.mjs'

const now=(t,at)=>t.mock.timers.enable({apis:['Date'],now:at})
const model={agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})}}

test('settings page: looking changes nothing, and nobody but DSH itself draws the form',async t=>{
  const world=shell(t), page=world.page()
  assert.equal(page.auto,false)
  assert.deepEqual([page.route.path,page.route.methods],['/api/soul-world',['GET','POST']])
  assert.deepEqual(await page.look(),{autonomy:null,personaFile:null,seedreamFile:null,handoverDir:null,
    dataDir:{state:'note',text:'还没有这个文件夹，下次聊天时新建，里面是空的。'}})
  assert.equal(existsSync(world.config.dataDir),false)
  assert.deepEqual(world.log,[])
  for (const body of ['','{','1','null']) assert.equal((await page.ask(body)).status,400)
  assert.deepEqual(await page.look({}),{})
  assert.deepEqual(await page.look({autonomy:true,personaFile:7,other:'x'}),{})
})

test('settings page: a switch that cannot do anything yet says why',async t=>{
  now(t,clock(16))
  const {ctx}=host(()=>'好')
  const services={web:webOf()}
  const world=shell(t,undefined,'owner',{create:ctx.agents.create,services}), {look}=world.page()
  const line=async()=>(await look()).autonomy
  world.config.autonomy=true
  assert.deepEqual(await line(),{state:'wait',text:'开着，但还不会开始。先选一份「人物说明」，或者等角色有三条自己的记录。'})
  const chat=world.session()
  chat.command()
  for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await chat.call('remember',{text})
  assert.match((await line()).text,/还没有默认模型/)
  Object.assign(services,model)
  assert.deepEqual(await line(),{state:'good',text:'开着。下一次在北京时间今天 14:00 到 17:30 之间。'})
  t.mock.timers.setTime(clock(17))
  assert.equal(await world.provided.soulWorldLife.beat(),'QUIET')
  assert.deepEqual(await line(),{state:'good',text:'开着。今天已经有过 1 次，下一次在北京时间今天 18:30 到 20:30 之间。'})
  t.mock.timers.setTime(clock(23,30))
  assert.match((await line()).text,/下一次在北京时间明天 09:30 到 12:00 之间。$/)
  world.config.autonomy=false
  assert.equal(await line(),null)
})

test('settings page: a moment that broke off is mentioned, one that was called off is not',async t=>{
  now(t,clock(16,55))
  const f=host(()=>{throw Error('MODEL')})
  const world=shell(t,undefined,'owner',{create:f.ctx.agents.create,services:{web:webOf(),...model}}), {look}=world.page()
  const persona=join(world.root,'persona.md')
  writeFileSync(persona,'合成人物：说话慢。')
  Object.assign(world.config,{autonomy:true,personaFile:persona})
  assert.equal((await look()).autonomy.state,'good')
  assert.equal(await world.provided.soulWorldLife.beat(),'FAILED')
  assert.deepEqual((await look()).autonomy,{state:'wait',text:'开着，但上一次中途断了，原因在 DSH 的日志里。下一次在北京时间今天 18:30 到 20:30 之间。'})
})

test('settings page: every file that cannot be used gets its own reason, before it is stored',async t=>{
  const {root,page,profileContext,config}=shell(t), {look}=page()
  const file=(name,text)=>{writeFileSync(join(root,name),text);return join(root,name)}
  const line=async path=>(await look({personaFile:path})).personaFile
  assert.deepEqual(await line(file('好.md','合成人物：说话慢。')),{state:'good',text:'正在用，共 9 字。'})
  mkdirSync(join(root,'.dsh'));mkdirSync(profileContext.dir,{recursive:true})
  mkdirSync(join(root,'真'))
  symlinkSync(join(root,'真'),join(root,'链接'),'junction')
  file('真/人.md','合成人物。')
  const long='字'.repeat(22000)
  for (const [path,why] of [['人物.md',/完整路径.*\.md 或 \.txt/],[file('人.docx','x'),/\.md 或 \.txt/],['\\\\server\\share\\人.md',/网络位置/],
    [join(root,'没有.md'),/找不到这个文件/],[join(root,'没有','人.md'),/找不到这个文件/],[file('.dsh/人.md','合成人物。'),/\.dsh/],
    [join(profileContext.dir,'人.md'),/找不到/],[join(root,'链接','人.md'),/链接来的/],[file('长.md',long),/64 KB/],[file('空.md','  \n'),/空的/],
    [file('钥.md','DEEPSEEK_API_KEY=synthetic-not-real-0001'),/密钥/],[file('禁.md','no_cloud: true\n合成人物。'),/只留在本机/],
    [file('码.md',Buffer.from([0xff,0xfe,0x41,0x00])),/UTF-8/]]) {
    const {state,text}=await line(path)
    assert.equal(state,'bad',path)
    assert.match(text,why)
    // The reason is about the file. Nothing of what stands in it comes along.
    assert.ok(!/synthetic|合成人物/.test(text))
  }
  assert.equal(config.personaFile,'')
})

test('settings page: drawing settings, written background and the store say what they are good for',async t=>{
  const {root,page,store,config,session,profileContext}=shell(t), {look}=page()
  const ask=async(name,path)=>(await look({[name]:path}))[name]
  mkdirSync(join(root,'画'))
  const env=join(root,'画','.env.local')
  writeFileSync(env,'DISCORD_BOT_TOKEN=not-a-real-token\n')
  assert.match((await ask('seedreamFile',env)).text,/不全/)
  const lines=['SEEDREAM_API_KEY=synthetic-key-000000','SEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3','SEEDREAM_MODEL=doubao-seedream-5-5-261028']
  writeFileSync(env,lines.join('\n'))
  assert.deepEqual(await ask('seedreamFile',env),{state:'good',text:'可以画。今天还能画 3 张，每天最多 3 张。'})
  // Tries that failed are said, and too many of them are the reason to wait.
  const count=imageBudget(3,join(root,'画','data'))
  const fail=()=>count.settle(count.reserve(),{result:'IMAGE_TIMEOUT'})
  fail()
  assert.deepEqual(await ask('seedreamFile',env),{state:'good',text:'可以画。今天还能画 3 张，每天最多 3 张。有 1 次没画成，不占张数。'})
  for (let i=0;i<5;i++) fail()
  assert.deepEqual(await ask('seedreamFile',env),{state:'wait',text:'今天有 6 次没画成，先停一停，北京时间零点以后再画。'})
  writeFileSync(env,lines.join('\n').replace('https','http'))
  assert.match((await ask('seedreamFile',env)).text,/填得不对/)
  for (const [path,why] of [['.env.local',/完整路径/],[join(root,'画','设置.txt'),/\.env\.local/],[join(root,'.env.local'),/找不到/],['\\\\server\\.env.local',/网络位置/]])
    assert.match((await ask('seedreamFile',path)).text,why)

  const notes=join(root,'背景')
  assert.match((await ask('handoverDir',notes)).text,/找不到这个文件夹/)
  mkdirSync(notes)
  assert.deepEqual(await ask('handoverDir',notes),{state:'note',text:'里面还没有 Markdown 文件。'})
  writeFileSync(join(notes,'本机.md'),'【禁云】不外传')
  assert.equal((await ask('handoverDir',notes)).state,'bad')
  writeFileSync(join(notes,'小笺.md'),'木铃的代号为青竹。')
  assert.match((await ask('handoverDir',notes)).text,/^读得到 1 个文件。另有一些跳过了/)
  assert.equal((await ask('handoverDir',profileContext.home)).state,'bad')
  assert.equal((await ask('handoverDir','背景')).state,'bad')

  assert.equal((await ask('dataDir',join(root,'新的'))).state,'note')
  assert.equal((await ask('dataDir','相对')).state,'bad')
  assert.equal((await ask('dataDir',join(root,'.dsh','库'))).state,'bad')
  assert.equal(existsSync(join(root,'新的')),false)
  const chat=session()
  chat.command()
  await chat.call('remember',{text:'纸船叫银杏。'})
  assert.deepEqual((await look()).dataDir,{state:'good',text:'正在用这里的记忆库。'})
  assert.deepEqual(await ask('dataDir',store),{state:'bad',text:'这是记忆库本身，要填它的上一级文件夹。'})
  // A store that does not open is named as such, but only where it lies.
  writeFileSync(join(store,'synthetic-world.v2'),'x')
  config.handoverDir=notes
  chat.command()
  assert.match((await look()).dataDir.text,/打不开（[A-Z_]+）/)
  config.dataDir=join(root,'另一处')
  assert.equal((await look()).dataDir.state,'note')
  assert.ok(readdirSync(root).includes('world'))
})
