import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {trialSettings} from '../src/native/settings.js'
import {sharedPlace} from '../src/native/store.js'
import {desktopApp} from './desktop-app.mjs'

const plugin=fileURLToPath(new URL('../',import.meta.url))
const data=resolve(plugin,'data')
const app=desktopApp()
const exe=join(app,'DeepSeek Harness.exe')
const main=join(plugin,'scripts','native-host.mjs')
const args=process.argv.slice(2)
const mode=args[0]??'--self-test'
const live=mode==='--live' || mode==='--discord'
const check=(ok,label)=>{if (!ok) throw Error(label)}

// The installed app is a window program. Windows lets it write to a console but
// not read from one, and it would take that for the end of the input. So the
// keyboard is read here and each line is passed on, also across a restart.
let child,keyboard
const typed=[]
function listen() {
  keyboard=createInterface({input:process.stdin,terminal:false})
  keyboard.on('line',line=>{typed.push(line);pass()})
  keyboard.on('close',()=>{keyboard=null;child?.stdin?.end()})
}
function pass() {
  // What follows /重开 is for the next process.
  while (child?.stdin?.writable && !child.leaving && typed.length) {
    const line=typed.shift()
    child.leaving=/^\/(?:重开|退出)$/u.test(line.trim())
    child.stdin.write(line+'\n')
  }
}

async function launch(home,stage,settings) {
  const env={ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home}
  for (const k of ['SystemRoot','SystemDrive','WINDIR','COMSPEC']) if(process.env[k]) env[k]=process.env[k]
  for (const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR','XDG_CONFIG_HOME','XDG_CACHE_HOME']) env[k]=home
  // Offline modes get a throwaway key and never open the owner's settings.
  Object.assign(env,settings ?? {DEEPSEEK_API_KEY:randomUUID()})
  // Self-test stages use their own synthetic persona, never the owner's file.
  const sample=join(home,'persona.md')
  const persona=mode==='--self-test' ? stage==='reopen' && sample :
    env.SOUL_WORLD_PERSONA_FILE ?? process.env.SOUL_WORLD_PERSONA_FILE ?? (existsSync(sample) && sample)
  if (persona) env.SOUL_WORLD_PERSONA_FILE=persona
  const alone=mode==='--self-test'
  const host=child=spawn(exe,['--expose-internals',main,stage],{cwd:home,env,windowsHide:true,
    stdio:[alone ? 'ignore' : 'pipe','pipe','pipe']})
  host.stdin?.on('error',()=>{})
  pass()
  if (!alone && !keyboard) host.stdin.end()
  // No host dumps, URLs, raw request errors or provider metadata.
  let line=''
  host.stdout.setEncoding('utf8')
  host.stdout.on('data',part=>{
    const lines=(line+part).split('\n')
    line=lines.pop()
    for(const s of lines) if(s.startsWith('SW053 ')) console.log(s.slice(6))
  })
  host.stderr.resume()
  // Ctrl+C leaves like /退出 does, so that Discord and the store are closed first.
  const cancel=()=>{
    if (alone || !host.stdin.writable) return host.kill()
    host.stdin.end('/退出\n')
    setTimeout(()=>host.kill(),8000).unref()
  }
  process.once('SIGINT',cancel)
  const timeout=mode==='--self-test'?setTimeout(cancel,90000):null
  try {
    const code=await new Promise((yes,no)=>{host.on('error',no);host.on('close',yes)})
    if (code===53 && mode!=='--self-test') return true
    check(code===0,'HOST')
    return false
  } finally {child=null;clearTimeout(timeout);process.removeListener('SIGINT',cancel)}
}

async function run(){
  check(['--self-test','--chat','--live','--discord'].includes(mode) &&
    args.slice(1).every(s=>s==='--sample'),'MODE')
  check(process.platform==='win32' && process.arch==='x64' && existsSync(exe) &&
    existsSync(join(app,'resources','app.asar')),'DESKTOP')
  if(live) check(process.stdin.isTTY,'LIVE')
  let settings
  if(live) try {settings=trialSettings({discord:mode==='--discord'})} catch(e) {
    check(false,['DISCORD_CONFIG','ENV_FILE'].includes(e.code??e.message) ? e.code??e.message : 'DEEPSEEK_CONFIG')
  }
  if(!existsSync(data)) mkdirSync(data)
  check(realpathSync.native(data)===data && lstatSync(data).isDirectory(),'ROOT')
  // On Discord she keeps her notes where the Desktop plugin keeps them. That
  // store is never cleaned up here. Only the DSH home is a throwaway folder.
  if(mode==='--discord') {
    let place
    try {place=sharedPlace(settings.SOUL_WORLD_DATA_DIR)}
    catch(e) {check(false,e.message==='STORE_CHOICE' ? 'STORE_CHOICE' : 'STORE')}
    delete settings.SOUL_WORLD_DATA_DIR
    settings.SOUL_WORLD_STORE=place.directory
    settings.SOUL_WORLD_IDENTITY=place.identity
    console.log(place.found ? '记忆库用桌面版的那一个，退出后保留。' : '还没有记忆库，会建在桌面版也会用的位置，退出后保留。')
    if(existsSync(join(data,'dsh-soul-discord'))) console.log('0.3.2 的 Discord 试用库还在 data\\dsh-soul-discord，没有改动，也没有并入。')
  }
  const home=mkdtempSync(join(data,'dsh053-'))
  try {
    writeFileSync(join(home,'synthetic-053'),'synthetic',{flag:'wx'})
    if(mode==='--self-test'||args.includes('--sample')) {
      mkdirSync(join(home,'.persona-local'))
      writeFileSync(join(home,'.persona-local','synthetic.md'),'给试用者的小笺：风铃的代号是青竹。',{flag:'wx'})
    }
    if(mode==='--self-test'||args.includes('--sample'))
      writeFileSync(join(home,'persona.md'),'合成人物：说话慢，喜欢雨天。',{flag:'wx'})
    if(mode==='--self-test'){
      await launch(home,'exercise')
      await launch(home,'reopen')
    } else {
      listen()
      while (await launch(home,mode.slice(2),settings)) console.log('重开 DSH，沿用本次试用库。')
    }
  } finally {
    keyboard?.close()
    check(dirname(home)===data && realpathSync.native(home)===home && realpathSync.native(data)===data,'CLEANUP')
    rmSync(home,{recursive:true,maxRetries:6})
    console.log('临时 DSH_HOME 已清理。')
  }
}
run().catch(e=>{
  const label={MODE:'参数无效。',DESKTOP:'找不到本机 DSH，请设置 DSH_DESKTOP_DIR。',
    LIVE:'联网模式只能在交互终端里启动。',STORE:'记忆库的位置用不了。请检查 .env.local 里的 SOUL_WORLD_DATA_DIR，要填本机文件夹的完整路径。',
    STORE_CHOICE:'这个文件夹里有几个记忆库，分不清该用哪一个。请把 SOUL_WORLD_DATA_DIR 直接指到其中一个 desktop- 开头的文件夹。',ENV_FILE:'.env.local 无法读取，请检查文件。',
    DEEPSEEK_CONFIG:'缺少或不合格的 DeepSeek 设置。请在 .env.local 填 DEEPSEEK_API_KEY，地址只支持官方接口。',
    DISCORD_CONFIG:'缺少或不合格的 Discord 设置。请在 .env.local 填 DISCORD_BOT_TOKEN 和 ALLOWED_DISCORD_USER_ID。',
    CLEANUP:'未能确认临时目录，已停止清理。'}[e.message]
  console.error(label??'独立 DSH 运行未完成。请检查应用版本和目录。')
  process.exitCode=1
})
