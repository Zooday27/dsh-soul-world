import {randomUUID} from 'node:crypto'
import {readFileSync,lstatSync,realpathSync} from 'node:fs'
import {isAbsolute,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {requireWorld} from '../phase2/ledger.js'
import {nativeLane} from './session.js'
import {nativeDiscord} from './discord.js'
import {checkedStore} from './store.js'

const parent=fileURLToPath(new URL('../../data',import.meta.url))
export function isolatedHome(value) {
  try {return checkedHome(value)} catch {throw Error('DSH_HOME')}
}

function checkedHome(value) {
  requireWorld(typeof value==='string' && isAbsolute(value),'DSH_HOME')
  const home=resolve(value)
  requireWorld(!home.startsWith('\\\\') && resolve(home,'..')===parent &&
    /^dsh053-[a-zA-Z0-9-]+$/.test(home.slice(parent.length+1)) &&
    realpathSync.native(home)===home,'DSH_HOME')
  const marker=join(home,'synthetic-053')
  const st=lstatSync(marker)
  requireWorld(st.isFile() && st.nlink===1 && st.size===9 && readFileSync(marker,'utf8')==='synthetic','DSH_HOME')
  return home
}

export function mountNative(ctx,config,registry) {
  const home=isolatedHome(process.env.DSH_HOME)
  requireWorld(config?.synthetic===true && Object.keys(config).every(k=>
    ['personaFile','world','identity','handoverDir','model'].includes(k) ? typeof config[k]==='string' :
      ['synthetic','handover','discord','scheduler','alive','renew','pictures'].includes(k) && typeof config[k]==='boolean'),'DSH_CONFIG')
  requireWorld(!config.model || /^[a-z0-9._-]{1,64}$/i.test(config.model),'DSH_CONFIG')
  // The store of the Desktop plugin. It outlives this process and its home.
  requireWorld(!config.world || config.discord && /^[0-9a-f]{64}$/.test(config.identity),'DSH_CONFIG')
  const shared=config.world && {directory:checkedStore(config.world),identity:config.identity}
  const secrets=['DISCORD_BOT_TOKEN','DEEPSEEK_API_KEY'].map(key=>process.env[key]).filter(Boolean)
  const options={home,...(shared && {shared,renew:config.renew===true}),...(config.model && {model:config.model}),
    handover:config.handover,handoverDir:config.handoverDir ?? '',scheduler:config.scheduler,personaFile:config.personaFile,secret:s=>secrets.some(t=>s.includes(t))}
  ctx.effect(()=>{
    // At the console she can only be heard while somebody listens.
    let listener,watcher
    const contact=config.alive && !config.discord ? {online:()=>!!listener,
      async send({text}) {listener(text);return {delivered:true}}} : undefined
    const local=config.discord ? null : nativeLane(ctx,{...options,identity:'owner-console',contact})
    let discord
    try {
      if (config.discord) discord=nativeDiscord(ctx,{...options,alive:config.alive,pictures:config.pictures===true,notice:(...news)=>watcher?.(...news)})
      const service=Object.freeze({
        send:async text=>{
          requireWorld(local,'DISCORD_ONLY')
          return local.send({id:randomUUID(),text})
        },
        tools:()=>local?.tools()??[],
        ready:discord?.ready??Promise.resolve(true),
        discordStatus:()=>discord?.status()??'OFF',
        drawing:()=>discord?.drawing()??null,
        avatar:()=>discord?.avatar()??false,
        watch:fn=>{watcher=fn},
        ...(contact && {command:local.command,beat:local.beat,listen:fn=>{listener=fn}}),
      })
      ctx.provide('soulWorld',service)
      registry.set(ctx,{native:service})
    } catch (e) {
      void local?.close()
      void discord?.close()
      throw e
    }
    return async ()=>{
      registry.delete(ctx)
      await Promise.all([local?.close(),discord?.close()])
    }
  },'soulWorld.native')
}
