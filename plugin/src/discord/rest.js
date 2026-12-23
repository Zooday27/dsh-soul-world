import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { containsSecret } from '../security/secret-scan.js'
import { requireWorld } from '../phase2/ledger.js'
import { snowflake,gatewayURL } from './config.js'
import { image } from './identity.js'

const base = 'https://discord.com/api/v10'
const agent = 'DiscordBot (https://github.com/nodejs/undici, '+process.versions.undici+') dsh-soul-world/0.1.0'
const noMentions = {parse:[],replied_user:false}
const rejected = Object.freeze({delivered:false,notSent:true,retryable:false})
const bit = (value,mask) => typeof value === 'string' && /^\d{1,24}$/.test(value) &&
  (BigInt(value) & mask) !== 0n
const view = 1024n
const digest = key => createHash('sha256').update(key).digest('hex').slice(0,24)

async function decode(response) {
  const chunks = []
  let size = 0
  if (!response.body) return null
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 1024*1024) throw Error('DISCORD_SIZE')
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
}

// For private boards (and owner-only chat), require an owner-controlled
// guild, deny everyone, and refuse other View grants and admin bypasses.
export function privateRoom(room,guild,owner,bot) {
  if (room?.type !== 0 || guild?.owner_id !== owner || room.guild_id !== guild.id ||
      !Array.isArray(room.permission_overwrites) || !Array.isArray(guild.roles) ||
      !guild.roles.some(role=>role.id===guild.id)) return false
  const roles = new Set()
  for (const role of guild.roles) {
    if (typeof role.permissions !== 'string' || !/^\d{1,24}$/.test(role.permissions) ||
        bit(role.permissions,8n)) return false
    if (role.managed === true && role.tags?.bot_id === bot) roles.add(role.id)
  }
  let denied = false
  for (const p of room.permission_overwrites) {
    if (typeof p.allow !== 'string' || !/^\d{1,24}$/.test(p.allow)) return false
    if (p.type === 0 && p.id === guild.id && bit(p.deny,view)) denied = true
    if (bit(p.allow,view) && !(p.type === 1 && [owner,bot].includes(p.id)) &&
        !(p.type === 0 && roles.has(p.id))) return false
  }
  return denied
}

export function discordREST(cfg,{fetcher=globalThis.fetch,notice=()=>{},wait=sleep}={}) {
  const controller = new AbortController()
  let retryAt = 0
  const sensitive = text => typeof text !== 'string' || text.includes(cfg.token) || containsSecret(text)
  // One small trial. A single conservative cooldown covers all buckets.
  async function available() {
    const ms = retryAt - Date.now()
    requireWorld(ms <= 30000 && !controller.signal.aborted,'DISCORD_COOLDOWN')
    if (ms > 0) await wait(ms,undefined,{signal:controller.signal})
  }
  // apart is for the profile. Discord may hold that back for hours, and the
  // chat must not wait for it. Pictures get more time to travel than words.
  async function request(method,path,body,apart=false,signal=controller.signal) {
    requireWorld(!controller.signal.aborted,'DISCORD_CLOSED')
    if (Date.now() < retryAt) return {status:429}
    try {
      const headers = {Authorization:'Bot ' + cfg.token, 'User-Agent':agent}
      const form = body instanceof FormData
      if (body && !form) headers['Content-Type']='application/json'
      const response = await fetcher(base+path,{method,headers,redirect:'error',cache:'no-store',credentials:'omit',
        signal:AbortSignal.any([controller.signal,signal,AbortSignal.timeout(form || apart ? 60000 : 8000)]),
        ...(body && {body:form ? body : JSON.stringify(body)})})
      let data
      if (response.ok || response.status === 429 || apart) {
        try { data = await decode(response) } catch { /* Keep status, never expose wire errors. */ }
      } else {
        try { await response.body?.cancel() } catch {}
      }
      let pause
      if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
        const seconds = Number(data?.retry_after ?? response.headers.get('retry-after') ??
          response.headers.get('x-ratelimit-reset-after') ?? 1)
        pause = Number.isFinite(seconds) && seconds>0 ? Math.ceil(seconds*1000) : 1000
        if (!apart || data?.global === true || response.headers.get('x-ratelimit-global') === 'true')
          retryAt = Math.max(retryAt,Date.now() + pause)
      }
      return {status:response.status,data,pause}
    } catch { throw Error('DISCORD_TRANSPORT') }
  }
  async function get(path) {
    for (let attempt=0;attempt<2;attempt++) {
      await available()
      const {status,data} = await request('GET',path)
      if (status===429 && !attempt) continue
      requireWorld(status!==429 && status<500,'DISCORD_BUSY')
      requireWorld(status === 200 && data, status===401 ? 'DISCORD_AUTH' : 'DISCORD_ACCESS')
      return data
    }
  }
  async function discover() {
    const info = await get('/gateway/bot')
    requireWorld(info.session_start_limit?.remaining !== 0 && !(info.shards>1),'DISCORD_SESSION_LIMIT')
    return gatewayURL(info.url)
  }
  async function verify(route,bot,strict=false) {
    const {channel,guild,peer} = route
    requireWorld(snowflake(channel) && snowflake(peer),'DISCORD_SCOPE')
    const room = await get('/channels/'+channel)
    requireWorld(room.id === channel,'DISCORD_SCOPE')
    if (!guild) {
      requireWorld(room.type === 1 && !room.guild_id && room.recipients?.length === 1 &&
        room.recipients[0].id === peer && !room.recipients[0].bot,'DISCORD_DM')
    } else {
      requireWorld(snowflake(guild) && room.type === 0 && room.guild_id === guild &&
        channel === cfg.chat,'DISCORD_ROOM')
      if (strict || cfg.mode === 'owner_only') await privateCheck(room,bot)
    }
    await available()
  }
  async function privateCheck(room,bot) {
    requireWorld(snowflake(room.guild_id) &&
      privateRoom(room,await get('/guilds/'+room.guild_id),cfg.owner,bot),'DISCORD_PRIVATE')
  }
  async function board(channel,bot) {
    requireWorld(snowflake(channel) && [cfg.diary,cfg.discovery].includes(channel),'DISCORD_BOARD')
    const room = await get('/channels/'+channel)
    requireWorld(room.id === channel,'DISCORD_BOARD')
    await privateCheck(room,bot)
    await available()
  }

  // Called synchronously at the final release check. No delayed POST on
  // cooldown. Only a confirmed 429 can re-enter the router's bounded retry.
  async function send(channel,key,text,replyTo,attachment) {
    if (!snowflake(channel) || sensitive(text) || text.length>2000 ||
        (!text.trim() && !attachment) || replyTo !== undefined && !snowflake(replyTo)) return rejected
    const body = {content:text,nonce:digest(key),enforce_nonce:true,allowed_mentions:noMentions,
      ...(replyTo && {message_reference:{message_id:replyTo,channel_id:channel,fail_if_not_exists:true}})}
    let payload = body
    if (attachment) {
      body.attachments = [{id:0,filename:attachment.filename}]
      payload = new FormData()
      payload.set('payload_json',JSON.stringify(body))
      payload.set('files[0]',new Blob([attachment.bytes],{type:attachment.mime}),attachment.filename)
    }
    try {
      const {status,data} = await request('POST','/channels/'+channel+'/messages',payload)
      if (status === 429) { notice('DISCORD_LIMIT');return {delivered:false,notSent:true} }
      if ([400,401,403,404,413].includes(status)) {notice('DISCORD_DENIED');return rejected}
      if (status === 200 && snowflake(data?.id) && data.channel_id === channel) return {delivered:true}
    } catch { /* Lost response after possible acceptance. */ }
    notice('DISCORD_UNKNOWN')
    return {delivered:null}
  }
  // 「正在输入」. Only a courtesy: it is never repeated, a refusal does not hold
  // the words back, and it is called off before they leave.
  async function typing(channel,signal) {
    if (!snowflake(channel)) return false
    try { return (await request('POST','/channels/'+channel+'/typing',undefined,true,signal)).status === 204 }
    catch { return false }
  }
  async function patch(guild,changes) {
    await available()
    const {status} = await request('PATCH',guild ? '/guilds/'+guild+'/members/@me' : '/users/@me',changes,true)
    requireWorld(status === 200,'DISCORD_PROFILE_REFUSED')
    return true
  }
  // What became of a new avatar. Changing it too often is answered with 429 or
  // with a plain 400 that names the reason. UNKNOWN may have gone through.
  async function avatar(bytes) {
    const body = {avatar:image(bytes)}
    try { await available() } catch { return {state:'BUSY'} }
    try {
      const {status,data,pause} = await request('PATCH','/users/@me',body,true)
      if (status === 200) return {state:'DONE'}
      const reasons = data?.errors?.avatar?._errors
      if (status === 429) return {state:'LIMIT',pause}
      if (Array.isArray(reasons) && reasons.some(r=>r?.code === 'AVATAR_RATE_LIMIT')) return {state:'LIMIT'}
      return {state:status>=500 ? 'UNKNOWN' : [400,413].includes(status) ? 'REFUSED' : 'DENIED'}
    } catch { return {state:'UNKNOWN'} }
  }
  return Object.freeze({discover,verify,board,send,typing,patch,avatar,sensitive,
    close:()=>controller.abort()})
}
