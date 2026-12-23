import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {openNativeWorld} from '../src/phase2/runtime.js'
import {nativeLane} from '../src/native/session.js'
import {isolatedHome} from '../src/native/mount.js'
import {nativeDiscord} from '../src/native/discord.js'
import {mockDiscord,demo} from '../src/discord/mock.js'
import {hour,epoch} from './fixtures/phase6-lab.mjs'
import {desktopApp} from '../scripts/desktop-app.mjs'

function space(t) {
  const home=mkdtempSync(join(tmpdir(),'dsh053-'))
  const cleanup=[]
  t.after(async()=>{
    for (const c of cleanup.reverse()) await c.close()
    rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  return {home,keep:c=>{cleanup.push(c);return c}}
}

// Test the session boundary independently of Electron. The installed-host
// test below exercises the actual registry, projections and AgentLoop.
function fixture(run=async({text})=>'已收到。') {
  const sessions=[]
  const ctx={agents:{async create({sessionId,agentOptions,setup}){
    const tools=new Map(),contexts=[],sections=[],events=[]
    let job
    const agent={id:sessionId,status:'idle',session:{get seq(){return events.length},
      readEvents:from=>events.slice(from)},
      followup(m) {
        const turn=events.length+1
        const call=async(name,args={},other=agent,signal=AbortSignal.timeout(5000))=>
          JSON.parse(await tools.get('soul_'+name).execute(args,{agent:other,signal}))
        const text=m.content[0].text
        const facts=contexts.map(c=>c.text({agent}))
        events.push({type:'turn/start',data:{turn}})
        job=Promise.resolve(run({text,call,facts,tools,agent,events,contexts})).then(response=>{
          const content=typeof response==='string'?[{type:'text',text:response}]:response
          events.push({type:'assistant/message',data:{turn,message:{content}}},
            {type:'turn/end',data:{turn,reason:{kind:'completed'}}})
        })
      },whenIdle:()=>job,cancel(){}}
    // The host drops optional contexts once an agent suppresses them.
    setup({tools:{register:t=>tools.set(t.name,t)},systemPrompt:{section:s=>sections.push(s),
      suppressRuntimeContext(){},context:c=>{if (c.required!==false) contexts.push(c)}}},agent)
    sessions.push({agent,agentOptions,tools,contexts,sections,events})
    return {agent,dispose:async()=>{agent.closed=true}}
  }}}
  return {ctx,sessions}
}

const config=home=>({home,identity:'synthetic-one',scheduler:false,clock:()=>epoch})
const msg=(text,id=randomUUID())=>({text,id})

test('native: no implicit or arbitrary DSH home',t=>{
  const {home}=space(t)
  for (const v of [undefined,'','relative',home]) assert.throws(()=>isolatedHome(v),/DSH_HOME/)
})

test('native: short context, scoped tools, validated input, one ordered agent and durable inbound IDs',async t=>{
  const {home,keep}=space(t)
  const heard=[]
  const {ctx,sessions}=fixture(async({call,facts,contexts,agent,text})=>{
    assert.ok(facts[0].length<220)
    assert.doesNotMatch(facts[0],/画本|水彩|阿禾|question|角色扮演|语气|系统|模拟|0\.\d/)
    assert.throws(()=>contexts[0].text({agent:{id:agent.id}}),/SCOPE/)
    assert.equal((await call('state',{},{})).error,'unavailable')
    assert.equal((await call('state',{},agent,AbortSignal.abort())).error,'unavailable')
    const refused={error:'not_saved',reason:'input'}
    assert.deepEqual(await call('remember',{text:'拒绝',file:'no'}),refused)
    assert.deepEqual(await call('feel',{text:'拒绝',emotion:'不在表里'}),refused)
    assert.deepEqual(await call('discovery',{text:'拒绝',source:'file:///bad'}),refused)
    heard.push(text)
    return '好的。'
  })
  const lane=keep(nativeLane(ctx,config(home)))
  await Promise.all([lane.send(msg('甲','one')),lane.send(msg('乙','two'))])
  assert.deepEqual(heard,['甲','乙'])
  assert.equal(sessions.length,1)
  assert.equal(sessions[0].agentOptions.model,'deepseek-flash')
  assert.equal(sessions[0].tools.size,8)
  assert.ok(!sessions[0].tools.has('soul_handover'))
  assert.equal((await lane.send(msg('甲','one'))).state,'DUPLICATE')
  await lane.close()
  assert.ok(sessions[0].agent.closed)
  const next=keep(nativeLane(ctx,config(home)))
  assert.equal((await next.send(msg('甲','one'))).state,'DUPLICATE')
  assert.equal(heard.length,2)
})

test('native: local-only turn and protected text never reach DSH, final response excludes intermediate blocks',async t=>{
  const {home,keep}=space(t)
  const {ctx,sessions}=fixture(({events})=>{
    events.push({type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'前一轮草稿'}]}}})
    return [{type:'reasoning',text:'内部'},{type:'text',text:'收到。'}]
  })
  const lane=keep(nativeLane(ctx,{...config(home),secret:t=>t.includes('私密标记')}))
  assert.equal((await lane.send(msg('/本地 茶具'))).state,'LOCAL')
  await assert.rejects(lane.send(msg('私密标记')),/INPUT/)
  assert.equal(sessions.length,0)
  assert.equal((await lane.send(msg('你好'))).text,'收到。')
  assert.doesNotMatch(JSON.stringify(sessions[0].events),/茶具/)
})

test('native: unfinished tool calls, unsafe output and failed turns cannot become replies',async t=>{
  const {home,keep}=space(t)
  const {ctx,sessions}=fixture(({text})=>text==='工具'?[{type:'tool-call',name:'test'}]:text==='你好'?'你好呀。':
    text==='错误'?Promise.reject(Error('private transport detail')):'我是人工智能。')
  const lane=keep(nativeLane(ctx,config(home)))
  for(const s of ['工具','错误','身份']) await assert.rejects(lane.send(msg(s)),/^Error: DSH_TURN$/)
  // None of these ends the chat. The next message continues the same one.
  assert.equal((await lane.send(msg('你好'))).text,'你好呀。')
  assert.equal(sessions.length,1)
  assert.ok(!sessions[0].agent.closed)
})

test('native: written background is explicit, scoped and read-only, and blocks no other note',async t=>{
  const {home,keep}=space(t)
  mkdirSync(join(home,'.persona-local'))
  writeFileSync(join(home,'.persona-local','one.md'),'风铃是用旧木片做的。\n平时喜欢桂花乌龙，也常去旧书店。\n')
  writeFileSync(join(home,'.persona-local','two.md'),'[NO_CLOUD] 应跳过')
  const {ctx}=fixture(async({call,facts})=>{
    assert.doesNotMatch(facts.join(''),/风铃|旧木片/)
    const r=await call('handover',{query:'风铃'})
    assert.deepEqual(r.written,['风铃是用旧木片做的。'])
    for (const query of ['桂花 旧书店','旧书店 桂花','平时爱喝什么桂花茶'])
      assert.deepEqual((await call('handover',{query})).written,['平时喜欢桂花乌龙，也常去旧书店。'])
    assert.deepEqual((await call('handover',{query:'滑雪'})).written,[])
    assert.doesNotMatch(JSON.stringify(await call('handover')),/应跳过/)
    assert.deepEqual(await call('diary',{text:'新记录'}),{saved:true})
    assert.deepEqual(await call('remember',{text:'对方平时喜欢桂花乌龙，也常去旧书店。'}),{error:'not_saved',reason:'content'})
    return '原来你平时喜欢桂花乌龙，也常去旧书店。'
  })
  const lane=keep(nativeLane(ctx,{...config(home),handover:true}))
  // One line of it may come up in a reply.
  assert.equal((await lane.send(msg('读一读'))).text,'原来你平时喜欢桂花乌龙，也常去旧书店。')
})

test('native: Option A journal inherits no-cloud and deletion, stale reads and revoked restarts are refused',t=>{
  const {home,keep}=space(t)
  let at=epoch
  const options={directory:join(home,'store'),clock:()=>at,peerId:'fixture',scheduler:false}
  const w=keep(openNativeWorld({...options,create:true}))
  const first=w.native.begin('abc','温度',false,new Set())
  w.native.save(first,'memory','风筝')
  w.native.save(first,'diary','河边')
  w.native.save(first,'routine','散步')
  w.native.save(first,'feeling','收到来信',{emotion:'快乐'})
  assert.equal(w.native.inspect(first).activity,'散步')
  assert.ok(w.native.inspect(first).mood.includes('快乐'))
  at+=4*hour
  assert.notEqual(w.native.inspect(first).activity,'散步')
  w.forbidCloud(first.input)
  assert.throws(()=>w.native.check(first),/STALE/)
  w.close()
  const w2=keep(openNativeWorld({...options,create:false}))
  const next=w2.native.begin('new','你好',false,new Set())
  assert.deepEqual(w2.native.inspect(next,'memory'),[])
  assert.deepEqual(w2.native.inspect(next,'diary'),[])
  assert.doesNotMatch(JSON.stringify(w2.native.inspect(next)),/快乐/)
  const id=w2.native.save(next,'memory','纸杯')
  w2.forget(id)
  w2.close()
  const w3=keep(openNativeWorld({...options,create:false}))
  const last=w3.native.begin('last','再来',false,new Set())
  assert.deepEqual(w3.native.inspect(last,'memory'),[])
  w3.revokeVendor()
  assert.throws(()=>w3.native.check(last),/NOT_READY/)
  w3.close()
  assert.throws(()=>openNativeWorld({...options,create:false}),/NOT_READY/)
})

test('native: daily life runs without a host completion and the next day still sees the diary',t=>{
  const {home,keep}=space(t)
  let at=epoch
  const opts={directory:join(home,'days'),clock:()=>at,peerId:'owner-life',scheduler:false}
  const w=keep(openNativeWorld({...opts,create:true}))
  at+=24*hour
  const result=w.life.tick()
  assert.ok(result.events>0 && result.diaries>0)
  w.close()
  const next=keep(openNativeWorld({...opts,create:false}))
  const read=next.native.begin('morning','早',false,new Set())
  assert.ok(next.native.inspect(read,'diary').length>0)
  assert.ok(next.native.inspect(read,'life').length>0)
  assert.doesNotMatch(JSON.stringify(next.native.inspect(read)),/画本|水彩|阿禾|0\.\d/)
})

test('native: real tool writes persist across agents but never appear in a different lane',async t=>{
  const {home,keep}=space(t)
  const results=[]
  const {ctx}=fixture(async({text,call})=>{
    if(text==='保存'){
      results.push(await call('remember',{text:'邮票是紫色的'}))
      results.push(await call('discovery',{text:'晚霞',source:'https://example.invalid/light'}))
      results.push(await call('diary',{text:'这是今天的一页'}))
    } else for (const key of ['recall','discovery','diary']) results.push(await call(key))
    return '好。'
  })
  const a=keep(nativeLane(ctx,config(home)))
  await a.send(msg('保存'))
  await a.close()
  assert.ok(results.every(r=>r.saved))
  const b=keep(nativeLane(ctx,{...config(home),identity:'another-owner'}))
  await b.send(msg('读取'))
  assert.deepEqual(results.slice(3),[[],[],[]])
  const reopened=keep(nativeLane(ctx,config(home)))
  await reopened.send(msg('读取'))
  assert.deepEqual(results.slice(-3).map(a=>a[0].text),['邮票是紫色的','晚霞','这是今天的一页'])
  assert.equal(results.at(-2)[0].source,'https://example.invalid/light')
})

test('native: 200 messages with moods, notes and look-ups lose no note and never restart the chat',async t=>{
  const {home,keep}=space(t)
  const moods=['快乐','平静','好奇','期待','疲惫']
  let at=epoch,n=0
  const failed=[]
  const {ctx,sessions}=fixture(async({call})=>{
    n++
    const jobs=[]
    if (n%6===0) jobs.push(['feel',{emotion:moods[n%5],text:'第'+n+'句时的心情。'}])
    if (n%15===0) jobs.push(['feel',{emotion:'快乐',text:'又想起第'+n+'句。'}])
    if (n%20===0) jobs.push(['relationship',{text:'第'+n+'次以后更熟了。'}])
    if (n%3===0) jobs.push(['recall',n%2 ? {query:'纸船'} : {}])
    if (n%2===0) jobs.push(['remember',{text:'纸船漂过第'+n+'座桥。'}])
    if (n%25===0) jobs.push(['diary',{text:'写到第'+n+'句。'}])
    for (const [key,args] of jobs) {
      const result=await call(key,args)
      if (key==='recall' ? result.error : !result.saved) failed.push([n,key,result])
    }
    return '好。'
  })
  const lane=keep(nativeLane(ctx,{...config(home),clock:()=>at}))
  for (let i=1;i<=200;i++) {
    at+=11*60000
    assert.equal((await lane.send(msg('第'+i+'句，今天路过纸船。'))).state,'REPLIED')
  }
  assert.deepEqual(failed,[])
  assert.equal(sessions.length,1)
})

test('native: the agent gets the neutral line or the owner\'s persona, and the time of each message',async t=>{
  const {home,keep}=space(t)
  let at=new Date(2026,11,31,23,58).getTime()
  const told=[]
  const {ctx,sessions}=fixture(({facts})=>{told.push(facts.at(-1).split('\n')[0]);return '好。'})
  const lane=keep(nativeLane(ctx,{...config(home),clock:()=>at}))
  await lane.send(msg('还没睡？'))
  at+=5*60000
  await lane.send(msg('新年好'))
  assert.deepEqual(told,['现在是2026年12月31日 星期四 23:58。','现在是2027年1月1日 星期五 00:03。'])
  const [section]=sessions[0].sections
  assert.equal(section.complete,true)
  assert.equal(section.text(),'请用中文自然地聊天。')
  const personaFile=join(home,'persona.md')
  writeFileSync(personaFile,'合成人物：喜欢雨天。')
  const own=keep(nativeLane(ctx,{...config(home),identity:'with-persona',personaFile}))
  await own.send(msg('你好'))
  assert.equal(sessions[1].sections[0].text(),'合成人物：喜欢雨天。')
  // The rule for messages is stricter than the one for this file, as in Desktop.
  writeFileSync(personaFile,'合成人物：她的手机密码是妈妈的生日。')
  const strict=keep(nativeLane(ctx,{...config(home),identity:'with-secret',personaFile,
    secret:s=>/密码/.test(s),holds:s=>s.includes('token-in-use')}))
  await strict.send(msg('你好'))
  assert.equal(sessions[2].sections[0].text(),'合成人物：她的手机密码是妈妈的生日。')
  writeFileSync(personaFile,'合成人物：token-in-use')
  assert.equal(sessions[2].sections[0].text(),'请用中文自然地聊天。')
})

test('native Discord: verified owner DM only, no admin, group or bot path, second DM check before POST',async t=>{
  const {home,keep}=space(t)
  const fake=mockDiscord(Date.now)
  const {ctx,sessions}=fixture()
  let reads=0,deny=false
  const bridge=keep(nativeDiscord(ctx,{...config(home),secret:()=>false},{...fake,
    async fetcher(url,init){
      if (url.endsWith('/channels/'+demo.dm) && ++reads%2===0 && deny)
        return Response.json({id:demo.dm,type:1,recipients:[{id:demo.friend}]})
      return fake.fetcher(url,init)
    }}))
  assert.ok(await bridge.ready)
  fake.type('别人的问题','friend')
  fake.type('群消息','owner',true)
  fake.type('!状态')
  fake.type('/本地 私密')
  await bridge.drain()
  assert.equal(sessions.length,0)
  reads=0
  fake.type('我的问题')
  await bridge.drain()
  assert.equal(reads,2)
  assert.equal(fake.take().length,1)
  deny=true
  fake.type('再来')
  await bridge.drain()
  assert.equal(fake.take().length,0)
  assert.equal(sessions.length,1)
  assert.equal(bridge.status(),'READY')
})

const app=desktopApp()
test('native DSH installed runtime: actual Cordis + agent/tool loop + mock Messages and Discord + restart',{
  timeout:130000,skip:process.platform!=='win32'||!existsSync(join(app,'resources','app.asar'))},()=>{
  const run=spawnSync(process.execPath,['scripts/native-launch.mjs','--self-test'],{
    cwd:resolve('.'),encoding:'utf8',windowsHide:true,timeout:125000})
  assert.equal(run.status,0)
  assert.match(run.stdout,/第二个 DSH 进程/)
  assert.match(run.stdout,/模拟 Discord/)
  assert.match(run.stdout,/分成三条，中间有停顿/)
  assert.match(run.stdout,/9 项工具/)
  assert.match(run.stdout,/画图、换头像、随回复发图通过/)
  assert.match(run.stdout,/临时 DSH_HOME 已清理/)
})

const installed=process.platform==='win32' && existsSync(join(app,'resources','app.asar'))
// CON is the keyboard of a console, as in a window the owner opened.
function opened(t,input) {
  const child=spawn('cmd.exe',['/d','/s','/c','"node scripts\\native-launch.mjs --chat --sample'+(input ? '' : ' < CON')+'"'],
    {windowsHide:true,windowsVerbatimArguments:true,stdio:[input ? 'pipe' : 'ignore','pipe','pipe']})
  const f={child,out:'',ended:false,over:new Promise(yes=>child.on('close',code=>{f.ended=true;yes(code)}))}
  child.stdout.setEncoding('utf8').on('data',s=>{f.out+=s})
  child.stderr.resume()
  t.after(()=>{if (!f.ended) spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true})})
  f.until=async pattern=>{
    for (let i=0;i<200 && !pattern.test(f.out) && !f.ended;i++) await new Promise(go=>setTimeout(go,100))
    assert.match(f.out,pattern)
  }
  return f
}
test('native DSH window: at a real keyboard it stays open and waits',{timeout:60000,skip:!installed},async t=>{
  const f=opened(t)
  await f.until(/离线可用/)
  await new Promise(go=>setTimeout(go,2500))
  assert.equal(f.ended,false,f.out)
})
test('native DSH window: typed lines arrive, a restart keeps the notes, /退出 ends it',{timeout:90000,skip:!installed},async t=>{
  const f=opened(t,true)
  await f.until(/离线可用/)
  f.child.stdin.write('记住 纸船叫银杏\n')
  await f.until(/记下了/)
  f.child.stdin.write('/重开\n回忆 纸船\n')
  await f.until(/沿用本次试用库[\s\S]*纸船叫银杏/)
  f.child.stdin.write('/退出\n')
  assert.equal(await f.over,0)
  assert.match(f.out,/临时 DSH_HOME 已清理/)
})
