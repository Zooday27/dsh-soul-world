import { existsSync } from 'node:fs'
import { requireWorld } from '../phase2/ledger.js'
import { openPhase6 } from '../phase2/runtime.js'
import { deepSeekConnection,resolveTrialModel } from '../model/deepseek.js'
import { directChannel } from '../phase6/channel.js'
import { allowed,discordConfig,incoming,snowflake } from './config.js'
import { addressBook,digest } from './book.js'
import { discordREST } from './rest.js'
import { discordGateway } from './gateway.js'
import { publicLife,privatePage } from './boards.js'
import { selfProfile,audioFile } from './identity.js'
import { pictureStudio } from './art.js'
import { mockDiscord } from './mock.js'
import { ownerReading } from './handover.js'

const isOwner = (cfg,r) => r.peer===cfg.owner && r.guild===null
const actions = new Set(['!主动开','!静音','!检查','!日记','!发现','!状态','!维护',
  '!发布发现','!发布日记','!画额','!配图日记','!配图发现','!帮助'])
const held = new Set(['RECEIVED','READY','SENDING','RETRY'])
const help = '主人私信命令  '+[...actions].join('  ')

export function openDiscordBot(options={},io={}) {
  const {synthetic,directory,demoDirectory,persona='paint',live=false,localFile=false,
    clock=Date.now,scheduler=true,notice=()=>{},seedream=localFile,handover=localFile} = options
  requireWorld(synthetic===true,'SYNTHETIC_ONLY')
  requireWorld(Object.keys(options).every(k=>['synthetic','directory','demoDirectory','persona',
    'live','localFile','clock','scheduler','notice','seedream','handover'].includes(k)) &&
    [live,localFile,scheduler,seedream,handover].every(v=>typeof v==='boolean') && typeof clock==='function' &&
    typeof notice==='function','DISCORD_CONFIG')
  const config = live && discordConfig(localFile)
  const connection = config && deepSeekConnection({enabled:true,localFile,fetcher:io.modelFetch})
  const mock = connection ? null : mockDiscord(io.demoClock ?? clock)
  const cfg = mock?.config ?? config
  const now = mock ? io.demoClock ?? clock : clock
  const root = mock ? demoDirectory ?? directory : directory
  const api = discordREST(cfg,{fetcher:mock?.fetcher ?? io.fetcher,notice,wait:io.wait})
  const privateText = connection && resolveTrialModel(connection).matches
  const restricted = text => api.sensitive(text) || !!privateText && privateText(text)
  const sensitive = text => restricted(text) || studio.sensitive(text)
  const opened = new Map(), rendering = new Set()
  const abort = new AbortController()
  let ws, book, bot, publicWorld, owner, auto, stopped=false, connected=false
  const online = () => connected && !stopped && ws.status()==='READY'
  const profile = selfProfile(cfg,api,{online,bot:()=>bot,clock:now,sensitive,publish:p=>ws.presence(p)})
  const studio = pictureStudio({live:!!connection && seedream,online,signal:abort.signal,
    profile,privateText:restricted,notice},io.image)

  function timeline() {
    requireWorld(book && !stopped,'DISCORD_OFFLINE')
    return publicWorld ??= publicLife(book.publicPath,persona,now)
  }

  // No user text or user-dependent ranking in this public activity.
  function updateLife() {
    if (!online() || !cfg.presence) return
    const routine = timeline().routine()
    profile.fromLife(routine)
    if (mock || !scheduler) return
    clearTimeout(auto)
    auto = setTimeout(()=>{
      try {updateLife()} catch {notice('DISCORD_PRESENCE')}
    },Math.max(15000,routine.until-now()))
    auto.unref()
  }

  function routeFor({peer,channel,guild}) {
    requireWorld(allowed(cfg,peer) && peer!==bot && snowflake(channel) &&
      (guild===null ? ![cfg.chat,cfg.discovery,cfg.diary].includes(channel) :
        snowflake(guild) && channel===cfg.chat),'DISCORD_SCOPE')
    const route = {peer,channel,guild}
    const key = book.key(route)
    const cached = opened.get(key)
    if (cached) {
      opened.delete(key)
      opened.set(key,cached)
      return cached
    }
    // Serialize incoming batches, bound the number of open SQLite handles.
    // Only the owner's DM can run background timers or send unprompted.
    if (opened.size>=16) {
      const idle = [...opened.keys()].find(k=>opened.get(k)!==owner)
      opened.get(idle).world.close()
      opened.delete(idle)
    }
    const admin = isOwner(cfg,route)
    const accepted = new WeakSet()
    const protocol = mock ? 'discord-demo':'discord'
    const accountId = bot+':'+channel+':'+(guild ?? 'direct')
    const port = directChannel({ownerId:peer,accountId,protocol,
      accepts:e=>accepted.delete(e),sensitive,allowDelay:admin,
      // This route exists only after API verification of the exact DM.
      written:admin && !mock && handover ? ownerReading(cfg,sensitive,notice) : undefined,
      offerAllowed:()=>admin && online(),
      prepare:async offer => {
        requireWorld(online(),'DISCORD_OFFLINE')
        await api.verify(route,bot)
        requireWorld(online(),'DISCORD_OFFLINE')
        if (!admin || !offer?.proactive || !studio.dailyShare) return
        const policy = world.interaction.status()
        requireWorld(policy.settings.enabled && !policy.quiet && policy.date===offer.date &&
          world.status().gateway==='READY','STALE')
        if (!book.claim('illustration-'+offer.date,now())) return
        // The renderer never sees the draft or private chat state. Re-check
        // the destination and the normal P5 ticket after the model wait.
        let attachment
        try { attachment = await studio.illustrate(timeline().routine().activity) }
        catch { notice('SEEDREAM_SKIPPED') }
        requireWorld(online(),'DISCORD_OFFLINE')
        await api.verify(route,bot)
        return attachment
      },
      deliver(packet) {
        requireWorld(online() && packet.to===peer && packet.accountId===accountId &&
          (!packet.proactive || admin),'DISCORD_RECIPIENT')
        return api.send(channel,packet.id,packet.text,packet.replyTo,packet.attachment)
      }})
    const folder = book.directory(route)
    const world = openPhase6({synthetic:true,directory:folder,create:!existsSync(folder),
      channel:port,persona,connection:connection || null,clock:now,scheduler:admin && !mock && scheduler})
    const entry = {world,port,route,admin,
      packet(event) {
        const e = Object.freeze({accountId,kind:'direct',type:'text',senderId:peer,chatId:peer,
          fromSelf:false,messageId:event.id,sentAt:event.at,text:event.text,noCloud:event.local})
        accepted.add(e)
        return e
      }}
    opened.set(key,entry)
    if (admin) owner = entry
    return entry
  }

  async function attach(r) {
    await api.verify(r,bot)
    requireWorld(!stopped,'DISCORD_CLOSED')
    try {
      const entry = routeFor(r)
      await entry.world.ready
      if (online()) await entry.port.connect()
      return entry
    } catch (e) {
      const code = e.code==='PEER' ? 'WORLD_BINDING' :
        ['ISOLATE','UNSAFE_ROOT','ENOENT'].includes(e.code) ? 'WORLD_STORAGE' :
        e.code==='DISCORD_SCOPE' ? 'DISCORD_SCOPE' : 'WORLD_START'
      throw Object.assign(new Error(code),{code})
    }
  }
  function report(error) {
    const code=error.code ?? error.message
    notice(['WORLD_BINDING','WORLD_STORAGE','WORLD_START','DISCORD_SCOPE','DISCORD_DM','DISCORD_AUTH',
      'DISCORD_ACCESS','DISCORD_PRIVATE','DISCORD_ROOM','DISCORD_TRANSPORT','DISCORD_BUSY',
      'DISCORD_COOLDOWN','DISCORD_CLOSED'].includes(code) ? code : 'DISCORD_ATTACH')
  }
  function save(entry) {
    const pending = entry.world.router.history().some(item=>held.has(item.state))
    book.save(entry.route,pending)
  }

  // Board publication is a separate, explicit owner request. No message
  // channel ID, body, user-selected URL or author ID is accepted as input.
  async function publish(kind,illustrated=false) {
    const channel = cfg[kind]
    if (!channel) return '这个专栏还没有配置。'
    if (illustrated && !mock && !studio.enabled) return '绘图未启用，没有发布。'
    const item = await timeline().page(kind)
    if (!item) return '还没有可发布的内容。'
    await api.board(channel,bot)
    requireWorld(online() && !sensitive(item.body),'DISCORD_OFFLINE')
    const key = digest('board',channel,item.key)
    let picture
    if (illustrated) {
      if (book.claimed(key) || book.claimed('image-'+key)) return '这篇已经处理过了，不会重复绘图。'
      if (studio.enabled && !studio.hooks.status().remaining) return '今天的绘图额度已用完，仍可发布纯文字。'
      if (!book.claim('image-'+key,now())) return '这篇已申请过配图。'
      try {
        picture = await studio.illustrate(item.scene)
        requireWorld(mock || !picture.mock,'IMAGE_DISABLED')
        await api.board(channel,bot)
        requireWorld(online(),'DISCORD_OFFLINE')
      } catch {
        return '配图未发布，已停止重试。仍可用 !发布日记 或 !发布发现 发送纯文字。'
      }
    }
    if (!book.claim(key,now())) return '这篇已经处理过了，不会重复发布。'
    const ack = await api.send(channel,key,item.body,undefined,picture)
    return ack.delivered ? '已发布到专栏。' : '没有确认送达，已停止重发。'
  }

  async function command(entry,e) {
    if (!entry.admin || !actions.has(e.text) || !online() ||
        !book.claim('command-'+e.id,now())) return
    const {world,route} = entry
    const interaction = world.interaction
    let body
    try {
      switch (e.text) {
        case '!主动开': interaction.configure({enabled:true});body='已允许我主动私信你。发 !静音 可以关闭。';break
        case '!静音': interaction.configure({enabled:false});body='主动私信已关闭。';break
        case '!检查': {
          const state = await interaction.poll()
          if (state==='SENT' || state==='REPLIED') return
          body = ({DND:'现在是勿扰时段。',OFF:'主动私信已关闭。',CAP:'今天的额度用完了。',
            UNANSWERED:'上条分享还没有回应。',SPACING:'离上次联系太近了。'})[state] ?? '此刻不主动打扰。'
          break
        }
        case '!状态': {
          const s = interaction.status()
          body = '主动私信'+(s.settings.enabled?'已开启':'已关闭')+'，今天已用 '+s.used+'/'+s.settings.limit+' 次。'
          break
        }
        case '!维护': {
          const actions = world.life.maintenance().map(r=>r.action)
          const total = name=>actions.filter(a=>a===name).length
          body = '本私聊的维护记录共 '+actions.length+' 条。待核对 '+total('FLAG')+
            '，重建索引 '+total('REBUILD')+'，撤下失效项 '+total('RETIRE')+'。'
          break
        }
        case '!日记': body = privatePage(world);break
        case '!发现': body = (await timeline().page('discovery'))?.body ?? '今天还没读到合适的内容。';break
        case '!发布发现': body = await publish('discovery');break
        case '!发布日记': body = await publish('diary');break
        case '!配图日记': body = await publish('diary',true);break
        case '!配图发现': body = await publish('discovery',true);break
        case '!画额': {
          const meter = studio.hooks.status()
          body = studio.enabled ? '今天绘图已用 '+meter.used+'/'+meter.cap+' 次，剩余 '+meter.remaining+' 次。'
            : '未启用付费绘图。'
          break
        }
        default: body=help
      }
    } catch { body='本次操作未完成，请检查频道权限和本地状态。' }
    if (online() && !sensitive(body)) await api.send(route.channel,'command-'+e.id,body,e.id)
  }

  async function batch(events) {
    if (stopped) return
    const groups = new Map()
    for (const e of events) {
      if (!book.rate(e,now())) {notice('DISCORD_SLOW');continue}
      const k = book.key(e)
      if (!groups.has(k)) groups.set(k,[])
      groups.get(k).push(e)
    }
    for (const rows of groups.values()) {
      if (stopped) break
      const first = rows[0]
      let entry
      try { entry=await attach(first) }
      catch (error) {
        // Don't commit the resume cursor over a temporary permission
        // read failure. Redelivery keeps the same SQLite origin key.
        if (['DISCORD_TRANSPORT','DISCORD_BUSY','DISCORD_COOLDOWN'].includes(error.code ?? error.message))
          throw error
        report(error)
        continue
      }
      book.save(entry.route,true)
      let messages=[]
      async function deliver() {
        if (!messages.length) return
        const results = await entry.world.onBacklog(messages)
        messages=[]
        for (const row of results) notice(row.code ?? row.state)
      }
      for (const e of rows.sort((a,b)=>a.at-b.at)) {
        if (stopped) return
        if (e.command) {await deliver();await command(entry,e)}
        else messages.push(entry.packet(e))
      }
      await deliver()
      if (!stopped) save(entry)
    }
  }

  async function start(id) {
    bot = id
    book ??= addressBook(root,cfg,bot,!!connection)
    connected=true
    for (const r of book.resume()) {
      if (!online()) return
      try { save(await attach(r)) } catch (e) { report(e) }
    }
    if (cfg.presence || cfg.diary || cfg.discovery) timeline()
    profile.reset()
    updateLife()
  }

  // Host-only adjunct for ONE confirmed owner-DM reply. The renderer
  // receives text and a cancel signal, not a bot handle or destination.
  async function sendVoice(message,render) {
    requireWorld(cfg.audio && online() && owner && snowflake(message) && typeof render==='function','DISCORD_AUDIO_OFF')
    const {world,route} = owner
    const key = digest('audio',route.channel,message)
    requireWorld(!rendering.has(key) && !book.claimed(key),'DISCORD_AUDIO_SPENT')
    rendering.add(key)
    try {
      const task = world.router.withSpoken(message,null,(text,epoch)=>({
        epoch,result:render({voice:'mai_jp',text,signal:abort.signal})}))
      const audio = audioFile(await task.result)
      await api.verify(route,bot)
      return world.router.withSpoken(message,task.epoch,()=>{
        requireWorld(online() && book.claim(key,now()),'DISCORD_AUDIO_SPENT')
        return api.send(route.channel,key,'',message,audio)
      })
    } finally { rendering.delete(key) }
  }

  // Do not queue a kill behind an in-flight A2 call. Only the previously
  // verified owner DM has this path. The normal command still records and
  // acknowledges the request in order.
  function normalize(data,id) {
    const event = incoming(data,cfg,id,now())
    if (event?.command && event.text==='!静音' && owner && event.channel===owner.route.channel &&
        !book.claimed('command-'+event.id) && owner.world.interaction.status().settings.enabled)
      owner.world.interaction.configure({enabled:false})
    return event
  }
  ws = discordGateway(cfg,api,{
    online:start,notice,accept:batch,normalize,
    offline() { connected=false;for (const entry of opened.values()) entry.port.disconnect() },
  },{socketFactory:mock?.socketFactory ?? io.socketFactory,timers:io.timers,random:io.random})
  return Object.freeze({
    mode:mock?'offline':'discord',access:cfg.mode,status:ws.status,ready:ws.ready,
    profile:profile.hooks,images:studio.hooks,sendVoice,drain:ws.drain,
    ...(mock && {take:mock.take,async type(...args) {
      requireWorld(await ws.ready && online(),'DISCORD_OFFLINE')
      mock.type(...args)
      await ws.drain()
      updateLife()
    }}),
    close() {
      if (stopped) return
      stopped=true
      clearTimeout(auto)
      abort.abort()
      ws.close()
      api.close()
      for (const entry of opened.values()) entry.world.close()
      opened.clear()
      publicWorld?.close()
      book?.close()
    },
  })
}
