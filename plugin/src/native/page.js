// What the settings page in Desktop says under each field, so that a switch
// that cannot do anything yet says why. Every answer comes from the check that
// the plugin itself uses. Looking changes no setting and no record, and nothing
// that stands in a file is passed on.
import { existsSync, lstatSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { readNotesDirectory } from '../discord/handover.js'
import { dateAt, hour } from '../phase4/calendar.js'
import { localOnly, personaFile } from './chat.js'
import { ahead, zone } from './heart.js'
import { drawingState } from './pictures.js'
import { isStore, localDirectory, storeName } from './store.js'

// good works, wait needs something from the owner, note is only good to know.
// bad cannot be used, and the page does not even store it.
const say=state=>text=>({state,text}), good=say('good'), wait=say('wait'), note=say('note'), bad=say('bad')
const clock=time=>String(Math.floor(time/hour)).padStart(2,'0')+':'+String(time%hour/60000).padStart(2,'0')
const places='不能放在 .dsh、链接来的文件夹或网络位置里。'

const persona={TYPE:'要填完整路径，文件名以 .md 或 .txt 结尾。',PLACE:places,MISSING:'找不到这个文件。',
  SIZE:'超过了 64 KB，要删短一些。',EMPTY:'这个文件是空的。',KEY:'里面像是写有密钥或令牌，删掉那一行再试。',
  LOCAL:'里面标了只留在本机，不能交给模型。',UNREADABLE:'读不出来。要存成 UTF-8 的纯文本。'}
function character(path,profile) {
  const {text,why}=personaFile(path,{profile})
  if (why==='NONE') return null
  return text ? good(`正在用，共 ${[...text].length} 字。`) : bad(persona[why])
}

function drawing(path) {
  if (!path) return null
  if (!isAbsolute(path) || !/\.env(?:\.[\w-]+)?$/i.test(path)) return bad('要填完整路径，指到 .env.local 这样的文件。')
  if (/^[\\/]{2}/.test(path)) return bad(places)
  if (!existsSync(path)) return bad('找不到这个文件。')
  const quota=drawingState(path)
  if (quota==='SETUP') return bad('里面的 SEEDREAM 设置填得不对，或者旁边记次数的 data 文件夹打不开。')
  if (quota?.halted) return wait(`今天有 ${quota.failed} 次没画成，先停一停，北京时间零点以后再画。`)
  return quota ? good(`可以画。今天还能画 ${quota.remaining} 张，每天最多 ${quota.cap} 张。`+(quota.failed ? `有 ${quota.failed} 次没画成，不占张数。` : '')) :
    bad('文件里的 SEEDREAM 设置不全，或者每天的张数是 0。')
}

function background(path,profile) {
  if (!path) return null
  let folder
  try {folder=localDirectory(path,profile)}
  catch (error) {return bad(error.code==='ENOENT' ? '找不到这个文件夹。' : '要填文件夹的完整路径，'+places)}
  const {records,skipped}=readNotesDirectory(folder,localOnly)
  const left='标了禁云、含密钥或读不了的不会用。'
  if (!records.length) return skipped ? bad('里面没有能用的 Markdown 文件。'+left) : note('里面还没有 Markdown 文件。')
  return good(`读得到 ${records.length} 个文件。`+(skipped ? '另有一些跳过了，'+left : ''))
}

function memory(path,usual,{profile,identity,trouble}) {
  const base=path || usual
  if (!base) return bad('找不到本机的应用数据文件夹，请填一个位置。')
  try {
    const folder=localDirectory(base,profile)
    // It is the one that stands out in Explorer. Taken as the folder, it would get a second store inside.
    if (isStore(folder)) return bad('这是记忆库本身，要填它的上一级文件夹。')
    if (!existsSync(join(folder,storeName(identity))))
      return note(path ? '这里还没有记忆库，下次聊天时新建一个空的。' : '默认位置还没有记忆库，第一次聊天时新建。')
    if (!lstatSync(join(folder,storeName(identity))).isDirectory()) throw Error('LOCATION')
  } catch (error) {
    return error.code==='ENOENT' ? note(path ? '还没有这个文件夹，下次聊天时新建，里面是空的。' : '默认位置还没有记忆库，第一次聊天时新建。') :
      bad('要填文件夹的完整路径，'+places+'改好之前，角色想不起任何事。')
  }
  if (trouble) return bad(`记忆库在这里，但是打不开（${trouble}）。`)
  return good(path ? '正在用这里的记忆库。' : '正在用默认的记忆库。')
}

// world opens the store. With the switch on the plugin has done that already.
function own({on,world,persona,model,failed,now}) {
  if (!on) return null
  const ready=!!model()
  try {
    const journal=world(), spent=date=>journal.spent(date)
    if (journal.muted()) return wait('先停着。你在 Discord 发过 !静音，把这个开关关掉再打开，或在 Discord 发 !主动开，就会恢复。')
    if (!persona && !journal.grounded())
      return wait('开着，但还不会开始。先选一份「人物说明」，或者等角色有三条自己的记录。')
    if (!ready) return wait('开着，但 DSH 还没有默认模型。请在 DSH 设置的「模型」里选一个。')
    const next=ahead(now,(date,slot)=>spent(date).includes(slot)), count=spent(dateAt(now,zone)).length
    const when=`下一次在北京时间${next.tomorrow ? '明天' : '今天'} ${clock(next.from)} 到 ${clock(next.to)} 之间。`
    if (failed()) return wait('开着，但上一次中途断了，原因在 DSH 的日志里。'+when)
    return good(`开着。${count ? `今天已经有过 ${count} 次，` : ''}`+when)
  } catch {return bad('开着，但是记忆库打不开。请看设置里的「记忆库位置」。')}
}

// settings are the ones in force. draft is what the page is about to store, a
// few of the same fields. Then the answer is about nothing else. fields names
// those that are asked for beside the switch.
export function lookAt({settings,draft,profile,identity,usual,trouble,world,model,failed,fields=['seedreamFile','handoverDir','dataDir'],now=Date.now()}) {
  // One field that cannot be checked leaves the others as they are.
  const safe=answer=>{try {return answer()} catch {return bad('现在检查不了。')}}
  const checks={personaFile:path=>character(path,profile),seedreamFile:drawing,
    handoverDir:path=>background(path,profile),
    dataDir:path=>memory(path,usual,{profile,identity,trouble:draft ? undefined : trouble()})}
  if (draft) return Object.fromEntries(Object.keys(checks).filter(name=>typeof draft[name]==='string')
    .map(name=>[name,safe(()=>checks[name](draft[name].trim()))]))
  const personaFile=safe(()=>checks.personaFile(settings.personaFile))
  const autonomy=safe(()=>own({on:settings.autonomy,world,persona:personaFile?.state==='good',model,failed,now}))
  // The store comes last, since the switch may just have tried to open it.
  return {autonomy,personaFile,...Object.fromEntries(fields.map(name=>[name,safe(()=>checks[name](settings[name]))]))}
}

const fresh={'cache-control':'private, no-store','x-content-type-options':'nosniff'}
// A picture opened on its own address is still only a picture.
const alone={...fresh,'content-security-policy':"sandbox; default-src 'none'",'cross-origin-resource-policy':'same-origin'}

// The page brings its own form, so DSH must not offer a second one. The answers
// go to nobody but the owner's own window, DSH turns every other caller away.
// show and picture are the dashboard. They only look.
export function providePage(ctx,{look,show,picture}) {
  ctx.inject(['settings'],inner=>{
    if (inner.settings.configure) inner.effect(()=>inner.settings.configure({auto:false},ctx.fiber),'soulWorld.form')
  })
  ctx.inject(['connection'],inner=>{
    inner.effect(()=>inner.connection.fetch.register({path:'/api/soul-world',methods:['GET','POST'],requestBody:'buffered',
      async fetch(request) {
        const draft=request.method==='POST' ? await request.json().catch(()=>null) : undefined
        if (draft===null || draft && typeof draft!=='object') return new Response(null,{status:400})
        return Response.json(look(draft),{headers:{'cache-control':'no-store'}})
      }}),'soulWorld.look')
    // Asked for with POST, so that no search word ends up in an address.
    inner.effect(()=>inner.connection.fetch.register({path:'/api/soul-world/view',methods:['POST'],requestBody:'buffered',
      async fetch(request) {
        const ask=await request.json().catch(()=>null)
        if (!ask || typeof ask!=='object') return new Response(null,{status:400})
        try {return Response.json(show(ask),{headers:fresh})} catch {return new Response(null,{status:400})}
      }}),'soulWorld.view')
    inner.effect(()=>inner.connection.fetch.register({path:'/api/soul-world/picture',methods:['GET'],requestBody:'buffered',
      async fetch(request) {
        try {
          const {bytes,mime}=picture(new URL(request.url).searchParams.get('name') ?? '')
          return new Response(bytes,{headers:{...alone,'content-type':mime}})
        } catch {return new Response(null,{status:404,headers:fresh})}
      }}),'soulWorld.picture')
  })
}
