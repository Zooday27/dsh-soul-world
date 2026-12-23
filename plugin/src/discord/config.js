import { localSettings } from '../model/deepseek.js'
import { requireWorld } from '../phase2/ledger.js'

// Snowflakes must survive JSON and SQLite without a Number roundtrip.
export const snowflake = value => typeof value === 'string' &&
  /^[1-9][0-9]{16,19}$/.test(value) && BigInt(value) < 2n ** 64n

function flag(value) {
  requireWorld(value === undefined || value === 'true' || value === 'false','DISCORD_CONFIG')
  return value === 'true'
}

export function discordConfig(useFile,file) {
  // Do not let a local checkout supply additional recipients under a
  // process token or silently widen a process-level access policy.
  const names = ['DISCORD_BOT_TOKEN','ALLOWED_DISCORD_USER_ID','ALLOWED_DISCORD_USER_IDS',
    'DISCORD_CHAT_MODE','DISCORD_CHAT_CHANNEL_ID','DISCORD_DIARY_CHANNEL_ID',
    'DISCORD_DISCOVERY_CHANNEL_ID','DISCORD_PRESENCE','DISCORD_ALLOW_PROFILE','DISCORD_ALLOW_AUDIO',
    'DISCORD_BUBBLES','DISCORD_BUBBLE_PAUSE_MS']
  const env = !useFile || names.some(k=>Object.hasOwn(process.env,k)) ? process.env : file ?? localSettings()
  const {DISCORD_BOT_TOKEN:token,ALLOWED_DISCORD_USER_ID:owner,
    DISCORD_CHAT_CHANNEL_ID:chat,DISCORD_DIARY_CHANNEL_ID:diary,
    DISCORD_DISCOVERY_CHANNEL_ID:discovery,DISCORD_CHAT_MODE:mode='owner_only'} = env
  if (!token || !owner) return null
  const peers = (env.ALLOWED_DISCORD_USER_IDS || '').split(',').map(s=>s.trim()).filter(Boolean)
  const channels = [chat,diary,discovery].filter(Boolean)
  requireWorld(/^[A-Za-z0-9_.-]{24,256}$/.test(token) && snowflake(owner) &&
    ['owner_only','allowlist','open'].includes(mode) && peers.every(snowflake) &&
    channels.every(snowflake) && new Set(channels).size === channels.length &&
    process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0','DISCORD_CONFIG')
  // Several short messages instead of one page, and the longest pause between.
  const pause = env.DISCORD_BUBBLE_PAUSE_MS || '2000'
  requireWorld(/^\d{1,4}$/.test(pause) && Number(pause)<=5000,'DISCORD_CONFIG')
  return {token,owner,chat,diary,discovery,mode,peers:new Set(peers),
    bubbles:!env.DISCORD_BUBBLES || flag(env.DISCORD_BUBBLES),pause:Number(pause),
    presence:flag(env.DISCORD_PRESENCE),profile:flag(env.DISCORD_ALLOW_PROFILE),
    // In the DSH bridge she may change her own avatar unless this says false.
    avatar:env.DISCORD_ALLOW_PROFILE !== 'false',audio:flag(env.DISCORD_ALLOW_AUDIO)}
}

export const allowed = (cfg,user) => snowflake(user) && (user === cfg.owner ||
  cfg.mode === 'open' || (cfg.mode === 'allowlist' && cfg.peers.has(user)))

// The authenticated Gateway is the sole ingress. Never use mentions,
// nicknames, embeds, forwarded messages or quoted text as identity or input.
export function incoming(d,cfg,self,now) {
  const id = d?.author?.id
  if (!allowed(cfg,id) || id === self || d.author.bot || d.author.system || d.webhook_id ||
      d.application_id || d.message_snapshots?.length || d.attachments?.length ||
      ![0,19].includes(d.type) || !snowflake(d.id) || !snowflake(d.channel_id) ||
      typeof d.content !== 'string' || d.content.length > 2000 || !d.content.trim()) return null
  const guild = d.guild_id ?? null
  if (guild !== null && (!snowflake(guild) || d.channel_id !== cfg.chat)) return null
  if (guild === null && (d.member || [cfg.chat,cfg.diary,cfg.discovery].includes(d.channel_id))) return null
  const stamp = typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN
  if (!Number.isSafeInteger(stamp) || stamp < 0 || stamp > now + 5000) return null
  const text = d.content.trim()
  const local = text.startsWith('/本地 ')
  const command = !local && /^[!！/]/.test(text)
  if (command && (id !== cfg.owner || guild !== null)) return null
  return {peer:id,channel:d.channel_id,guild,id:d.id,at:Math.min(stamp,now),
    text:local ? text.slice(4).trim() : text,local,command}
}

export function gatewayURL(value) {
  let url
  try { url = new URL(value) } catch { throw Error('DISCORD_GATEWAY') }
  requireWorld(url.protocol === 'wss:' && /^gateway(?:-[a-z0-9-]+)?\.discord\.gg$/.test(url.hostname) &&
    !url.port && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/',
    'DISCORD_GATEWAY')
  return url.origin + '/?v=10&encoding=json'
}
