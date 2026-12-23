// What the launcher hands to the isolated DSH process. The owner's local file
// is read here, once, and only the few values that process needs go on. No
// value is printed, stored, put on a command line or written into a DSH setting.
import { discordConfig } from '../discord/config.js'
import { flash, officialModel } from '../model/official.js'
import { requireWorld } from '../phase2/ledger.js'
import { localSettings } from '../security/local-settings.js'
import { containsSecret } from '../security/secret-scan.js'

// The stable name always serves the newest Flash, now V4.1-Flash-1214.
const current=name=>/^deepseek-v4\.1-flash(?:-1214)?$/i.test(name) ? flash : officialModel(name)

export function trialSettings({discord=false,file=localSettings()}={}) {
  // Key, model and address come from one source, never from a mixture.
  const source=Object.hasOwn(file,'DEEPSEEK_API_KEY') ? file : process.env
  const key=source.DEEPSEEK_API_KEY?.trim(), base=source.DEEPSEEK_BASE_URL?.trim()
  const model=current(source.DEEPSEEK_MODEL?.trim() || flash)
  requireWorld(key && /^[\x21-\x7e]{12,512}$/.test(key) && /^[a-z0-9._-]{1,64}$/i.test(model) &&
    !model.includes(key) && !containsSecret(model) && process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0' &&
    // The DSH adapter sends the key to the official service and nowhere else.
    (!base || URL.canParse(base) && new URL(base).origin==='https://api.deepseek.com'),'DEEPSEEK_CONFIG')
  const chosen=name=>(process.env[name] || file[name])?.trim()
  const persona=chosen('SOUL_WORLD_PERSONA_FILE')
  const env={DEEPSEEK_API_KEY:key,DEEPSEEK_MODEL:model,...(persona && {SOUL_WORLD_PERSONA_FILE:persona})}
  if (!discord) return env
  const bot=discordConfig(true,file)
  requireWorld(bot,'DISCORD_CONFIG')
  // Where the shared notes are, the written background, and a new account.
  for (const name of ['SOUL_WORLD_DATA_DIR','SOUL_WORLD_HANDOVER_DIR','SOUL_WORLD_NEW_OWNER'])
    if (chosen(name)) env[name]=chosen(name)
  return {...env,DISCORD_BOT_TOKEN:bot.token,ALLOWED_DISCORD_USER_ID:bot.owner,DISCORD_CHAT_MODE:'owner_only',
    ...(!bot.avatar && {DISCORD_ALLOW_PROFILE:'false'}),...(!bot.bubbles && {DISCORD_BUBBLES:'false'}),
    ...(bot.pause!==2000 && {DISCORD_BUBBLE_PAUSE_MS:String(bot.pause)})}
}
