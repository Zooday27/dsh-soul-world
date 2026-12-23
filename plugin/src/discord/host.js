import { requireWorld } from '../phase2/ledger.js'
import { openDiscordBot } from './session.js'

export const name = 'dsh-soul-world-discord'
export const inject = []

// No RPC, agent tool, token, owner operations or synthetic ingress in live mode.
export function apply(ctx,config) {
  requireWorld(typeof ctx?.effect==='function' && typeof ctx.provide==='function','DSH_CONTEXT')
  requireWorld(config?.synthetic===true && typeof config.directory==='string' &&
    Object.keys(config).every(k=>['synthetic','directory','persona','live','seedream','handover'].includes(k)),'DISCORD_CONFIG')
  ctx.effect(()=>{
    const bot = openDiscordBot({...config,demoDirectory:config.directory+'-offline'})
    try {
      ctx.provide('soulWorldDiscord',Object.freeze({
        mode:bot.mode,ready:bot.ready,status:bot.status,
        ...(bot.mode==='offline' && {type:bot.type,take:bot.take}),
      }))
      return bot.close
    } catch {
      bot.close()
      throw Error('DISCORD_MOUNT')
    }
  })
}
