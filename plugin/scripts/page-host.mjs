// The complete installed Desktop for scripts/page-test.mjs and
// scripts/dashboard-test.mjs, only without its window. The host process is the one the app starts, with the app's own
// default profile in a folder that is thrown away. A headless Edge with an empty
// profile takes the place of the window. Neither can leave this computer.
import {randomBytes,randomUUID} from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import http from 'node:http'
import {join} from 'node:path'
import {setTimeout as rest} from 'node:timers/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {desktopApp} from './desktop-app.mjs'

const app=desktopApp()
const edge=process.env.SW064_BROWSER || join(process.env['ProgramFiles(x86)'] || process.env.SystemDrive+'/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
export const missing=()=>!existsSync(join(app,'resources','app.asar')) ? 'DESKTOP' : !existsSync(edge) ? 'BROWSER' : ''
const exe=join(app,'DeepSeek Harness.exe'), runtime=join(app,'resources','app.asar','dsh'), tools=join(app,'resources','runtime')
const inside=pathToFileURL(fileURLToPath(new URL('./page-inside.mjs',import.meta.url))).href

// The first start of the app, by its own functions.
const first=`const [,runtime,project,store]=process.argv
const {appendFileSync}=await import('node:fs'),{join}=await import('node:path'),{pathToFileURL}=await import('node:url')
const load=name=>import(pathToFileURL(join(runtime,'node_modules','@deepseek-ai',name,'lib','index.js')).href)
const {initProfile}=await load('dsh-app-boot'),{PROFILE_TEMPLATES}=await load('dsh-official-bundles')
initProfile(project,[...PROFILE_TEMPLATES.web.bundles,'@deepseek-ai/dsh-desktop-host'])
appendFileSync(join(project,'pnpm-workspace.yaml'),'\\noffline: true\\nignoreScripts: true\\nstoreDir: '+JSON.stringify(store)+'\\n')`

export function home(root,model) {
  const env={ELECTRON_RUN_AS_NODE:'1',DSH_TELEMETRY_DISABLED:'1',DEEPSEEK_API_KEY:randomUUID(),DEEPSEEK_BASE_URL:model,
    HTTP_PROXY:'http://127.0.0.1:9',HTTPS_PROXY:'http://127.0.0.1:9',SW064_TRIED:join(root,'tried')}
  for (const k of ['SystemRoot','SystemDrive','WINDIR','COMSPEC','PATHEXT']) if (process.env[k]) env[k]=process.env[k]
  for (const k of ['HOME','DSH_HOME','LOCALAPPDATA','APPDATA','TEMP','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_DATA_HOME','PNPM_HOME','NPM_CONFIG_CACHE'])
    mkdirSync(env[k]=join(root,k))
  env.USERPROFILE=env.HOME
  env.TMP=env.TMPDIR=env.TEMP
  env.PATH=join(env.SystemRoot,'System32')
  env.NPM_CONFIG_USERCONFIG=join(root,'empty.ini')
  writeFileSync(env.NPM_CONFIG_USERCONFIG,'offline=true\n')
  const project=join(env.DSH_HOME,'profiles','desktop')
  mkdirSync(project,{recursive:true})
  const made=spawnSync(exe,['--expose-internals','--input-type=module','-e',first,runtime,project,join(root,'store')],{env,windowsHide:true,timeout:60000})
  if (made.status!==0) throw Error('PROFILE')
  mkdirSync(join(root,'work'))
  const file=join(root,'ask')
  return {env,project,patch:join(project,'cordis.patch.yml'),
    row:`- insert:\n    - id: sw064\n      name: '${inside}'\n      config:\n        file: '${file}'\n        cwd: '${join(root,'work')}'\n`,
    tried:()=>existsSync(env.SW064_TRIED) ? readFileSync(env.SW064_TRIED,'utf8').trim().split('\n').length : 0,
    async ask(what,args) {
      rmSync(file+'.out',{force:true})
      writeFileSync(file+'.new',JSON.stringify({what,...args}))
      renameSync(file+'.new',file+'.in')
      for (let i=0;i<400;i++) {
        await rest(75)
        if (existsSync(file+'.out')) {await rest(20);return readFileSync(file+'.out','utf8')}
      }
      return 'NO ANSWER'
    }}
}

export async function desktop({env,project}) {
  const secret=randomBytes(32).toString('base64url')
  const child=spawn(exe,['--expose-internals','--import',inside,join(runtime,'node_modules','@deepseek-ai','dsh-desktop-host','lib','index.js'),
    runtime,project,join(tools,'primary-runtime'),join(tools,'primary-runtime','dependencies','pnpm','bin','pnpm.mjs'),join(tools,'bin')],
  {cwd:project,env,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']})
  const over=new Promise(yes=>child.once('close',yes))
  // The way the app hands over its secret and learns the address.
  const url=await new Promise((yes,no)=>{
    const timer=setTimeout(()=>{child.kill();no(Error('SLOW'))},60000)
    child.on('message',m=>{
      if (m.type==='starting') child.send({type:'desktop-auth',secret})
      if (m.type==='ready') {clearTimeout(timer);yes(m.url)}
      if (m.type==='fatal') {clearTimeout(timer);no(Object.assign(Error('FATAL'),{reason:m.message}))}
    })
    over.then(()=>{clearTimeout(timer);no(Error('ENDED'))})
  })
  return {url,secret,
    // The calls of the window, for reading and for what is not under test.
    async call(method,args={}) {
      const answer=await fetch(url+'api/'+method,{method:'POST',headers:{'content-type':'application/json',cookie:'dsh-desktop-session='+secret,origin:url.slice(0,-1)},
        body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method,payload:{args}})})
      return (await answer.json()).result
    },
    async stop() {
      if (child.connected) child.send({type:'shutdown'})
      const late=setTimeout(()=>child.kill(),15000)
      await over
      clearTimeout(late)
    }}
}

// A model on this computer. answer(request) gives a sentence or a tool call.
export async function model(answer) {
  const requests=[]
  const server=http.createServer((req,res)=>{
    let body=''
    req.setEncoding('utf8').on('data',s=>{body+=s}).on('end',()=>{
      if (req.method!=='POST' || !req.url.endsWith('/messages')) return res.writeHead(404).end()
      const data=JSON.parse(body), step=answer(data), call=typeof step!=='string'
      requests.push(data)
      res.writeHead(200,{'content-type':'text/event-stream'})
      for (const event of [{type:'message_start',message:{id:randomUUID(),type:'message',role:'assistant',model:data.model,content:[],stop_reason:null,usage:{input_tokens:10,output_tokens:0}}},
        {type:'content_block_start',index:0,content_block:call ? {type:'tool_use',id:randomUUID(),name:step.name,input:{}} : {type:'text',text:''}},
        {type:'content_block_delta',index:0,delta:call ? {type:'input_json_delta',partial_json:JSON.stringify(step.args)} : {type:'text_delta',text:step}},
        {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:call ? 'tool_use' : 'end_turn'},usage:{output_tokens:3}},{type:'message_stop'}])
        res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n')
      res.end()
    })
  })
  await new Promise(yes=>server.listen(0,'127.0.0.1',yes))
  return {url:'http://127.0.0.1:'+server.address().port,requests,close() {server.closeAllConnections();server.close()}}
}

// The package through the window itself, as the owner installs it.
export const control=text=>`[...document.querySelectorAll('button,[role=menuitem]')].find(b=>b.innerText.trim()===${JSON.stringify(text)} && b.getClientRects().length && !b.disabled)`
export async function install(window,release) {
  await window.until(`!!${control('插件')}`,30000)
  // The notice of the first start stores that it was read. So the file has a row already.
  await window.press(control('继续'),`!document.body.innerText.includes('预览版说明')`)
  await window.rest(400)
  await window.click(control('插件'))
  await window.click(control('添加插件'))
  await window.click(`[...document.querySelectorAll('input')].find(i=>i.placeholder.startsWith('例如 '))`)
  await window.type(release)
  await window.click(control('安装'))
  await window.until(`!!${control('立即启用')}`,60000)
  await window.click(control('立即启用'))
  // Grey while DSH is at it, then the whole dialog is gone.
  await window.until(`!document.body.innerText.includes('立即启用')`,20000)
}

// Real mouse and keyboard input in the page, over Edge's own debugging port.
export async function browser(root,width=1280,height=860) {
  mkdirSync(root)
  const child=spawn(edge,['--headless=new','--remote-debugging-port=0','--user-data-dir='+root,'--no-first-run','--no-default-browser-check','--disable-extensions',
    '--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1','--proxy-server=direct://',
    '--lang=zh-CN','about:blank'],{windowsHide:true,stdio:'ignore'})
  const over=new Promise(yes=>child.once('close',yes)), file=join(root,'DevToolsActivePort')
  // The file is there before the port stands in it.
  let port, pages
  for (let i=0;i<400 && !pages;i++) {
    await rest(75)
    port=existsSync(file) && /^\d+/.exec(readFileSync(file,'utf8'))?.[0]
    if (port) pages=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json()).catch(()=>null)
    if (!pages?.some(p=>p.type==='page')) pages=null
  }
  if (!pages) {
    child.kill()
    await over
    throw Error('BROWSER')
  }
  const socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((yes,no)=>{socket.onopen=yes;socket.onerror=no})
  const waiting=new Map(), errors=[]
  let id=0
  socket.onmessage=({data})=>{
    const m=JSON.parse(data)
    if (m.id) {const {yes,no}=waiting.get(m.id);waiting.delete(m.id);return m.error ? no(Error(m.error.message)) : yes(m.result)}
    if (m.method==='Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method==='Runtime.consoleAPICalled' && m.params.type==='error') errors.push(m.params.args.map(a=>a.value ?? a.description).join(' '))
  }
  const send=(method,params={})=>new Promise((yes,no)=>{waiting.set(++id,{yes,no});socket.send(JSON.stringify({id,method,params}))})
  for (const domain of ['Page','Runtime','Network']) await send(domain+'.enable')
  const size=(w,h)=>send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false})
  await size(width,height)
  async function run(expression) {
    const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true})
    if (exceptionDetails) throw Error('PAGE')
    return result.value
  }
  async function until(expression,most=20000) {
    for (const end=Date.now()+most;Date.now()<end;await rest(75)) {
      const value=await run(expression).catch(()=>undefined)
      if (value) return value
    }
    // What did not come, for whoever reads the log.
    throw Object.assign(Error('WAIT'),{on:expression.replace(/\s+/g,' ').slice(0,240)})
  }
  const page={run,until,size,errors,rest,
    theme:value=>send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]}),
    async open({url,secret}) {
      await send('Network.setCookie',{name:'dsh-desktop-session',value:secret,url})
      await send('Page.navigate',{url})
    },
    // Where a hand would click, once it has stopped moving and nothing lies over it.
    async click(element) {
      const {x,y}=await until(`(async()=>{
        const middle=()=>{const e=${element},r=e.getBoundingClientRect();return {e,x:r.x+r.width/2,y:r.y+r.height/2}}
        // What loads above it can push it out of sight again, so scroll each time.
        middle().e.scrollIntoView({block:'center'})
        const a=middle();await new Promise(go=>setTimeout(go,90));const {e,x,y}=middle()
        return a.x===x && a.y===y && e.contains(document.elementFromPoint(x,y)) && {x,y}})()`)
      for (const type of ['mouseMoved','mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
    },
    // On a busy computer a click can come to nothing while DSH is still building
    // what it belongs to. Then a person clicks again, and the log says so.
    async press(element,effect) {
      for (let again=0;again<3;again++) {
        if (again) console.log('CLICKED AGAIN '+again)
        await page.click(element)
        if (await until(effect,6000).catch(()=>false) || await until(`!!(${effect}) ? 'done' : !!(${element}) && 'there'`)==='done') return
      }
      await until(effect)
    },
    type:text=>send('Input.insertText',{text}),
    async key(key,windowsVirtualKeyCode,{modifiers=0,text}={}) {
      await send('Input.dispatchKeyEvent',{type:text ? 'keyDown' : 'rawKeyDown',key,windowsVirtualKeyCode,modifiers,...(text && {text})})
      await send('Input.dispatchKeyEvent',{type:'keyUp',key,windowsVirtualKeyCode,modifiers})
    },
    // What stands in the main area and in an open dialog, for the log of a check that stopped.
    shows:()=>run(`['[role=dialog]','main,[data-global-panel]'].map(s=>document.querySelector(s)?.innerText.replace(/\\s+/g,' ').slice(0,300)).filter(Boolean).join(' || ')`),
    async picture(path) {writeFileSync(path,Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))},
    async close() {
      send('Browser.close').catch(()=>{})
      if (!await Promise.race([over.then(()=>true),rest(5000)])) child.kill()
      await over
    }}
  return page
}
