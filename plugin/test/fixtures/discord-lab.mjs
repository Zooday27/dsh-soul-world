import { randomUUID } from 'node:crypto'
import { mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { completion,epoch } from './phase6-lab.mjs'
import { openDiscordBot } from '../../src/index.js'
import { demo as D } from '../../src/discord/mock.js'
export { D }
export const base = 'https://discord.com/api/v10'
export const resumeURL = 'wss://gateway-us-east1-b.discord.gg'
export const gatewayURL = 'wss://gateway.discord.gg'
export const identify = s => ({op:0,s,t:'READY',
  d:{user:{id:D.bot,bot:true},session_id:'mock-session',resume_gateway_url:resumeURL}})
export function socket(send) {
  const s = new EventTarget()
  s.readyState=1
  s.close=()=>{s.readyState=3}
  s.send=bytes=>send(JSON.parse(bytes))
  s.frame=frame=>s.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(frame)}))
  s.lose=code=>s.dispatchEvent(Object.assign(new Event('close'),{code}))
  return s
}
export function config(mode='owner_only') {
  return {token:randomUUID(),owner:D.owner,mode,peers:new Set([D.friend]),chat:D.chat,
    diary:D.diary,discovery:D.discovery}
}
export function clearEnv() {
  for (const k of Object.keys(process.env))
    if (/^(ALLOWED_DISCORD_|DISCORD_|DEEPSEEK_)/i.test(k)) delete process.env[k]
}
export function environment(t,mode='owner_only') {
  clearEnv()
  t.after(clearEnv)
  Object.assign(process.env,{
    DISCORD_BOT_TOKEN:randomUUID(), ALLOWED_DISCORD_USER_ID:D.owner, ALLOWED_DISCORD_USER_IDS:D.friend,
    DISCORD_CHAT_MODE:mode, DISCORD_CHAT_CHANNEL_ID:D.chat, DISCORD_DIARY_CHANNEL_ID:D.diary,
    DISCORD_DISCOVERY_CHANNEL_ID:D.discovery,DEEPSEEK_API_KEY:randomUUID(),
  })
}
export function privateACL(id) {
  return {type:0,id,guild_id:D.guild,permission_overwrites:[
    {type:0,id:D.guild,allow:'0',deny:'1024'}, {type:1,id:D.bot,allow:'1024',deny:'0'}]}
}
export function room(id) {
  const peer = new Map([[D.dm,D.owner],[D.friendDM,D.friend],[D.guestDM,D.guest]]).get(id)
  return peer ? {type:1,id,recipients:[{id:peer}]} : privateACL(id)
}
export const guild = () => ({id:D.guild,owner_id:D.owner,roles:[{id:D.guild,permissions:'0'}]})
export function event(text,{who=D.owner,server=false,id='100000000000000099',at=epoch,extra={}}={}) {
  return {type:0,author:{id:who},content:text,id,timestamp:new Date(at).toISOString(),
    channel_id:server?D.chat:who===D.owner?D.dm:who===D.friend?D.friendDM:D.guestDM,
    ...(server && {guild_id:D.guild}), ...extra}
}
export async function lab(t,opts={}) {
  environment(t,opts.mode)
  Object.assign(process.env,opts.env)
  const directory = mkdtempSync(join(tmpdir(),'discord-test-'))
  let at=epoch,bot,s,seq,serial=200000000000000001n
  let authenticated=true
  const calls=[],prompts=[],posts=[],notices=[],presence=[],sockets=[]
  t.after(()=>{
    bot?.close()
    rmSync(directory,{recursive:true,force:true,maxRetries:4})
  })
  const io={
    ...(opts.imageFetch && {image:{fetcher:opts.imageFetch,directory,clock:()=>at}}),
    async fetcher(url,init) {
      authenticated &&= /^DiscordBot \(https:\/\/.+, \d+\./.test(init.headers['User-Agent']) &&
        url.startsWith(base+'/') && init.headers.Authorization ===
        'Bot '+process.env.DISCORD_BOT_TOKEN && init.redirect==='error'
      const path = url.slice(base.length)
      const body = init.body instanceof FormData ? init.body : init.body ? JSON.parse(init.body) : undefined
      calls.push({path,body,method:init.method})
      if (path==='/gateway/bot') return Response.json({url:gatewayURL,shards:1,session_start_limit:{remaining:100}})
      if (init.method==='PATCH') return opts.patch?.(body,path) ?? Response.json({id:D.bot})
      const [,resource,id,action] = path.split('/')
      if (resource==='guilds') return Response.json(opts.guild?.() ?? guild())
      if (resource!=='channels') throw Error('unexpected')
      if (!action) return Response.json(opts.room ? await opts.room(id) : room(id))
      if (action!=='messages' || init.method!=='POST') throw Error('unexpected')
      posts.push({id,body})
      return opts.post?.(body,id,posts.length) ?? Response.json({id:String(++serial),channel_id:id})
    },
    socketFactory(url) {
      s=socket(({op,d})=>{
        if (op===2 || op===6) {
          authenticated &&= d.token===process.env.DISCORD_BOT_TOKEN &&
            url===(op===2?gatewayURL:resumeURL)+'/?v=10&encoding=json'
          queueMicrotask(()=>s.frame(op===2 ? identify(++seq):{op:0,t:'RESUMED',s:++seq}))
        }
        if (op===1) s.frame({op:11})
        if (op===3) presence.push(d)
      })
      sockets.push(s)
      queueMicrotask(()=>s.frame({op:10,d:{heartbeat_interval:40000}}))
      return s
    },
    modelFetch(url,init) {
      authenticated &&= url==='https://api.deepseek.com/chat/completions' &&
        init.headers.Authorization==='Bearer '+process.env.DEEPSEEK_API_KEY
      prompts.push(JSON.parse(init.body))
      return opts.model?.(prompts.at(-1),prompts.length) ?? completion('我在看雨。')
    },
  }
  async function open() {
    bot?.close()
    seq=0
    bot=openDiscordBot({directory,synthetic:true,live:true,localFile:!!opts.localFile,scheduler:false,seedream:!!opts.imageFetch,handover:!!opts.handover,
      clock:()=>at,notice:code=>notices.push(code)},io)
    if (!await bot.ready) throw Error('startup failed')
  }
  function emit(text,options={}) {
    const d=event(text,{at,id:String(++serial),...options})
    s.frame({op:0,t:'MESSAGE_CREATE',s:++seq,d})
    return d.id
  }
  async function say(text,options) {
    const id=emit(text,options)
    await bot.drain()
    return id
  }
  await open()
  return {directory,open,calls,prompts,posts,notices,presence,sockets,emit,say,
    get auth(){return authenticated},get bot(){return bot},get ws(){return s},
    get now(){return at},advance(ms){at+=ms}}
}
