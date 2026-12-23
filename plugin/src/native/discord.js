import {dirname,join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {discordConfig,incoming} from '../discord/config.js'
import {discordREST} from '../discord/rest.js'
import {discordGateway} from '../discord/gateway.js'
import {addressBook} from '../discord/book.js'
import {bubbles,pauseFor,pieces} from '../discord/bubbles.js'
import {requireWorld} from '../phase2/ledger.js'
import {commands,nativeLane} from './session.js'
import {drawingState} from './pictures.js'

// Plain service lines. She did not say them, so they stand in brackets.
const notices={
  secret:'（这条像是带了密码或密钥，没有交给模型。换个说法再发。）',
  refused:'（这条没有收下，换个说法再发一次。）',
  failed:'（这条没能回出来，请再发一次。）',
  store:'（本机的记录打不开，这条没有回。请看看运行窗口和数据目录。）',
  link:'（这个记忆库连着另一个 Discord 账号，没有打开。请看看运行窗口。）'}
const passing=['DISCORD_TRANSPORT','DISCORD_BUSY','DISCORD_COOLDOWN']

// This optional bridge is only for a verified one-to-one owner DM. Replies,
// messages of her own accord and the owner's commands all go through the same
// lane, so there is one DSH agent, one store and one policy.
// alive adds commands and outreach. Both stay off until the owner says so.
export function nativeDiscord(ctx,options,io={}) {
  const config=io.config??discordConfig(false)
  requireWorld(config?.owner && config.token,'DISCORD_CONFIG')
  // shared is the Desktop plugin's store. The address book lies beside it.
  // pictures is true, or the path of other drawing settings. Without it she has
  // no tools for them.
  // pause is the longest wait between two messages of one reply, 0 for none.
  const {alive=false,shared,renew=false,pictures=false,pause=config.pause??2000,store=shared ? join(dirname(shared.directory),'discord') : options.home}=options
  const now=io.now??Date.now, wait=io.wait??sleep
  const api=discordREST(config,{fetcher:io.fetcher})
  const holds=t=>t.includes(config.token)||!!options.secret?.(t)
  const secret=t=>api.sensitive(t)||holds(t)
  const report=options.notice??(()=>{})
  let self,route,lane,book,burst,stopped=false,jobs=Promise.resolve()
  const live=()=>!stopped && ws.status()==='READY'
  const own=()=>({peer:config.owner,channel:route,guild:null})
  const ws=discordGateway(config,api,{
    notice:report,
    async online(id) {
      self=id
      if (!alive || stopped) return
      book??=addressBook(store,config,self,!io.config)
      // After a restart she can write first. The owner need not wake her.
      const known=book.resume().find(r=>r.guild===null && r.peer===config.owner)
      if (!known || lane) return
      try {await api.verify(known,self)}
      catch {return report('DM_REFUSED')}
      try {if (!stopped && !lane) open(known.channel)}
      catch (error) {report(failure(error))}
    },
    offline(){},
    normalize(data,bot) {
      if (stopped || data?.guild_id!=null || data?.author?.id!==config.owner) return null
      const event=incoming(data,config,bot,now())
      if (!event) return null
      if (!alive) return event.command || secret(event.text) ? null : event
      if (event.command) {
        const name=event.text.replace(/^！/u,'!')
        event.command=commands.has(name) ? name : /^!\p{Script=Han}{1,6}$/u.test(name) && '!帮助'
        // Do not queue the switch behind a model call.
        if (event.command==='!静音' && event.channel===route) {
          lane?.mute()
          // The rest of a reply that is still arriving. Not for an old command
          // that the gateway delivers again.
          if (!book?.claimed('command-'+event.id)) burst?.abort()
        }
      }
      return secret(event.text) ? {...event,text:'',secret:true} : event
    },
    async accept(events){
      for (const e of events) {
        try {await handle(e)} catch(error) {
          if (passing.includes(error.code??error.message)) throw error
          report('DM_REFUSED')
        }
      }
    },
  },{socketFactory:io.socketFactory,patient:alive})

  const failure=error=>error.code==='LINK' ? 'WORLD_LINK' : 'WORLD_STORAGE'
  // Her avatar is seen by everyone who sees the bot. The owner can rule it out.
  const wear=config.avatar===false ? null : bytes=>live() ? api.avatar(bytes) : {state:'BUSY'}
  // A picture that Discord does not take must not cost the words beside it.
  async function post(channel,key,text,replyTo,picture) {
    const ack=await api.send(channel,key,text,replyTo,picture)
    if (!picture || !ack.notSent || ack.retryable!==false) return ack
    report('PICTURE_LEFT_OUT')
    return api.send(channel,key+':words',text,replyTo)
  }
  function open(channel) {
    route=channel
    const made=nativeLane(ctx,{...options,secret,holds,identity:['discord',self,config.owner,route].join(':'),
      pictures:pictures ? {settings:()=>pictures,wear,show:true,io:io.image,told:record=>report('PICTURE',record)} : undefined,
      contact:alive ? {
        send:({text,id,attachment})=>post(channel,'dsh-native:'+self+':offer:'+id,text,undefined,attachment),
        online:live,
        async prepare() {
          requireWorld(live(),'DISCORD_OFFLINE')
          await api.verify(own(),self)
        }} : undefined})
    // These are private notes. Do not hand them to a new account by mistake.
    if (made.link && !made.link(config.owner,renew)) {
      void made.close()
      throw Object.assign(Error('LINK'),{code:'LINK'})
    }
    lane=made
  }
  // Every outgoing message checks the recipient again right before it leaves.
  // A picture goes with the last part. arrived is called for each part Discord took.
  async function deliver(e,key,parts,{picture,signal,arrived}={}) {
    for (const [i,part] of parts.entries()) {
      if (i && signal && !await breather(part,signal)) return
      const send=async()=>{
        await api.verify(own(),self)
        return live() && !signal?.aborted ? post(route,'dsh-native:'+self+':'+key+e.id+(i ? ':'+i : ''),part,i ? undefined : e.id,
          i===parts.length-1 ? picture : undefined) : null
      }
      let ack=await send()
      // Told to slow down. Nothing was sent, and verifying waits long enough.
      if (ack?.notSent && ack.retryable!==false) ack=await send()
      if (!ack) return
      if (!ack.delivered) return report('DELIVERY_UNCONFIRMED')
      arrived?.()
    }
  }
  // Between two messages of one reply she is seen typing. false when the owner
  // sent !静音, the bridge closed or the connection stayed away.
  async function breather(part,signal) {
    const ms=pauseFor(part,pause)
    if (ms && live() && !signal.aborted) {
      const typing=new AbortController()
      void api.typing(route,AbortSignal.any([signal,typing.signal]))
      try {await wait(ms,undefined,{signal})} catch {/* Called off. */}
      typing.abort()
    }
    // Discord asks for a new connection now and then. The rest waits for it.
    for (let n=0;n<30 && !live() && !stopped && !signal.aborted && ws.status()!=='HALTED';n++)
      try {await wait(500,undefined,{signal})} catch {/* Called off. */}
    return !signal.aborted && live()
  }
  const say=(e,key,text)=>deliver(e,key,pieces(text))
  // Her own replies come as a few short messages, as people write in a chat.
  // Notices, pages and commands stay in one piece.
  async function reply(e,{text,picture}) {
    const parts=config.bubbles===false ? pieces(text) : bubbles(text)
    const mine=burst=new AbortController()
    let sent=0
    try {await deliver(e,'',parts,{picture,signal:mine.signal,arrived:()=>{sent++}})}
    finally {
      if (burst===mine) burst=null
      // She has to know which of her words the owner never saw.
      if (sent && sent<parts.length) {
        lane.broken()
        report('REPLY_CUT')
      }
    }
  }
  async function obey(e) {
    let text
    try {text=await lane.command(e.command)}
    catch {text='（这次没有完成，请稍后再试。）'}
    if (text && !secret(text)) await say(e,'command:',text)
  }
  async function handle(e) {
    if (!live() || e.peer!==config.owner || e.guild!==null) return
    await api.verify(e,self)
    if (!live()) return
    if (!lane) try {open(e.channel)}
    catch (error) {
      report(failure(error))
      if (alive) await say(e,'notice:',error.code==='LINK' ? notices.link : notices.store)
      return
    }
    if (route!==e.channel) return
    book?.save(own(),false)
    if (e.command) {
      // The gateway may deliver an event again after it resumes.
      if (!book.claim('command-'+e.id,now())) return
      // A look ahead can take minutes. Messages must not wait behind it.
      if (e.command==='!检查') jobs=jobs.then(()=>obey(e)).catch(()=>report('DM_REFUSED'))
      else await obey(e)
      return
    }
    if (e.secret) return book.claim('notice-'+e.id,now()) && say(e,'notice:',notices.secret)
    let result
    try {result=await lane.send({id:e.id,text:e.text,local:e.local})}
    catch (error) {
      report('DM_REFUSED')
      if (alive) await say(e,'notice:',error.message==='DSH_TURN' ? notices.failed : notices.refused)
      return
    }
    if (result.state==='REPLIED') await reply(e,result)
  }
  return {ready:ws.ready,status:ws.status,
    drawing:()=>drawingState(pictures,io.image),avatar:()=>!!wear,
    async drain() {await ws.drain();await jobs},
    beat:()=>lane?.beat?.(),
    async close(){
      if (stopped) return
      stopped=true
      burst?.abort()
      ws.close()
      api.close()
      await lane?.close()
      await jobs
      book?.close()
    }}
}
