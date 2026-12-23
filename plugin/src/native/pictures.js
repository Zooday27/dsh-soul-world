// Pictures of her own. Each is a file in one folder inside her store and goes by
// its name. A name counts only when that folder holds it, so nothing a model
// writes can reach another file. The drawing itself is done by the service the
// owner has set up, and every picture comes out of the one daily count of that
// setup. No words here say what she looks like. That is hers to decide.
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { copyCheck, readWhole } from '../discord/handover.js'
import { foldForMatching } from '../identity/patterns.js'
import { mostFailed } from '../model/image-budget.js'
import { createSeedream, failedDrawing, format, longestDrawing } from '../model/seedream.js'
import { requireWorld } from '../phase2/ledger.js'
import { dateAt, day, hour } from '../phase4/calendar.js'
import { containsSecret } from '../security/secret-scan.js'
import { zone } from './heart.js'
import { dated } from './notes.js'

const MiB=1024*1024, minute=60000
const shape=/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}\.(?:png|jpe?g)$/iu
const avatarLimit=4*MiB
// Discord does not say how often an avatar may change, only when it was too
// often, and that can last for hours. Half an hour is no more than a person does.
const gap=30*minute, longer=2*hour

// The service with the owner's settings, or null when there are none.
function drawingService(file,io,told) {
  if (!file) return null
  if (file!==true && !(isAbsolute(file) && !/^[\\/]{2}/.test(file) && /\.env(?:\.[\w-]+)?$/i.test(file))) throw Error('SEEDREAM_CONFIG')
  try {
    const made=createSeedream({live:true,told,...(file!==true && {settings:file})},io)
    return made.mode==='seedream' ? made : null
  } catch {throw Error('SEEDREAM_CONFIG')}
}

// folder and settings are asked again each time. In Desktop both can change.
// settings gives a path, true for the file beside this package, or nothing.
// wear puts a picture on Discord. It is null when the owner has ruled that out,
// and undefined where there is no Discord at all. told hears how each drawing went.
export function pictureStudio({folder,settings,now=Date.now,wear,show=false,refuse=()=>false,told},io={}) {
  const service=()=>drawingService(settings(),io,told)
  function place(create) {
    const path=folder()
    if (create && !existsSync(path)) mkdirSync(path,{mode:0o700})
    const info=lstatSync(path)
    requireWorld(info.isDirectory() && !info.isSymbolicLink() && realpathSync.native(path)===path,'PICTURE_FOLDER')
    return path
  }
  // Oldest first. One the owner has put there counts too, by its name alone.
  function files() {
    let path
    try {path=place()} catch (error) {
      if (error.code==='ENOENT') return []
      throw error
    }
    return readdirSync(path,{withFileTypes:true})
      .filter(e=>e.isFile() && shape.test(e.name) && !containsSecret(e.name) && !refuse(e.name))
      .map(e=>({name:e.name,at:lstatSync(join(path,e.name)).mtimeMs}))
      .sort((a,b)=>a.at-b.at || (a.name<b.name ? -1 : 1))
  }
  function load(name) {
    const file=files().find(f=>f.name===name || f.name.replace(/\.\w+$/,'')===name)
    requireWorld(file,'PICTURE_UNKNOWN')
    const bytes=readWhole(join(place(),file.name),8*MiB)
    requireWorld(bytes,'PICTURE_UNREADABLE')
    try {return {name:file.name,at:file.at,bytes,mime:'image/'+format(bytes),filename:file.name}}
    catch {throw Error('PICTURE_UNREADABLE')}
  }
  // What is left of the day, or null when nothing can be drawn at all. halted
  // means that too many tries failed today, whatever is left.
  function quota() {
    const {cap,remaining,used,failed}=service()?.status() ?? {}
    return cap ? {cap,remaining,used,failed,halted:failed>=mostFailed} : null
  }
  async function draw(prompt,until) {
    const made=service()
    requireWorld(made,'IMAGE_OFF')
    // Before anything is paid for.
    const path=place(true)
    // Square and sharp at every size Discord shows. A larger PNG could pass the
    // limit for avatars, and then it would have been paid for in vain.
    const {bytes,mime,mock}=await made.generateImage({prompt,size:made.square},until)
    requireWorld(!mock,'IMAGE_OFF')
    const name=dateAt(now(),zone)+'-'+randomBytes(3).toString('hex')+(mime==='image/png' ? '.png' : '.jpg')
    const draft=join(path,name+'.part')
    try {
      writeFileSync(draft,bytes,{flag:'wx',mode:0o600})
      renameSync(draft,join(path,name))
    } catch {
      rmSync(draft,{force:true})
      throw Error('PICTURE_STORE')
    }
    return {name,at:now(),bytes,mime,filename:name}
  }
  // How the last tries went, the newest first.
  const tries=()=>service()?.attempts() ?? []
  return Object.freeze({files,load,quota,tries,draw,wear,show,now})
}

// For the owner's window: what is left today, null without a service, or SETUP
// when the settings are wrong.
export function drawingState(settings,io) {
  try {return pictureStudio({settings:()=>settings},io).quota()} catch {return 'SETUP'}
}

// One line about a drawing for the owner, with what is needed to find a fault:
// how far it came, how long that took and what the service answered.
const seconds=ms=>Math.round(ms/1000)+' 秒'
export function drawingLine({result,stage,status,code,waited,reading,bytes}) {
  const size=Math.ceil(bytes/1024)+' KB'
  if (result==='OK') return `画好一张。等绘图服务 ${seconds(waited)}，取图 ${seconds(reading)}，${size}。`
  const how={
    OPEN:'还没有结果，可能还在画，也可能画的时候窗口关了',
    IMAGE_TRANSPORT:'连不上绘图服务，请求没有发出去',
    IMAGE_TIMEOUT:`连上了，等了 ${seconds(waited)}，绘图服务一直没有回图`,
    IMAGE_SLOW:`等了 ${seconds(waited)} 开始回图，可是网络太慢，又过 ${seconds(reading)} 只收到 ${size}`,
    IMAGE_LOST:stage==='PICTURE' ? `回图回到一半断了，收到 ${size}` : `等了 ${seconds(waited)}，连接断了`,
    IMAGE_ABORTED:`等了 ${seconds(waited+(reading ?? 0))}，中途停下了`}[result]
  return '没有画成：'+(how ?? (stage==='CHECK' || status===200 ? '回来的内容用不了' : '绘图服务没有接受'))+
    `（${[result,status && 'HTTP '+status,code].filter(Boolean).join('，')}）。`
}

// Numbers, contact details and addresses say who somebody is. They have no
// place in a picture, and the drawing service is one more reader.
const contact=new RegExp([
  String.raw`(?:\d[\s-]?){4,}\d`, String.raw`[\w.+-]+@[\w-]+\.\w`, String.raw`:\/\/|www\.`,
  '身份证|住址|门牌号|手机号|电话号|银行卡号',
  '(?:电话|手机|微信|qq|邮箱|账号|护照|学号|工号|地址)(?:号码?)?\\s*(?:是|为|在|[:：])',
  '(?:路|街|巷|弄|道|村|区|苑|园|里|胡同)\\s*[\\d一二三四五六七八九十百]+\\s*(?:号|弄|栋|幢|单元|室)',
  '\\d+\\s*(?:栋|幢|单元|室)',
].join('|'),'iu')

// Told in plain words, so that she can say it in hers. No word here may be one
// that her own messages are not allowed to contain.
const setup='要对方在电脑上看一下绘图设置。'
// What failed costs none of the day's pictures. Trying again at once would only
// keep the owner waiting a second time.
const later='今天能画的张数没有少。这一轮先不再画，过一阵可以再试。'
const why={
  IMAGE_OFF:'绘图还没有设置，现在画不了新的。存下的图片照样能用。',
  SEEDREAM_CONFIG:'绘图设置填得不对，现在画不了。'+setup,
  IMAGE_BUDGET_UNAVAILABLE:'记次数的文件打不开，先不画。'+setup,
  IMAGE_AUTH:'绘图服务不接受现在的密钥或型号，没有画成。'+setup,
  IMAGE_BALANCE:'绘图服务的账户余额不够，没有画成。要对方去看一下。',
  IMAGE_DAILY_CAP:'今天能画的张数用完了，北京时间零点以后再画。',
  IMAGE_DAILY_TRIES:'今天没画成的次数太多，先停一停，北京时间零点以后再画。',
  IMAGE_DECLINED:'绘图服务不肯画这个画面，没有画成。想画的话换一个画面，只再试一次。',
  IMAGE_BAD_REQUEST:'绘图服务没有接受这段描述，没有画成。换个写法，只再试一次。',
  IMAGE_TIMEOUT:'等了两分钟，绘图服务一直没有回图，没有画成。'+later,
  IMAGE_SLOW:'网络太慢，图片没能传完，没有画成。'+later,
  IMAGE_LOST:'和绘图服务的连接断了，没有画成。'+later,
  IMAGE_TRANSPORT:'现在连不上绘图服务，没有画成。'+later,
  IMAGE_ABORTED:'画到一半停下了，没有画成。'+later,
  IMAGE_LATER:'刚才没有画成，这一轮不再画了。过一阵可以再试。',
  PICTURE_STORE:'图画好了，可是没能存下来。要对方看一下电脑的硬盘。',
  PICTURE_FOLDER:'放图片的文件夹打不开。要对方在电脑上看一下。',
  PICTURE_UNKNOWN:'没有这张图片。都不填，可以看看存下了哪些。',
  PICTURE_UNREADABLE:'这张图片读不出来，换一张。',
  PERSONAL:'描述里像是有名字、号码或地址，没有发出去。只写画面，去掉这些再试。',
  SENSITIVE:'描述里像是有密码或密钥，没有发出去。',
  HANDOVER:'这段话是从书面背景里照抄的，没有发出去。用自己的话写画面再试。',
  INPUT:'填的内容不合适。描述写三百字以内，图片名照列出的填，两样不能一起填。',
  LIMIT:'这一轮用得太多了，下次再说。',
  NO_DISCORD:'这里没有连着 Discord，头像要在 Discord 私信里换。图片都在，到那边就能用。',
  AVATAR_OFF:'换头像在设置里是关着的。要对方打开才行。',
  AVATAR_SIZE:'这张图片太大，Discord 头像最多 4 MB。换一张。',
  AVATAR_SOON:'头像刚换过不久。',
  AVATAR_LIMIT:'Discord 说头像换得太勤，这次没有换。',
  AVATAR_REFUSED:'Discord 没有接受这张图片，头像没有换。',
  AVATAR_DENIED:'Discord 不允许换头像，这次没有换。要对方看一下机器人的设置。',
  AVATAR_BUSY:'Discord 这会儿连不上，头像没有换。晚点再试。',
  AVATAR_UNKNOWN:'没有收到 Discord 的回音，可能换了也可能没换。先看看头像，别急着再换。',
}
const explain=(word,rest)=>(code,{until}={})=>({error:word,
  why:(why[code] ?? (failedDrawing.has(code) ? '绘图服务这会儿没有画成。'+later : rest))+
    (until ? dated(until)+' 以后再换。' : '')})

// The two tools. What she draws is noted like anything else she does, so she
// remembers it on both sides. share works where a reply can carry a picture.
export function pictureTools({tool,field,save,journal,studio,report,alone}) {
  const share=studio.show && !alone ? {share:{type:'boolean',description:'填 true，把这张图片随这次回复发给对方'}} : {}
  const shown=(turn,file,wanted)=>{
    if (!wanted) return {}
    turn.show=file
    return {shared:true}
  }
  const about=text=>text.length>200 ? text.slice(0,200)+'…' : text
  // Said along with something that succeeded, so it must not turn that into a failure.
  const left=()=>{try {return studio.quota()?.remaining ?? 0} catch {return 0}}

  // One try that came to nothing ends the drawing for this turn. A description
  // that was refused may be put in other words once. Two calls take turns.
  async function patiently(turn,job) {
    const before=turn.drawing
    let done
    turn.drawing=new Promise(go=>{done=go})
    await before
    try {
      requireWorld(!turn.over,'IMAGE_LATER')
      return await job()
    } catch (error) {
      if (failedDrawing.has(error?.message)) {
        turn.over=turn.refused || !['IMAGE_DECLINED','IMAGE_BAD_REQUEST'].includes(error.message)
        turn.refused=true
      }
      throw error
    } finally {done()}
  }

  async function drawn(turn,prompt,wanted,signal) {
    const text=prompt.trim()
    requireWorld(text && text.length<=600,'INPUT')
    requireWorld(!contact.test(foldForMatching(text)) && !journal.called(turn).some(n=>text.includes(n)),'PERSONAL')
    requireWorld(!copyCheck(turn.notes)(text),'HANDOVER')
    journal.fits(turn,text)
    const file=await patiently(turn,()=>{
      turn.extend?.(longestDrawing+10000)
      return studio.draw(text,AbortSignal.any([signal,turn.signal].filter(Boolean)))
    })
    // It is paid for and stored. A note that fails now must not hide it.
    try {save(turn,'picture',text,{file:file.name})}
    catch {report('soul_picture: kept without its description')}
    return {saved:true,picture:file.name,left:left(),...shown(turn,file,wanted)}
  }
  tool('soul_picture','画一张方形图片并存下来，返回图片名。prompt 只写画面，会交给外部的绘图服务，不写任何人的名字、住址、联系方式或私事。'+
    '填 picture 看存下的某一张，都不填就列出最近几张。返回 not_drawn 就是没有画。',
  {prompt:field('画面描述，三百字以内'),picture:field('存下的图片名'),...share},[],async(turn,a,signal)=>{
    requireWorld(a.prompt===undefined || a.picture===undefined,'INPUT')
    if (a.prompt!==undefined) return drawn(turn,a.prompt,a.share,signal)
    const {pictures,avatar}=journal.album(turn)
    const row=({name,at})=>{
      const note=pictures.get(name)
      return {picture:name,when:dated(note?.at ?? at),...(note && {about:about(note.text)}),...(avatar?.file===name && {avatar:true})}
    }
    if (a.picture===undefined) {
      requireWorld(!a.share,'INPUT')
      return {pictures:studio.files().slice(-8).map(row),left:left()}
    }
    const file=studio.load(a.picture.trim())
    return {...row(file),...shown(turn,file,a.share)}
  },{explain:explain('not_drawn','这段描述不合适，换个说法再试。')})

  tool('soul_avatar','把存下的一张图片换成自己的 Discord 头像。都不填就看现在的头像和什么时候能换。返回 not_changed 就是没有换。',
  {picture:field('存下的图片名'),...share},[],async(turn,a)=>{
    const {pictures,avatar,next}=journal.album(turn)
    if (a.picture===undefined) {
      requireWorld(!a.share || avatar,'INPUT')
      return {avatar:avatar ? {picture:avatar.file,about:about(avatar.text),when:dated(avatar.at)} : null,
        change:!studio.wear ? why[studio.wear===null ? 'AVATAR_OFF' : 'NO_DISCORD'] :
          next>studio.now() ? dated(next)+' 以后可以换' : '现在可以换',...(a.share && shown(turn,studio.load(avatar.file),true))}
    }
    requireWorld(studio.wear!==undefined,'NO_DISCORD')
    requireWorld(studio.wear,'AVATAR_OFF')
    const file=studio.load(a.picture.trim())
    requireWorld(file.bytes.length<=avatarLimit,'AVATAR_SIZE')
    const soon=journal.claimAvatar(turn,gap)
    if (soon) throw Object.assign(Error('AVATAR_SOON'),{until:soon})
    turn.extend?.(70000)
    const {state,pause}=await studio.wear(file.bytes)
    if (state==='DONE') {
      try {journal.dress(turn,{file:file.name,text:pictures.get(file.name)?.text ?? ''})}
      catch {report('soul_avatar: changed without a note')}
      return {changed:true,picture:file.name,...shown(turn,file,a.share)}
    }
    const until=studio.now()+(state==='LIMIT' ? Math.min(day,Math.max(gap,pause ?? longer)) : minute)
    // Nothing changed, so the next try need not wait for long. Without an answer it may have.
    if (state!=='UNKNOWN') journal.holdAvatar(turn,until)
    throw Object.assign(Error('AVATAR_'+state),state==='LIMIT' && {until})
  },{explain:explain('not_changed','头像没有换，晚点再试。')})
}
