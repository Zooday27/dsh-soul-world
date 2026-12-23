// A stand-in Desktop host around the real entry point. Synthetic text only.
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mountDesktop } from '../../src/native/desktop.js'
import { peerBinding } from '../../src/chat/text-bridge.js'
import { openLedger } from '../../src/phase2/ledger.js'
import { snapshot } from '../../src/phase2/policy.js'
import { personalClass } from '../../src/phase2/safety.js'
import { insertItem } from '../../src/phase2/writer.js'
import { socialConfig,stageJournal } from '../../src/phase3/journal.js'
import { journal } from '../../src/phase5/context.js'

export function sandbox(t) {
  const dir=mkdtempSync(join(tmpdir(),'desktop-unit-'))
  const closes=[]
  t.after(()=>{
    for (const close of closes) close()
    const base=resolve(tmpdir())
    assert.equal(resolve(dir,'..'),base)
    rmSync(dir,{recursive:true,maxRetries:4})
  })
  return {root:dir,closes}
}

// agents and services stand for what else the host offers, for tests of days
// of her own.
export function shell(t,{root,closes}=sandbox(t),label='owner',{create,services={}}={}) {
  const effects=[],listeners=new Map(),agents=new Map(),log=[],hooks=[],provided={}
  let registry,context
  const home=join(root,'host')
  const config={dataDir:join(root,'world'),handoverDir:'',personaFile:''}
  const profileContext={name:'desktop',home,dir:join(home,label)}
  mountDesktop({
    profileContext,
    effect:init=>effects.push(init()),
    on:(type,listener)=>listeners.set(type,listener),
    inject:(names,hook)=>hooks.push({names,hook}),
    agents:{get:id=>agents.get(id),turnBoundaryOf:s=>s.boundary,create},
    get:name=>services[name],provide:(name,service)=>{provided[name]=service},
    tools:{include:r=>{registry=r}},
    systemPrompt:{context:c=>{context=c}},
    logger:{warn:line=>log.push(line)},
  },config)
  const stop=()=>{for(const fn of effects.splice(0).reverse()) fn()}
  closes.push(stop)
  const emit=(key,e)=>listeners.get('agent/'+key)?.(e)
  function session(header={}) {
    const agent={id:randomUUID(),session:{header:{cwd:root,...header},boundary:{lastTurn:0}}}
    const boundary=agent.session.boundary
    agents.set(agent.id,agent)
    const command=(text='普通请求',src={},turn=boundary.lastTurn+1)=>{
      Object.assign(boundary,{openTurnStartSeq:turn,lastTurn:turn})
      emit('inbox/claimed',{agent,turn,message:{role:'user',content:[{type:'text',text}],
        source:{kind:'user',rpcId:randomUUID(),...src}}})
    }
    const tool=key=>registry.get('soul_'+key,agent)
    const call=async(key,args={})=>JSON.parse(await tool(key).execute(args,{agent}))
    const facts=()=>context.text({agent})
    return {agent,command,tool,call,facts,names:()=>registry.getAll(agent).map(t=>t.name)}
  }
  // The presets this entry would hand to the host.
  async function presets() {
    const made=[]
    for (const {names,hook} of hooks) if (names.includes('agentPresets'))
      await hook({agentPresets:{register:async d=>{made.push(d);return ()=>{}}}}).next()
    return made
  }
  // What the pages in the window ask the plugin, and whether DSH may add its own form.
  function page() {
    let auto
    const effect=run=>run(), routes=new Map()
    for (const {names,hook} of hooks) {
      if (names.includes('connection')) hook({effect,connection:{fetch:{register:r=>{routes.set(r.path,r);return ()=>{}}}}})
      if (names.includes('settings')) hook({effect,settings:{configure:p=>{auto=p.auto;return ()=>{}}}})
    }
    const send=(path,body,rest='')=>routes.get(path).fetch(new Request('http://127.0.0.1'+path+rest,body===undefined ? {} : {method:'POST',body}))
    const ask=body=>send('/api/soul-world',body)
    return {route:routes.get('/api/soul-world'),routes,auto,ask,look:async draft=>(await ask(draft && JSON.stringify(draft))).json(),
      // The dashboard. view gives what one part of it shows.
      send:body=>send('/api/soul-world/view',body),
      view:async(part,more)=>(await send('/api/soul-world/view',JSON.stringify({part,...more}))).json(),
      picture:name=>send('/api/soul-world/picture',undefined,'?name='+encodeURIComponent(name))}
  }
  const identity=createHash('sha256').update('soul-desktop-v1:'+profileContext.dir).digest('hex')
  const store=join(config.dataDir,'desktop-'+identity.slice(0,16))
  return {config,profileContext,root,session,stop,emit,registry,log,presets,page,identity,store,provided,listeners}
}

// Rows past every check of the plugin, as something else might have left them.
// The store must be closed while this runs.
export function appendRaw({store,identity},bodies) {
  const social=socialConfig({})
  social.material=personalClass
  const ledger=openLedger(store,false,peerBinding(identity),true)
  try {
    return ledger.change('SOCIAL',1,cut=>{
      const view=snapshot({...cut,own:personalClass}), rows=[], put=journal(view,rows,social)
      const ids=bodies.map(([type,body])=>put(type,body,Date.now()))
      return {result:ids,write:(db,seq,operation)=>{
        for (const r of rows) insertItem(db,[r.id,r.kind,r.text,JSON.stringify(r.inputs),JSON.stringify(r.controls),
          0,r.thread,r.prior,r.origin,r.created,seq,r.material,null],undefined,operation)
      }}
    })
  } finally { ledger.close() }
}

// Notes that each go back to the one before, further than any reader follows.
// The journal itself would not write the last ones.
export function appendLong({store,identity},most) {
  const ledger=openLedger(store,false,peerBinding(identity),true)
  try {
    ledger.change('SOCIAL',1,cut=>{
      const first=snapshot({...cut,own:personalClass}).rows.size+1
      return {write:(db,seq,operation)=>{
        for (let id=first;id<first+most;id++) insertItem(db,[id,'memory',JSON.stringify({text:`链条第 ${id-first+1} 条。`,type:'p5-dsh-memory'}),JSON.stringify([id===first ? 1 : id-1]),'[]',
          0,id,null,'p3:p5-dsh-memory:'+id,Date.now(),seq,personalClass,null],undefined,operation)
      }}
    })
  } finally { ledger.close() }
}

// Notes as ce4d0246 wrote them: each one a child of the note before it,
// which was in the context, plus what the journal reads from its words.
// The store must be closed while this runs.
export function appendOldChain({store,identity},texts) {
  const social=socialConfig({})
  social.material=personalClass
  const ledger=openLedger(store,false,peerBinding(identity),true)
  try {
    let parents=[]
    for (const text of texts) parents=[ledger.change('SOCIAL',1,cut=>{
      const view=snapshot(cut), rows=[]
      const id=journal(view,rows,social)('dsh-relationship',{text},Date.now(),parents)
      stageJournal(view,rows,[{actor:'role',id,text,created:Date.now()}],social,()=>{})
      return {result:id,write:(db,seq,operation)=>{
        for (const r of rows) insertItem(db,[r.id,r.kind,r.text,JSON.stringify(r.inputs),JSON.stringify(r.controls),
          0,r.thread,r.prior,r.origin,r.created,seq,r.material,null],undefined,operation)
      }}
    })]
  } finally { ledger.close() }
}
