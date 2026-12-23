// The browser half of the two pages without a browser. A very small React
// stands in, enough for the hooks they use. The values, the host's answers and
// what DSH accepts are up to the test. The real window is scripts/page-test.mjs
// and scripts/dashboard-test.mjs.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source=file=>readFileSync(new URL('../../src/client/'+file,import.meta.url),'utf8')
// timers holds what the page has asked for later, by the time it wants to wait.
export function load(file='settings.js',later) {
  const made=[], heard=new Map(), cells=new Map(), effects=[], timers=new Map()
  let path='', index=0, ids=0, dirty=false
  const cell=init=>{
    const key=path+'#'+index++
    if (!cells.has(key)) cells.set(key,init())
    return cells.get(key)
  }
  const react={
    // A change is worked out when the page is drawn again, as late as React may do it.
    useState(init) {
      const c=cell(()=>({value:init,todo:[]}))
      for (const next of c.todo.splice(0)) c.value=typeof next==='function' ? next(c.value) : next
      return [c.value,next=>{c.todo.push(next);dirty=true}]
    },
    useRef:init=>cell(()=>({current:init})), useId:()=>cell(()=>({id:'f'+ ++ids})).id,
    useEffect(run,deps) {
      const c=cell(()=>({}))
      if (c.deps && deps.every((d,i)=>Object.is(d,c.deps[i]))) return
      c.deps=deps
      effects.push(()=>{c.off?.();c.off=run()})
    },
    useSyncExternalStore(subscribe,read) {
      cell(()=>({off:subscribe(()=>{dirty=true})}))
      return read()
    },
  }
  const element=(type,props,key)=>({type,props,key})
  const modules={react,'react/jsx-runtime':{jsx:element,jsxs:element},'@deepseek-ai/dsh-client-ui-primitives/client':Object.fromEntries(
    ['Button','Switch','IconRefreshOutlineRegular','IconSearchOutlineRegular','ImageLightbox','Input','Pill','SegmentedTabs','Tag'].map(name=>[name,name]))}
  let timer=0
  const start=(run,wait)=>{timers.set(++timer,{run,wait});return timer}, stop=id=>timers.delete(id)
  const window={__ModuleLoader__:{load:r=>made.push(r)},addEventListener:(type,run)=>heard.set(type,run),removeEventListener:type=>heard.delete(type),
    document:{hidden:false},setTimeout:start,setInterval:start,clearTimeout:stop,clearInterval:stop}
  runInNewContext(source(file),{window,URL})
  const half=made[0].factory(Object.assign(name=>{
    if (!Object.hasOwn(modules,name)) throw Error('MODULE '+name)
    return modules[name]
  },{async:later}))
  function draw(node,at) {
    if (Array.isArray(node)) return node.map((n,i)=>draw(n,at+'/'+(n?.key ?? i)))
    if (!node || typeof node!=='object') return node
    if (typeof node.type==='function') {
      const place=[path,index]
      path=at+'/'+node.type.name
      index=0
      const drawn=node.type(node.props)
      const inside=path
      ;[path,index]=place
      return draw(drawn,inside)
    }
    return {...node,props:{...node.props,children:draw(node.props.children,at+'/'+node.type)}}
  }
  return {made,half,heard,timers,window,
    // Draws until nothing has changed for a while, as a window does.
    async settle(Page,props={}) {
      for (let i=0,quiet=0;i<200;i++) {
        dirty=false
        const tree=draw(element(Page,props),'')
        for (const run of effects.splice(0)) run()
        await new Promise(go=>setImmediate(go))
        quiet=dirty ? 0 : quiet+1
        if (quiet===6) return tree
      }
      throw Error('RESTLESS')
    }}
}

export const all=(node,test)=>Array.isArray(node) ? node.flatMap(n=>all(n,test)) : !node || typeof node!=='object' ? [] :
  [...(test(node) ? [node] : []),...all(node.props.children,test)]
export const words=node=>Array.isArray(node) ? node.map(words).join('') : node && typeof node==='object' ? words(node.props.children) :
  ['string','number'].includes(typeof node) ? String(node) : ''

// One window with the page open.
export function pageLab({value={},writable=true,look={},check={},accept=()=>true,describe=async()=>({ok:true}),status=200,visit}={}) {
  const lab=load(), listeners=new Set(), sent=[], asked=[]
  let state={status:'ready',writable,revision:1,value:{autonomy:false,personaFile:'',seedreamFile:'',handoverDir:'',dataDir:'',...value}}
  const f={sent,asked,look,check,accept,status,
    change(next) {
      state={...state,...next,revision:state.revision+1,value:{...state.value,...next.value}}
      for (const run of listeners) run()
    }}
  const form={subscribe:run=>{listeners.add(run);return ()=>listeners.delete(run)},snapshot:()=>state,
    async mutate(ops) {
      // Values made in the page's own realm are compared as plain ones.
      ops=JSON.parse(JSON.stringify(ops))
      sent.push(...ops)
      const ok=await f.accept(ops)
      if (ok) f.change({value:Object.fromEntries(ops.map(o=>[o.path[0],o.op==='set' ? o.value : o.path[0]==='autonomy' ? false : '']))})
      return ok
    }}
  const Page=lab.half.pageOf({form,describe,visit,async ask(draft) {
    asked.push(draft && JSON.parse(JSON.stringify(draft)))
    if (f.status==='gone') throw Error('NETWORK')
    return new Response(f.status===200 ? JSON.stringify(draft ? Object.fromEntries(Object.keys(draft).map(k=>[k,f.check[k] ?? null])) : f.look) : null,{status:f.status})
  }})
  const field=(tree,key)=>all(tree,n=>n.props['data-field']===key)[0]
  return Object.assign(f,{lab,form,
    draw:props=>lab.settle(Page,props),
    async lines(key) {return all(field(await f.draw(),key),n=>n.props.className==='soulw-line').map(n=>n.props['data-state']+' '+words(n))},
    async input(key) {return all(field(await f.draw(),key),n=>n.type==='input')[0].props},
    async button(key,name) {return all(field(await f.draw(),key),n=>n.type==='Button' && words(n)===name)[0]?.props},
    async toggle() {return all(field(await f.draw(),'autonomy'),n=>n.type==='Switch')[0].props},
    async type(key,text) {(await f.input(key)).onChange({target:{value:text}})},
    async enter(key) {
      all(field(await f.draw(),key),n=>n.type==='form')[0].props.onSubmit({preventDefault(){}})
      await f.draw()
    }})
}
