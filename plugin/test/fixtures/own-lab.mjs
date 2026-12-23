// A stand-in DSH host and a mock Discord around the real lane and bridge. The
// clock is set by hand. mind() plays the model. Synthetic text only.
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import { mockDiscord } from '../../src/discord/mock.js'
import { nativeDiscord } from '../../src/native/discord.js'

// 2026-12-22 at a UTC+8 wall-clock time.
export const clock=(h,m=0,d=22)=>Date.UTC(2026,11,d,h-8,m)

// hung is a tool that the host puts on every agent itself, as DSH does with its
// computer control. roots says whether an agent may keep a tool list of its own.
export function host(mind,{hung,roots=true}={}) {
  const sessions=[]
  const ctx={get:name=>ctx.services[name],services:{tools:{getAll:agent=>sessions.find(s=>s.agent===agent).offered()}},logger:{warn:line=>ctx.log.push(line)},log:[],
    agents:{async create({sessionId,agentOptions,meta,setup}) {
      const tools=new Map(), contexts=[], sections=[], events=[], asked=[]
      let job, stop, root, restricted=false
      const agent={id:sessionId,status:'idle',session:{header:{...meta},get seq(){return events.length},
        readEvents:from=>events.slice(from)},
        followup(m) {
          const turn=events.length+1, text=m.content[0].text
          asked.push(text)
          const over=new Promise((_,reject)=>{stop=()=>reject(Error('CANCELLED'))})
          over.catch(()=>{})
          const call=async(name,args={})=>JSON.parse(await tools.get('soul_'+name).execute(args,{agent,signal:AbortSignal.timeout(5000)}))
          const facts=contexts.map(c=>c.text({agent})).join('\n')
          events.push({type:'turn/start',data:{turn}})
          job=Promise.race([Promise.resolve().then(()=>mind({text,call,facts,tools,agent,kind:m.source.kind,session,sessions})),over])
            .then(reply=>events.push({type:'assistant/message',data:{turn,message:{content:[{type:'text',text:reply ?? '好'}]}}},
              {type:'turn/end',data:{turn,reason:{kind:'completed'}}}))
        },whenIdle:()=>job,cancel(){stop?.()}}
      const session={agent,agentOptions,meta,tools,sections,asked,events,get restricted(){return restricted},
        offered:()=>root ? root.getAll() : [...tools.values()]}
      setup({tools:{register:t=>tools.set(t.name,t),restrict:({allow})=>{
        restricted=allow.length===0 && tools.size===0
      },...(roots && {setRoot:r=>{root=r}})},systemPrompt:{section:s=>sections.push(s),suppressRuntimeContext(){},
        context:c=>{if (c.required!==false) contexts.push(c)}}},agent)
      if (hung) tools.set(hung,{name:hung})
      sessions.push(session)
      return {agent,dispose:async()=>{agent.closed=true;stop?.()}}
    }}}
  return {ctx,sessions}
}

export const page='雨落在不同的叶子上，声音高低不一样，大片的荷叶最低沉。'+
  '屋檐滴水的节奏慢，听久了容易犯困，所以很多人喜欢枕着雨声睡。窗玻璃上的雨点最碎，像有人在翻书。'
export const webOf=({sources,fetched=[],searched=[],body=page,status=200,url}={})=>({searched,fetched,
  async search({query}) {
    searched.push(query)
    return {truncated:false,sources:sources ?? [{url:'https://www.example.com/rain',title:'雨声为什么好听',snippet:'一篇讲雨声的短文，从屋檐说到树叶，也说到荷叶。'}]}
  },
  async fetch(request) {
    fetched.push(request.url)
    return {url:url ?? request.url,statusCode:status,truncated:false,body:{kind:'text',content:body}}
  }})

export async function lab(t,mind=()=>'好',{at=clock(14,5),web=webOf(),options={},wrap=x=>x,...tools}={}) {
  const home=mkdtempSync(join(tmpdir(),'own-'))
  const {ctx,sessions}=host(input=>f.mind(input),tools)
  ctx.services.web=web
  let first=200000000000000000n
  const f={at,home,ctx,sessions,web,mind,
    now:()=>f.at,
    async open(extra={}) {
      await f.bridge?.close()
      first+=1000000n
      f.demo=mockDiscord(f.now,first)
      f.bridge=nativeDiscord(ctx,{home,secret:()=>false,scheduler:false,alive:true,clock:f.now,...options,...extra},
        {...wrap(f.demo),now:f.now})
      if (!await f.bridge.ready) throw Error('OFFLINE')
      await f.bridge.drain()
    },
    async tell(text,...rest) {
      f.demo.type(text,...rest)
      await f.bridge.drain()
      return f.sent()
    },
    sent:()=>f.demo.take().map(m=>m.text),
    beat:()=>f.bridge.beat(),
    // Her private sessions are the ones without the chat's full tool set.
    own:()=>sessions.filter(s=>s.restricted), chats:()=>sessions.filter(s=>!s.restricted),
    rows(type) {
      const dir=readdirSync(home).find(n=>n.startsWith('soul-'))
      if (!dir) return []
      const db=new DatabaseSync(join(home,dir,'main.sqlite'),{readOnly:true})
      try {
        return db.prepare('SELECT id,kind,parents,body,created FROM p2_items ORDER BY id').all()
          .map(r=>({...r,parents:JSON.parse(r.parents),...(r.body?.startsWith('{') && JSON.parse(r.body))}))
          .filter(r=>!type || r.type===type)
      } finally {db.close()}
    }}
  t.after(async()=>{
    await f.bridge?.close()
    rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  await f.open()
  return f
}

// A chat turn in which she notes three small things, then the switch.
export async function awake(f) {
  const mind=f.mind
  f.mind=async({call})=>{
    for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) await call('remember',{text})
    return '下午好。'
  }
  await f.tell('下午好')
  f.mind=mind
  return (await f.tell('!主动开'))[0]
}
