import { requireWorld } from '../phase2/ledger.js'
import { checkNarrative } from '../phase2/safety.js'
import { checkIdentity } from '../identity/semantic.js'
import { snowflake } from './config.js'

// These helpers are privileged, opt-in host calls only. No message,
// command, tool or model output can select a PATCH operation or filename.
// The one exception is her own avatar in the DSH bridge, see native/pictures.js.
export function image(bytes) {
  if (bytes === null) return null
  requireWorld(bytes instanceof Uint8Array && bytes.length >= 12 && bytes.length <= 4*1024*1024,'DISCORD_IMAGE')
  const data = Buffer.from(bytes)
  const head = data.toString('hex',0,8)
  const mime = head === '89504e470d0a1a0a' ? 'png' : head.startsWith('ffd8ff') ? 'jpeg' :
    head.startsWith('474946383761') || head.startsWith('474946383961') ? 'gif' : null
  requireWorld(mime,'DISCORD_IMAGE')
  return 'data:image/'+mime+';base64,'+data.toString('base64')
}

function line(value,limit,sensitive) {
  requireWorld(typeof value==='string' && value.trim() && value.length<=limit &&
    !/[\p{Cc}\p{Cf}]|@everyone|@here|<[@#]|https?:/iu.test(value) && !sensitive(value) &&
    !/\d+\.\d+/.test(value) && checkIdentity(value).allowed,'DISCORD_PROFILE_TEXT')
  checkNarrative(value)
  return value
}
function profile(patch,guild,sensitive) {
  const fields = guild ? ['nick','avatar','banner','bio'] : ['username','avatar']
  requireWorld(patch && Object.getPrototypeOf(patch) === Object.prototype &&
    Object.keys(patch).length && Reflect.ownKeys(patch).every(k=>fields.includes(k)),'DISCORD_PROFILE')
  const body = {}
  for (const [name,value] of Object.entries(patch)) {
    if (name==='avatar' || name==='banner') body[name] = image(value)
    else if (guild && value===null) body[name] = null
    else {
      body[name] = line(value,name==='bio'?190:32,sensitive)
      if (name==='username') requireWorld(value.length>=2,'DISCORD_PROFILE_TEXT')
    }
  }
  return body
}

export function selfProfile(cfg,api,{online,bot,publish,clock,sensitive}) {
  let last='', changed=-Infinity
  function presence({activity,status='online',type=4}={}) {
    requireWorld(cfg.presence && online(),'DISCORD_PRESENCE_OFF')
    requireWorld(['online','idle','dnd'].includes(status) && [0,2,3,4,5].includes(type),'DISCORD_STATUS')
    const text = line(activity,100,sensitive)
    const item = type===4 ? {type,name:'Custom Status',state:text} : {type,name:text}
    const data = {since:null,status,afk:false,activities:[item]}
    const stamp = JSON.stringify(data)
    if (stamp===last || clock()-changed<15000) return false
    if (!publish(data)) return false
    last = stamp
    changed = clock()
    return true
  }
  async function globalProfile(patch) {
    requireWorld(cfg.profile && online(),'DISCORD_PROFILE_OFF')
    return api.patch(null,profile(patch,false,sensitive))
  }
  async function preflight(guild) {
    requireWorld(cfg.profile && online(),'DISCORD_PROFILE_OFF')
    if (guild === undefined) return
    requireWorld(cfg.chat && snowflake(guild),'DISCORD_GUILD')
    await api.verify({guild,channel:cfg.chat,peer:cfg.owner},bot())
    requireWorld(online(),'DISCORD_OFFLINE')
  }
  async function guildProfile(guild,patch) {
    requireWorld(cfg.profile && online(),'DISCORD_PROFILE_OFF')
    requireWorld(cfg.chat && snowflake(guild),'DISCORD_GUILD')
    const body = profile(patch,true,sensitive)
    await preflight(guild)
    return api.patch(guild,body)
  }
  return { hooks:Object.freeze({globalProfile,guildProfile,presence}),
    preflight,
    reset() {last='';changed=-Infinity},
    fromLife(routine) {
      const rest = routine.availability === '休息中'
      return presence({activity:routine.activity,status:rest?'idle':'online'})
    }}
}

export function audioFile(bytes) {
  requireWorld(bytes instanceof Uint8Array && bytes.length>=12 && bytes.length<=8*1024*1024,'DISCORD_AUDIO')
  const data = Buffer.from(bytes)
  const head = data.toString('ascii',0,4)
  if (head==='RIFF' && data.toString('ascii',8,12)==='WAVE')
    return {filename:'mai_jp.wav',mime:'audio/wav',bytes:data}
  if (head==='OggS') return {filename:'mai_jp.ogg',mime:'audio/ogg',bytes:data}
  if (head.startsWith('ID3') || (data[0]===255 && (data[1] & 224)===224))
    return {filename:'mai_jp.mp3',mime:'audio/mpeg',bytes:data}
  throw Error('DISCORD_AUDIO')
}
