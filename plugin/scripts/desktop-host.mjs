// DSH Desktop 0.3.0 uses this profile bootstrap and PluginManager.
// Only text chat is exercised. No desktop shell, WebServer or external model.
import {appendFileSync,existsSync,mkdtempSync,readdirSync,readFileSync,writeFileSync,realpathSync,mkdirSync,rmSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {flash} from '../src/model/official.js'
import {neutral} from '../src/native/chat.js'
import {sharedPlace} from '../src/native/store.js'
import {hang,syntheticWire,systemText,tool,resultText} from './native-wire.mjs'

// Her own time rests at night. Then this whole process lives in the next
// afternoon, so the check gives the same answer at any hour.
const real=Date.now, wall=(real()/3600000+8)%24
const shift=wall>=7 && wall<22 ? 0 : (39-wall)%24*3600000
Date.now=()=>real()+shift

const home=process.env.DSH_HOME
const root=dirname(home)
const project=join(home,'profiles','desktop')
const packagePath=process.argv[2]
const runtime=join(dirname(process.execPath),'resources','app.asar','dsh')
const modules=join(runtime,'node_modules')
const lib=join(modules,'@deepseek-ai')
const installed=join(dirname(process.execPath),'resources','runtime')
const loader=(k,file='index.js')=>import(pathToFileURL(join(lib,k,'lib',file)))
const name='dsh-soul-world'
const log=label=>console.log('SW054 '+label)
let stage='ROOT',ctx
function check(ok,label){ if (!ok) {stage=label;throw Error('CHECK')} }

async function boot(){
  check(process.versions.electron && process.cwd()===project && realpathSync.native(root)===root &&
    dirname(root)===fileURLToPath(new URL('../data',import.meta.url)) &&
    /^sw54-[A-Za-z0-9_-]+$/.test(root.slice(dirname(root).length+1)) &&
    homedir()===join(root,'HOME') && process.env.LOCALAPPDATA===join(root,'LOCALAPPDATA'),'HOME')
  process.env.DSH_PRIMARY_RUNTIME=join(installed,'primary-runtime')
  const wire=syntheticWire()
  const installAnchor=join(lib,'dsh','package.json')
  const {engines}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))
  check(engines.dsh.split('||').some(v=>v.trim()===JSON.parse(readFileSync(installAnchor,'utf8')).version),'VERSION')
  const yaml=createRequire(import.meta.url)(join(modules,'yaml'))
  const {initProfile,loadProfileDirectory,loadLayeredEnv}=await loader('dsh-app-boot')
  const {runProfile}=await loader('dsh','profile-boot.js')
  const install=process.argv[3]==='install'
  if (install) {
    initProfile(project,[])
    appendFileSync(join(project,'pnpm-workspace.yaml'),'\noffline: true\nignoreScripts: true\nstoreDir: '+JSON.stringify(join(root,'store'))+'\n')
    const config={
      'storage-json':{root:join(home,'json')},'storage-domain':{backend:'json'},
      'session-persistence-sqlite':{root:join(home,'session-db')},
      'attachment-local':{dshHome:home}, 'hmr':{root:[]},
      'agent-default-model':{provider:'deepseek-official',model:flash},
      'agent-preset-registry':{default:'standard'},
      'llm-deepseek-api-key':{models:[{id:flash,contextWindow:1048576,systemPromptUpdate:'in-history',
        toolUpdate:'addition-only'}],maxTokens:1024,thinking:'disabled'}
    }
    const rows=('storage storage-json storage-domain session-persistence-sqlite session-data-persisted '+
      'session-projection session-store session-query agent llm system-prompt tools tool-registry-native '+
      'agent-loop deepseek-auth llm-deepseek-api-key agent-default-model attachment-local commands '+
      'client-connection client-file-upload workspace fs-local working-directory working-directory-context sandbox-policy user-approval token-meter typert-registry api-remote-access api-gateway '+
      'api-session-controller web subagent session-title agent-preset-registry config-editor settings hmr plugin-manager').split(' ')
      .map(id=>({id,name:'@deepseek-ai/dsh-'+id,...config[id] && {config:config[id]}}))
    rows.unshift({id:'timer',name:'@deepseek-ai/cordis-plugin-timer'})
    // Keep the stock standard preset identity and persona. Deliberately omit
    // filesystem, skill discovery, shell and unrelated workspace capabilities.
    for(const preset of ['standard','chat']) {
      const file=join(lib,'dsh-web-app','presets',preset+'.patch.yml')
      const row=yaml.parse(readFileSync(file,'utf8'),
        {customTags:[{tag:'tag:yaml.org,2002:js',resolve:v=>v}]})[0].insert[0]
      row.config.plugins=row.config.plugins.filter(p=>['persona','tool-todo','tool-registry-native'].includes(p.id))
      rows.push(row)
    }
    writeFileSync(join(project,'cordis.patch.yml'),yaml.stringify([{insert:rows}]))
  }
  const profile=loadProfileDirectory('dsh',project,installAnchor)
  stage='PROFILE'
  const host=await runProfile({
    environment:loadLayeredEnv('dsh'),profile:'desktop',resolvedProfile:{profile,installAnchor},
    patchFiles:[],args:['--no-open','--host','127.0.0.1','--port','0'],
    packageManager:{command:process.execPath,args:['--expose-internals',
      join(installed,'primary-runtime','dependencies','pnpm','bin','pnpm.mjs')],
      env:{ELECTRON_RUN_AS_NODE:'1',DSH_DESKTOP_NODE_EXECUTABLE:process.execPath,
        PATH:join(installed,'bin')+';'+process.env.PATH}}
  })
  ctx=host.ctx
  const m=ctx.get('pluginManager')
  check(!!m && ctx.get('hmr'),'MANAGER')
  check(ctx.get('sessionController'),'SESSIONS')
  log('PROFILE')
  const listing=async()=>(await m.listBundles({names:[name]})).find(b=>b.name===name)
  // The page brings its own form, so DSH is told not to make a second one.
  const fields=()=>ctx.settings.describe().find(row=>row.ns==='soulworld' && !row.autoGenerate)
  async function start(agentPreset) {
    const {sessionId,agentPreset:preset}=await ctx.sessionController.create({cwd:project,agentPreset})
    check(preset===(agentPreset??'standard'),'PRESET')
    const agent=ctx.agents.get(sessionId)
    return async (text,steps=[],expected)=>{
      const from=agent.session.seq
      wire.arm(...steps,'好。')
      await ctx.sessionController.prompt({sessionId,requestId:randomUUID(),mode:'queue',
        content:[{type:'text',text}]},new AbortController().signal)
      await agent.whenIdle()
      check(!wire.pending,stage+'_WIRE')
      const end=(await agent.session.readEvents(from)).findLast(e=>e.type==='turn/end')
      check(end?.data.reason.kind==='completed',stage+'_END')
      const last=wire.requests.at(-1)
      check(!expected || resultText(last).includes(expected),stage+'_ANSWER')
      return last
    }
  }
  const names=body=>(body.tools??[]).map(t=>t.name).filter(n=>n.startsWith('soul_')).sort()
  const bare=async preset=>{
    const ask=await start(preset)
    const r=await ask('早上好')
    check(!names(r).length && !JSON.stringify(r.messages).includes('整理花架'),'STILL_ACTIVE')
  }
  if (install) {
    stage='INSPECT'
    const offer=await m.inspect(packagePath,{},new AbortController().signal)
    check(offer.status==='accepted' && offer.kind==='tarball','OFFER')
    stage='INSTALL'
    await m.installBundle(packagePath,{enabled:false,requestId:randomUUID()})
    const card=await listing()
    check(card && !card.enabled && card.installed && card.removable,'CARD')
    check(card.meta?.title?.zh?.includes('心世界') && card.meta?.title?.en==='Soul World' &&
      card.meta?.description?.zh && card.meta?.icon,'METADATA')
    log('INSTALLED')
    await bare()
    stage='ENABLE'
    await m.setBundleEnabled(name,true)
    check((await listing()).enabled && fields()?.value.dataDir==='' && fields()?.value.handoverDir==='' &&
      fields()?.value.personaFile==='' && fields()?.value.seedreamFile==='','SETTINGS')
    log('ENABLED')
    stage='SESSION'
    const ask=await start()
    const msg=await ask('记下纸船的名字',[tool('remember',{text:'纸船叫银杏。'})],'saved')
    check(names(msg).length===10 && !names(msg).includes('soul_handover'),'TOOLS')
    check(!JSON.stringify(msg).includes('阿禾'),'NEUTRAL')
    for (const [name,args,answer] of [
      ['feel',{emotion:'快乐',text:'看见了一只松鼠。'},'saved'],
      ['relationship',{text:'现在更愿意互相商量。'},'saved'],
      ['life',{activity:'整理花架'},'saved'],
      ['life',{event:'换了花盆。'},'saved'], ['life',{},'花盆'],
      ['state',{},'快乐'], ['diary',{text:'花园一角。'},'saved'],['diary',{},'一角'],
      ['discovery',{text:'蓝月亮记录。',source:'https://example.invalid/sky'},'saved'],
      ['discovery',{},'蓝月亮'],
    ]){
      stage=name.toUpperCase()
      await ask('试用 '+name,[tool(name,args)],answer)
    }
    stage='REFUSAL'
    await ask('试用',[tool('remember',{text:'她说密码是 bluewhale7。'})],'{"error":"not_saved","reason":"content"}')
    const lines=ctx.logger.buffer.map(m=>m.args.join(' ')).filter(line=>line.includes('Soul World'))
    check(lines.length===1 && lines[0]==='Soul World: soul_remember not saved: SENSITIVE','ONE_LINE')
    log('STANDARD 10')
    return
  }
  check((await listing())?.enabled && fields(),'COLD_START')
  const status=async()=>(await m.listPlugins()).find(p=>p.moduleName===name)
  const row=await status()
  check(row?.patchId==='soulworld' && !row.readOnlyReason && row.fiberPhase==='active','ROW')
  log('RESTART')
  await bare('chat')
  stage='CONTINUITY'
  const fresh=await start()
  const next=await fresh('小船呢？',[tool('recall',{query:'纸船'})],'银杏')
  check(/近况：整理花架.*快乐.*商量/.test(JSON.stringify(next.messages)),'CONTEXT')
  const quiet=await start('soul-world')
  const diary=await quiet('读日记',[tool('diary')],'一角')
  check(diary.tools.length===10 && names(diary).length===10,'CHAT_ONLY')
  log('SESSION CONTEXT PRESET')
  stage='SHARED'
  // The Discord window opens the store that this Desktop has open right now.
  const place=sharedPlace('',{home})
  check(place.found && await otherWindow(place)==='SHARED YES','OTHER_WINDOW')
  await fresh('周五有什么事？',[tool('recall',{query:'周五'})],'复诊')
  const talked=await (await start('soul-world'))('我来啦')
  check(/在 Discord 聊过的：.*纸船叫什么？.*叫银杏。.*我周五要去复诊/.test(JSON.stringify(talked.messages)),'TALK')
  check(!JSON.stringify((await (await start())('你好')).messages).includes('Discord 聊过'),'WORK_CHAT')
  check(existsSync(join(place.directory,'main.sqlite')),'KEPT')
  log('SHARED STORE')
  // The preset's own prompt is the whole system prompt. The host adds its
  // identity line and the session folder everywhere else.
  stage='PROMPT'
  const told=body=>JSON.stringify([body.system,body.messages])
  const technical=/AI agent|coding agent|DeepSeek Harness|working directory|file policy|approval/i
  check(['AI agent','coding agent','working directory','file policy'].every(s=>told(next).includes(s)),'HOST_LINES')
  check(systemText(diary)===neutral && !technical.test(told(diary)),'NEUTRAL_PROMPT')
  check(/现在是\d{4}年\d{1,2}月\d{1,2}日 星期[日一二三四五六] \d\d:\d\d。\\n近况：整理花架/.test(told(diary)),'CLOCK')
  stage='CONFIG'
  const notes=join(root,'notes')
  mkdirSync(notes)
  writeFileSync(join(notes,'short.md'),'小笺：木铃的代号为青竹。')
  const update=async patch=>ctx.settings.update('soulworld',patch,fields().revision)
  const persona=join(notes,'persona.md')
  writeFileSync(persona,'合成人物：说话慢，喜欢雨天。')
  await update({personaFile:persona})
  const same=await quiet('还在吗')
  check(systemText(same).endsWith('合成人物：说话慢，喜欢雨天。'),'PERSONA_OPEN_CHAT')
  const own=await (await start('soul-world'))('你好')
  check(systemText(own)==='合成人物：说话慢，喜欢雨天。' && !technical.test(told(own)) &&
    !told(own).includes('persona.md'),'PERSONA')
  check(technical.test(told(await (await start())('你好'))),'PERSONA_SCOPE')
  await update({personaFile:join(notes,'missing.md')})
  check(systemText(await (await start('soul-world'))('你好'))===neutral,'PERSONA_MISSING')
  await update({personaFile:''})
  rmSync(persona)
  log('PERSONA CLOCK')
  await pictures({update,start,wire,place})
  await ownTime({update,start,told,technical,wire,fields})
  await update({handoverDir:notes})
  const note=await (await start())('查阅小笺',[tool('handover',{query:'木铃'})],'青竹')
  check(names(note).length===11 && !JSON.stringify(note).includes(notes),'OPT_IN')
  await update({dataDir:join(root,'other'),handoverDir:''})
  const separate=await (await start())('纸船？',[tool('recall')],'[]')
  check(names(separate).length===10 && !JSON.stringify(separate.messages).includes('整理花架'),'SEPARATE')
  await update({dataDir:''})
  log('SETTINGS 11')
  stage='ROW_TOGGLE'
  // Taken away in the middle of a private turn whose model never answers.
  await update({autonomy:true})
  wire.arm(hang)
  const stuck=ctx.get('soulWorldLife').visit()
  for (let i=0;i<200 && wire.pending;i++) await new Promise(go=>setTimeout(go,20))
  check(!wire.pending,'OWN_HANGING')
  await m.setPluginEnabled(row.entryId,false)
  check(await stuck==='FAILED','OWN_ENDED')
  check(!(await status())?.enabled && !fields(),'ROW_OFF')
  await bare()
  await m.setPluginEnabled(row.entryId,true)
  check((await status())?.fiberPhase==='active' && fields().value.autonomy===true,'ROW_ON')
  await update({autonomy:false})
  stage='DISABLE'
  await m.setBundleEnabled(name,false)
  check(!(await listing()).enabled && !fields(),'OFF')
  await bare()
  await m.setBundleEnabled(name,true)
  check((await listing()).enabled,'ON')
  await (await start())('纸船叫什么？',[tool('recall',{query:'纸船'})],'银杏')
  log('TOGGLE')
  stage='REMOVE'
  await m.removeBundle(name)
  check(!(await listing())?.installed && !fields(),'UNINSTALL')
  await bare()
  log('REMOVED')
}
// A second process of the installed app, started like the launcher does.
async function otherWindow({directory,identity}) {
  const place=mkdtempSync(join(dirname(root),'dsh053-'))
  try {
    writeFileSync(join(place,'synthetic-053'),'synthetic')
    const env={ELECTRON_RUN_AS_NODE:'1',DSH_HOME:place,DEEPSEEK_API_KEY:randomUUID(),SOUL_WORLD_STORE:directory,SOUL_WORLD_IDENTITY:identity,
      DISCORD_BOT_TOKEN:randomUUID(),ALLOWED_DISCORD_USER_ID:'100000000000000002',DISCORD_CHAT_MODE:'owner_only'}
    for (const k of ['SystemRoot','SystemDrive','WINDIR','COMSPEC']) env[k]=process.env[k]
    for (const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR']) env[k]=place
    const child=spawn(process.execPath,['--expose-internals',fileURLToPath(new URL('./shared-host.mjs',import.meta.url))],
      {cwd:place,env,windowsHide:true,stdio:['pipe','pipe','ignore']})
    const timer=setTimeout(()=>child.kill(),40000)
    let out=''
    child.stdout.setEncoding('utf8').on('data',s=>{
      out+=s
      if (/^SHARED /m.test(out)) child.stdin.end('/退出\n')
    })
    const code=await new Promise(yes=>child.on('close',yes))
    clearTimeout(timer)
    return code===0 ? /^SHARED \w+/m.exec(out)?.[0] : 'EXIT'
  } finally {rmSync(place,{recursive:true,maxRetries:6})}
}

// Drawing from the installed package: refused in plain words until the owner has
// named a settings file, then stored beside her notes. Never an avatar here.
async function pictures({update,start,wire,place}) {
  stage='PICTURES'
  const ask=await start(), prompt='一艘纸船停在窗台上。'
  const answer=body=>JSON.parse(resultText(body))
  check(/还没有设置/.test(answer(await ask('画一张',[tool('picture',{prompt})])).why) && !wire.drawings.length,'PICTURE_OFF')
  const folder=join(root,'drawing'), settings=join(folder,'.env.local')
  mkdirSync(folder)
  writeFileSync(settings,'SEEDREAM_API_KEY='+randomUUID()+'\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028\n')
  await update({seedreamFile:settings})
  const made=answer(await ask('现在画',[tool('picture',{prompt})]))
  check(made.saved && made.left===2 && wire.drawings.length===1 && wire.drawings[0].prompt===prompt,'PICTURE_DRAWN')
  check(readdirSync(join(place.directory,'media')).join()===made.picture && existsSync(join(folder,'data','seedream-budget.sqlite')),'PICTURE_STORED')
  const avatar=answer(await ask('换成头像',[tool('avatar',{picture:made.picture})]))
  check(avatar.error==='not_changed' && avatar.why.includes('没有连着 Discord'),'PICTURE_AVATAR')
  await update({seedreamFile:''})
  log('PICTURES')
}

// Her own time in the installed host: off by default, then a session of its
// own on the default model, with DSH's web service and none of its tools.
async function ownTime({update,start,told,technical,wire,fields}) {
  stage='OWN_TIME'
  const life=ctx.get('soulWorldLife'), quiet=wire.requests.length
  check(life && fields().value.autonomy===false && await life.visit()==='OFF' && await life.beat()==='OFF' &&
    wire.requests.length===quiet,'OWN_DEFAULT')
  const remove=ctx.tools.register({name:'host_probe',description:'Host tool',parameters:{type:'object',properties:{}},
    output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},execute:async()=>'',
    presentCall:()=>({card:'generic',title:'probe',kind:'other'})})
  const web=ctx.get('web')
  web.registerSearchProvider({id:'synthetic',available:()=>true,async search() {
    return {truncated:false,sources:[{url:'https://www.example.com/mint',title:'薄荷怎么养',snippet:'一篇讲薄荷修剪的短文，说剪了会长得更密。'}]}}})
  const seen=new Set((await ctx.sessionQuery.listSessions()).map(r=>r.header.id))
  await update({autonomy:true})
  // The owner spoke moments ago. A visit is asked for, so it does not wait.
  check(await life.beat()==='BUSY','OWN_NEARBY')
  // Which moment comes first depends on the hour. The two nearest are always
  // one of daily life and the reading one.
  const has=(r,n)=>r.tools.some(t=>t.name===n), last=[]
  const used=r=>r.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(c=>c.type==='tool_use').length
  const plan=r=>(has(r,'soul_search') ? [tool('search',{query:'薄荷'}),tool('discovery',{text:'薄荷要常剪，越剪越密。',source:'1'}),'好']
    : [tool('life',{event:'给薄荷浇了水。'}),tool('share',{text:'薄荷又长高了一点。'}),'好'])[used(r)]
  for (let i=0;i<2;i++) {
    wire.arm(plan,plan,plan)
    check(await life.visit()==='DONE' && !wire.pending,'OWN_VISIT')
    last.push(wire.requests.at(-1))
  }
  const live=last.find(r=>!has(r,'soul_search')), read=last.find(r=>has(r,'soul_search'))
  check(live && read,'OWN_BOTH')
  check(read.tools.map(t=>t.name).sort().join()==='soul_discovery,soul_read,soul_search,soul_share','OWN_READING')
  check(live.tools.map(t=>t.name).sort().join()==='soul_feel,soul_life,soul_recall,soul_share,soul_state','OWN_TOOLS')
  check(systemText(live)===neutral && !technical.test(told(live)) && told(live).includes('这段时间是你自己的'),'OWN_PROMPT')
  // Kept by the host like any session, but no list or search shows it.
  const made=(await ctx.sessionQuery.listSessions()).filter(r=>!seen.has(r.header.id)).map(r=>r.header)
  check(made.length===2 && made.every(h=>h.origin==='subagent' && h.cwd===undefined),'OWN_SESSIONS')
  const listed=new Set((await ctx.sessionController.list({},new AbortController().signal)).items.map(s=>s.sessionId))
  check(made.every(h=>!listed.has(h.id)),'OWN_UNLISTED')
  const ordinary=await (await start())('在忙什么？',[tool('discovery')],'越剪越密')
  check(ordinary.tools.some(t=>t.name==='host_probe') && !told(ordinary).includes('想告诉对方'),'OWN_ORDINARY')
  const chat=await start('soul-world')
  check(/想告诉对方：薄荷又长高了一点。/.test(told(await chat('我来啦'))),'OWN_WISH')
  check((told(await chat('嗯嗯')).match(/想告诉对方/g) ?? []).length===1,'OWN_TOLD')
  await update({autonomy:false})
  check(await life.visit()==='OFF','OWN_OFF')
  await remove()
  log('OWN TIME')
}

try{
  await boot()
  await ctx.fiber.dispose()
  log('DONE')
}catch{
  log('STOP '+stage)
  await ctx?.fiber.dispose()
  process.exitCode=1
}
