// What scripts/page-test.mjs brings into the host process it starts. Loaded
// before anything else it keeps that process on this computer. As a row of the
// disposable profile it lets the test start one of her private moments and hold
// a chat, through the same services as the window.
import {existsSync,readFileSync,rmSync,writeFileSync,appendFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {syncBuiltinESMExports} from 'node:module'
import dns from 'node:dns'
import net from 'node:net'

const here=h=>!h || h==='localhost' || h==='::1' || h==='0.0.0.0' || /^127\.\d+\.\d+\.\d+$/.test(h)
function refuse(host) {
  // Only that somebody tried. The dead proxy of the test stands for every address.
  try {appendFileSync(process.env.SW064_TRIED,host+'\n')} catch { /* Nowhere to write, refused all the same. */ }
  return Object.assign(Error('OFFLINE'),{code:'ECONNREFUSED'})
}
if (process.env.SW064_TRIED && !globalThis.soulWorldOffline) {
  globalThis.soulWorldOffline=true
  const connect=net.Socket.prototype.connect, lookup=dns.lookup, later=dns.promises.lookup
  net.Socket.prototype.connect=function(...args) {
    const first=Array.isArray(args[0]) ? args[0][0] : args[0]
    const {host,port,path}=first && typeof first==='object' ? first : {port:first,host:typeof args[1]==='string' ? args[1] : ''}
    if (path || here(host) && Number(port)!==9) return connect.apply(this,args)
    const error=refuse(host)
    process.nextTick(()=>this.destroy(error))
    return this
  }
  dns.lookup=(host,options,done)=>{
    if (typeof options==='function') [options,done]=[{},options]
    if (here(host)) return lookup.call(dns,host,options,done)
    const error=refuse(host)
    process.nextTick(()=>done(error))
  }
  dns.promises.lookup=async(host,...rest)=>{
    if (here(host)) return later.call(dns.promises,host,...rest)
    throw refuse(host)
  }
  syncBuiltinESMExports()
}

export const name='soul-world-page-test'
export function apply(ctx,{file,cwd}) {
  const chats={}
  const does={
    visit:async()=>ctx.get('soulWorldLife').visit(),
    async chat({agentPreset,text}) {
      const control=ctx.get('sessionController')
      const {sessionId}=chats[agentPreset]??=await control.create({cwd,agentPreset})
      await control.prompt({sessionId,requestId:randomUUID(),mode:'queue',content:[{type:'text',text}]},new AbortController().signal)
      await ctx.get('agents').get(sessionId).whenIdle()
      return 'DONE'
    },
  }
  const timer=setInterval(async()=>{
    if (!existsSync(file+'.in')) return
    const {what,...args}=JSON.parse(readFileSync(file+'.in','utf8'))
    rmSync(file+'.in')
    writeFileSync(file+'.out',await does[what](args).catch(error=>'FAILED '+error?.message))
  },50)
  ctx.effect(()=>()=>clearInterval(timer))
}
