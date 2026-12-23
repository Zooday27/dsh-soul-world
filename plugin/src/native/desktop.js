import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { openDesktopJournal } from '../phase2/runtime.js'
import { day } from '../phase4/calendar.js'
import { readNotesDirectory } from '../discord/handover.js'
import { containsSecret } from '../security/secret-scan.js'
import { soulDefinitions } from './tools.js'
import { localOnly,personaReader,provideChat } from './chat.js'
import { heartbeat } from './heart.js'
import { privateMoment } from './solo.js'
import { lookAt,providePage } from './page.js'
import { dashboard } from './dashboard.js'
import { drawingState,pictureStudio } from './pictures.js'
import { ensureStore,localDirectory,patiently,presence,profileIdentity,storeName,usualFolder } from './store.js'

export { localDirectory }
const value=field=>(field?.get?.() ?? field ?? '').trim()
const enabled=field=>(field?.get?.() ?? field)===true
const nearby=10*60000

function ownerMessage(message) {
  const source=message?.source
  return message?.role==='user' && source?.kind==='user' && !source.principal &&
    typeof source.rpcId==='string' && source.rpcId.length>0 &&
    Array.isArray(message.content) && message.content.every(p=>p.type!=='text' ||
      (typeof p.text==='string' && !containsSecret(p.text) && !localOnly(p.text)))
}

// An ordinary Desktop RPC claims its user message before ToolStep.capture.
// Tool visibility and context both follow that exact agent and open turn.
export function mountDesktop(ctx,config={}) {
  const profile=ctx.profileContext
  if (profile.name!=='desktop') return
  const identity=profileIdentity(profile.dir)
  const active=new WeakMap()
  const denied=new WeakMap()
  const report=line=>ctx.logger?.warn?.('Soul World: '+line)
  const heard=new WeakMap()
  let store,settings,closed=false,last=-Infinity,trouble={}
  // The owner's setting is the switch for days of her own. A !静音 in Discord
  // holds here too. Switching the setting off and on again lifts it.
  let was=enabled(config.autonomy)
  function own() {
    const now=!closed && enabled(config.autonomy), before=was
    was=now
    if (!now) return false
    try {
      const {journal}=opened()
      if (!before && journal.muted()) journal.lift()
      return !journal.muted()
    } catch {return false}
  }
  const notice=()=>{if (!closed && enabled(config.autonomy)!==was) own()}
  const watch=setInterval(notice,2000)
  watch.unref()
  // DSH says when a setting has changed. So a quick off and on counts as well.
  ctx.on('loader/volatile-update',notice)
  function location() {
    const custom=value(config.dataDir)
    const base=custom || usualFolder()
    return {base,notes:value(config.handoverDir)}
  }
  function ensure() {
    const loc=location()
    if (store && loc.base===settings.base && loc.notes===settings.notes) return store
    store?.close()
    store=null
    const base=localDirectory(loc.base,profile,true)
    const path=join(base,storeName(identity))
    ensureStore(path,identity)
    // Her days are the setting's business, whether or not she is muted.
    const opened=patiently(()=>openDesktopJournal(path,false,identity,()=>!closed && enabled(config.autonomy)))
    settings=loc
    store=Object.assign(opened,{path,near:presence(path,'desktop'),away:presence(path,'discord')})
    trouble={}
    return store
  }
  // A store that does not open hides the tools. Say why, once, without a path.
  function opened() {
    try {return ensure()}
    catch (error) {
      const code=/^[A-Z_]{2,32}$/.test(error?.code ?? error?.message) ? error.code ?? error.message : 'ERROR'
      const {base}=location()
      if (code!==trouble.code || base!==trouble.base) report('store not opened: '+code)
      trouble={code,base}
      throw error
    }
  }
  const current=agent=>{
    const t=active.get(agent)
    const loc=location()
    if (closed || !t || !store || store!==t.store || agent.lifetimeSignal?.aborted ||
        loc.base!==settings.base || loc.notes!==settings.notes || ctx.agents.get(agent.id)!==agent)
      throw Error('SCOPE')
    const boundary=ctx.agents.turnBoundaryOf(agent.session)
    if (boundary.openTurnStartSeq==null || boundary.lastTurn!==t.turn) throw Error('SCOPE')
    t.store.journal.check(t)
    return t
  }
  // Every call goes to the store that the turn was opened with.
  const journal=Object.fromEntries(['inspect','save','album','fits','called','claimAvatar','holdAvatar','dress']
    .map(name=>[name,(t,...args)=>t.store.journal[name](t,...args)]))
  // Pictures lie in the same store. There is no Discord on this side, so she
  // can have one drawn here and put it on there.
  const studio=pictureStudio({folder:()=>join(opened().path,'media'),settings:()=>value(config.seedreamFile),refuse:localOnly,
    told:({result,stage,status})=>report('drawing '+[result,stage,status].filter(Boolean).join(' '))})
  const {tools,context}=soulDefinitions({journal,current,secret:localOnly,report,studio,readNotes:()=>{
    const path=localDirectory(settings.notes,profile)
    return readNotesDirectory(path,localOnly)
  }})
  const visible=agent=>{
    const turn=active.get(agent)
    if (!turn || closed || !store || turn.store!==store) return []
    return settings.notes ? tools : tools.filter(t=>t.name!=='soul_handover')
  }
  const persona=personaReader(()=>value(config.personaFile),{report,profile})
  // Her private moments are DSH sessions of their own on the default model.
  // The host does not list them. They never touch a chat that is open.
  const around=()=>Date.now()-Math.max(last,store?.away.last() ?? -Infinity)<nearby
  const model=()=>ctx.get?.('agentDefaultModel')?.currentSelection()
  const heart=heartbeat({seed:identity,on:own,report,busy:around,
    spent:date=>opened().journal.spent(date),
    run:(moment,signal)=>privateMoment({ctx,journal:opened().journal,persona,now:Date.now,secret:localOnly,report,studio,
      model:model(),web:ctx.get?.('web'),meta:{origin:'subagent'}},moment,signal)})
  ctx.provide?.('soulWorldLife',Object.freeze({beat:heart.beat,visit:heart.visit}))
  ctx.effect(()=>()=>{
    closed=true
    clearInterval(watch)
    heart.close()
    store?.close()
    store=null
  },'soulWorld.desktop')
  ctx.on('agent/inbox/claimed',({agent,message,turn})=>{
    if (closed || message?.role!=='user' || denied.get(agent)===turn) return
    const previous=active.get(agent)
    active.delete(agent)
    try {
      const header=agent.session.header
      if (header.origin==='subagent' || !header.cwd || !ownerMessage(message) ||
          ctx.agents.get(agent.id)!==agent) {
        denied.set(agent,turn)
        return
      }
      last=Date.now()
      const world=opened()
      world.near.mark(last)
      if (previous?.turn===turn && previous.store===world) active.set(agent,previous)
      // Parent 1 is the profile anchor. DSH owns the chat, so the plugin
      // never records a duplicate transcript or invents inbound messages.
      else active.set(agent,{turn,store:world,input:1,mark:world.journal.check(),seen:new Set([1]),calls:0,notes:[]})
    } catch { /* A closed or invalid store must not interrupt the host conversation. */ }
  })
  ctx.on('agent/status',({agent,status})=>{
    if (status!=='idle') return
    const turn=active.get(agent)
    active.delete(agent)
    if (turn?.last) heard.set(agent,turn.last)
    try {if (turn?.wish) turn.store.journal.told(turn.wish.id)} catch { /* She may bring it up once more. */ }
  })
  ctx.on('agent/disposed',({agent})=>active.delete(agent))
  // Outside a live turn, or with a closed store, there is no state to show.
  const state=input=>{try { return context.text(input) } catch { return '' }}
  // What was said in Discord since this chat last looked, so that she does not
  // have to be told twice. Only in her own kind of chat, never in a work session.
  const elsewhere=agent=>{
    const turn=active.get(agent)
    if (!turn) return ''
    try {
      turn.talk??=turn.store.journal.recent(turn,{talk:true,from:Date.now()-3*day,most:10,after:heard.get(agent) ?? 0,aside:true})
      const lines=turn.talk.join('\n')
      return lines && !localOnly(lines) && !containsSecret(lines) ? '在 Discord 聊过的：\n'+lines : ''
    } catch { return '' }
  }
  // One thing she has been wanting to tell, only in her own kind of chat.
  const wish=agent=>{
    const turn=own() && active.get(agent)
    if (!turn) return ''
    try {
      if (turn.wish===undefined) turn.wish=turn.store.journal.wish()
      return turn.wish ? '想告诉对方：'+turn.wish.text : ''
    } catch { return '' }
  }
  // For the two pages in the window. A DSH without a window lacks what is behind
  // them, and then nothing is registered.
  const settled=()=>({autonomy:!closed && enabled(config.autonomy),...Object.fromEntries(
    ['personaFile','seedreamFile','handoverDir','dataDir'].map(name=>[name,value(config[name])]))})
  const look=ask=>lookAt({profile,identity,usual:usualFolder(),model,failed:heart.failed,world:()=>opened().journal,
    trouble:()=>trouble.base===location().base ? trouble.code : undefined,settings:settled(),...ask})
  // Looking at a store that is not there yet does not make one.
  function standing() {
    if (closed) return null
    try {
      if (!existsSync(join(localDirectory(location().base,profile),storeName(identity)))) return null
    } catch (error) {
      if (error.code==='ENOENT') return null
      throw error
    }
    return opened()
  }
  providePage(ctx,{look:draft=>look({draft}),...dashboard({look:day=>look({fields:['dataDir'],...(day && {world:()=>day})}),settings:settled,store:standing,
    folder:()=>location().base,studio,drawing:()=>drawingState(value(config.seedreamFile))})})
  provideChat(identity,{persona,state:input=>[state(input),elsewhere(input.agent),wish(input.agent)].filter(Boolean).join('\n')})
  // Keep the shipped web-only Chat preset intact. This extra normal
  // Desktop preset needs no workspace or shell tools. Like the shipped one,
  // it can compact a very long chat.
  ctx.inject(['agentPresets'],async function* (scope) {
    yield await scope.agentPresets.register({
      id:'soul-world',name:'心世界聊天',order:5,
      description:'私人对话，仅开放心世界工具。',
      plugins:[
        {id:'soul-chat',name:'dsh-soul-world/src/native/chat.js',config:{profile:identity}},
        {id:'soul-tools',name:'@deepseek-ai/dsh-tool-registry-native',config:{allow:tools.map(t=>t.name)}},
        {id:'compaction',name:'cordis:group',group:true,isolate:{compaction:true},config:[
          {id:'compaction-basic',name:'@deepseek-ai/dsh-compaction-basic'},
          {id:'command-compact',name:'@deepseek-ai/dsh-command-compact'}]},
      ],
    })
  })
  ctx.tools.include({
    getAll:visible,
    get:(name,agent)=>visible(agent).find(t=>t.name===name)
  })
  ctx.systemPrompt.context({...context,text:state})
}
