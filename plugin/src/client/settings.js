// The settings page 「Soul World · 心世界」 in DSH Desktop. Unlike everything
// else in src this runs in the window. DSH serves the file as it is, so it has
// the one form that the window's loader takes, a script that hands over a
// factory. Reading and writing go through DSH's own configuration service. That
// checks a value, writes the configuration file and applies the change at once.
// The line under each field comes from src/native/page.js. The page 「心世界」 in
// the sidebar is registered here as well. It stands in client.dashboard.js.
window.__ModuleLoader__.load({id:'dsh-soul-world',factory:require=>{
  const {jsx,jsxs}=require('react/jsx-runtime')
  const {useEffect,useId,useRef,useState,useSyncExternalStore}=require('react')
  const {Button,Switch}=require('@deepseek-ai/dsh-client-ui-primitives/client')

  const title='Soul World · 心世界', short='心世界', entry='soulworld', id='soul-world'
  const groups=[
    {name:'角色',fields:[
      {key:'personaFile',label:'人物说明',sample:'例如 D:\\我的资料\\人物说明.md',
        hint:'角色是谁，由这份文件说了算，用在「心世界聊天」里。填 .md 或 .txt 文件的完整路径，全文会交给当前模型。留空时只用一句中性设定。',
        saved:'下一条消息起生效，不用重启，也不用新开会话。',cleared:'下一条消息起改用中性设定。'},
      {key:'handoverDir',label:'书面背景文件夹（可选）',sample:'例如 D:\\我的资料\\背景',
        hint:'放 Markdown 背景资料的文件夹，角色需要时会查几句。只放可以交给当前模型看的内容。留空就不查。',
        saved:'下一条消息起生效。',cleared:'下一条消息起不再查。'}]},
    {name:'画图',fields:[
      {key:'seedreamFile',label:'绘图设置文件（可选）',sample:'例如 D:\\我的资料\\.env.local',
        hint:'写有 SEEDREAM 设置的 .env.local，就是 Discord 窗口用的那一个。密钥只留在那个文件里。每画一张都会计费，张数和 Discord 合计。留空就不能画新图片。',
        saved:'马上生效。',cleared:'现在不能画新图片了，存下的图片都还在。'}]},
    {name:'记忆库',fields:[
      {key:'dataDir',label:'记忆库位置（可选）',sample:'留空就用默认位置',
        hint:'放记忆库的文件夹。留空时用默认位置，和 Discord 窗口是同一个库。一般不用改。',
        saved:'请新开一个会话再聊。原来的记录留在原处，不会搬过去。Discord 窗口要把 .env.local 里的 SOUL_WORLD_DATA_DIR 也填成这个文件夹，两边才会继续共用。',
        cleared:'改回默认位置了，请新开一个会话再聊。'}]},
  ]

  // Explorer copies a path with quotation marks around it.
  const tidy=text=>text.trim().replace(/^["“”'](.*)["“”']$/,'$1').trim()
  // Why DSH did not take a change. A file that somebody broke by hand blocks every later one.
  function refusal(message='') {
    if (!/failed to (?:parse|read)|must be a (?:top-level YAML array|mapping)|must be a YAML/i.test(message))
      return '没有保存，DSH 没有接受这次修改。现在显示的是原来的值，请再试一次。'
    const line=/at line (\d+)/.exec(message)?.[1]
    return `没有保存。DSH 的配置文件${line ? `第 ${line} 行附近` : ''}写坏了，现在什么设置都存不进去，重开 DSH 也会启动失败。请点 DSH 设置右上角的「打开配置文件」，改好或删掉那几行，再回来保存。`
  }

  function Line({state,children}) {
    return jsx('p',{className:'soulw-line','data-state':state,children})
  }

  // What was said about storing a value ends when somebody else changes it.
  // mine names the value that is about to be stored here.
  function useNote(value) {
    const own=useRef(value), [note,setNote]=useState(null)
    useEffect(()=>{
      if (value!==own.current) setNote(null)
      own.current=value
    },[value])
    return [note,setNote,next=>{own.current=next}]
  }

  function PathField({field,value,look,check,write,locked}) {
    const name=useId(), seen=useRef(value), [note,setNote,mine]=useNote(value)
    const [draft,setDraft]=useState(value), [busy,setBusy]=useState(false)
    // Changed elsewhere, such as in the file. Follow it, unless something has been typed here.
    useEffect(()=>{
      const before=seen.current
      seen.current=value
      setDraft(d=>d===before ? value : d)
    },[value])
    const next=tidy(draft), changed=next!==value, off=locked || busy
    async function save(text) {
      mine(text)
      setBusy(true)
      setNote(null)
      // What cannot be used is not stored, so what worked until now goes on working.
      const found=text ? await check(field.key,text) : null
      const problem=found?.state==='bad' ? '没有保存。'+found.text+(value ? '原来的设置没有变。' : '') : await write(field.key,text)
      setBusy(false)
      if (problem) return setNote({state:'bad',text:problem})
      setDraft(text)
      setNote({state:'saved',text:'已保存。'+(text ? field.saved : field.cleared)})
    }
    return jsxs('div',{className:'soulw-field','data-field':field.key,children:[
      jsx('label',{className:'soulw-label',htmlFor:name,children:field.label}),
      jsx('p',{className:'soulw-hint',id:name+'-hint',children:field.hint}),
      jsxs('form',{className:'soulw-entry',onSubmit:e=>{e.preventDefault();if (changed && !off) save(next)},children:[
        jsx('input',{id:name,type:'text',className:'soulw-input',spellCheck:false,autoComplete:'off',value:draft,title:value,placeholder:field.sample,
          disabled:locked,readOnly:busy,'aria-describedby':name+'-hint '+name+'-look',onChange:e=>{setDraft(e.target.value);setNote(null)}}),
        jsx(Button,{type:'submit',variant:'outline',disabled:!changed || off,children:busy ? '保存中' : '保存'}),
        changed ? jsx(Button,{variant:'ghost',disabled:off,onClick:()=>{setDraft(value);setNote(null)},children:'还原'}) :
          value && jsx(Button,{variant:'ghost',disabled:off,onClick:()=>save(''),children:'清空'}),
      ]}),
      jsxs('div',{role:'status',id:name+'-look',children:[
        changed && !note && !busy && jsx(Line,{state:'wait',children:'改了还没存。点「保存」或按回车。'}),
        note && jsx(Line,{state:note.state,children:note.text}),
        !changed && look && jsx(Line,{state:look.state,children:(look.state==='bad' ? '用不了。' : '')+look.text}),
      ]}),
    ]})
  }

  function OwnTime({on,look,write,locked}) {
    const name=useId(), [note,setNote,mine]=useNote(on), [busy,setBusy]=useState(false)
    async function flip(next) {
      mine(next)
      setBusy(true)
      setNote(null)
      const problem=await write('autonomy',next)
      setBusy(false)
      setNote(problem ? {state:'bad',text:problem} : {state:'saved',text:next ? '已保存，马上生效。' : '已保存，已经停下。记下的内容都还在。'})
    }
    return jsxs('div',{className:'soulw-field','data-field':'autonomy',children:[
      jsxs('div',{className:'soulw-row',children:[
        jsx('span',{className:'soulw-label',children:'自己的时间'}),
        jsx(Switch,{checked:on,disabled:locked || busy,label:'自己的时间',describedBy:name+'-hint '+name+'-look',onChange:flip}),
      ]}),
      jsx('p',{className:'soulw-hint',id:name+'-hint',children:'默认关闭。打开后，DSH 开着的时候，角色每天最多有四次自己的时间，记一点生活，搜索网页看点感兴趣的，晚上写日记。用默认模型，会产生少量用量。'}),
      jsxs('div',{role:'status',id:name+'-look',children:[
        note && jsx(Line,{state:note.state,children:note.text}),
        on && look && jsx(Line,{state:look.state,children:look.text}),
      ]}),
    ]})
  }

  // form is the entry's shared value and write queue, describe asks the host again.
  // visit goes to the page in the sidebar, close leaves wherever this one stands.
  const pageOf=({form,describe,visit,ask=draft=>fetch('api/soul-world',draft && {method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify(draft)})})=>function SoulWorldSettings({close}) {
    const state=useSyncExternalStore(form.subscribe,form.snapshot)
    const [look,setLook]=useState({}), [here,setHere]=useState(true), alive=useRef(true)
    async function refresh() {
      try {
        const answer=await ask()
        if (!alive.current) return
        // The window of another profile, where the plugin itself stays idle.
        setHere(answer.status!==404)
        if (answer.ok) setLook(await answer.json())
      } catch { /* Only the lines under the fields are missing then. */ }
    }
    useEffect(()=>{
      alive.current=true
      refresh()
      // Back from the editor, where a file may have changed.
      window.addEventListener('focus',refresh)
      return ()=>{
        alive.current=false
        window.removeEventListener('focus',refresh)
      }
    },[state.revision])
    // Without an answer the value is stored all the same. The line under it tells later.
    async function check(key,value) {
      try {
        const answer=await ask({[key]:value})
        return answer.ok ? (await answer.json())[key] : null
      } catch {return null}
    }
    // Gives nothing when saved, otherwise what to tell the owner.
    async function write(key,value) {
      try {
        if (await form.mutate([value ? {op:'set',path:[key],value} : {op:'unset',path:[key]}])) {
          await refresh()
          return
        }
        const now=await describe()
        return refusal(now.ok ? '' : now.error.message)
      } catch {return '没有保存，和 DSH 后台的连接断了。请稍后再试。'}
    }
    if (state.status!=='ready') return jsx('p',{className:'soulw-hint',children:state.status==='loading' ? '正在读取设置…' : '心世界现在没有运行。请在「插件」里打开它。'})
    const locked=!state.writable || !here
    return jsxs('div',{className:'soulw-page',children:[
      jsxs('div',{children:[
        jsx('h2',{className:'soulw-title',children:title}),
        jsx('p',{className:'soulw-hint',children:here ? '在这里改，会直接存进 DSH 的配置文件，不用手写，也不用重启。这里只管桌面版，Discord 窗口看它自己的 .env.local。' :
          '心世界只在 DSH 桌面版里运行，在这里改不了设置。'}),
        !state.writable && jsx(Line,{state:'bad',children:'DSH 的设置现在是只读的，改不了。'}),
        here && visit && jsx('div',{className:'soulw-entry',children:jsx(Button,{variant:'outline',size:'sm',onClick:()=>{visit();close?.()},children:'看近况、记忆和图片'})}),
      ]}),
      jsxs('section',{className:'soulw-group',children:[
        jsx('h3',{children:'生活'}),
        jsx('div',{className:'soulw-card',children:jsx(OwnTime,{on:state.value.autonomy===true,look:look.autonomy,write,locked})}),
      ]}),
      ...groups.map(group=>jsxs('section',{className:'soulw-group',children:[
        jsx('h3',{children:group.name}),
        jsx('div',{className:'soulw-card',children:group.fields.map(field=>
          jsx(PathField,{field,value:state.value[field.key] ?? '',look:look[field.key],check,write,locked},field.key))}),
      ]},group.name)),
    ]})
  }

  function Icon({size=16}) {
    return jsxs('svg',{width:size,height:size,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',strokeWidth:1.2,strokeLinecap:'round','aria-hidden':true,
      children:[jsx('circle',{cx:8,cy:8,r:4.4}),jsx('path',{d:'M3.9 9.7C2 10.9 1 12 1.4 12.7c.8 1.3 5-.3 8.7-2.8 3.4-2.3 5.2-4.7 4.5-5.7-.4-.6-1.5-.5-3 .1'})]})
  }

  // The page in the main area. Its file comes when it is opened for the first
  // time, so that the settings do not depend on it.
  const panelOf=load=>function SoulWorldPanel(props) {
    const [page,setPage]=useState({}), [turn,setTurn]=useState(0)
    useEffect(()=>{
      let here=true
      load().then(Page=>{if (here) setPage({Page})},()=>{if (here) setPage({lost:true})})
      return ()=>{here=false}
    },[turn])
    if (page.Page) return jsx(page.Page,props)
    return jsxs('div',{className:'soulw-wait',children:[jsx('p',{className:'soulw-hint',role:'status',children:page.lost ? '这一页没有载入。' : '正在打开…'}),
      page.lost && jsx(Button,{variant:'outline',size:'sm',onClick:()=>{setPage({});setTurn(n=>n+1)},children:'再试一次'})]})
  }

  // All are there exactly while DSH runs the plugin with its settings.
  function apply(ctx) {
    const shared=ctx.configForms.get(entry)
    const form={subscribe:listener=>shared.subscribe(listener),snapshot:()=>shared.getSnapshot(),mutate:ops=>shared.mutate(ops)}
    const Page=pageOf({form,describe:()=>ctx.remote.settings.describe(),visit:()=>ctx.get('layout')?.selectPanel(id)})
    let page
    const Panel=panelOf(()=>page ??= require.async('./client.dashboard.js').then(made=>made.dashboardOf({title:short}),error=>{page=null;throw error}))
    ctx.effect(()=>ctx.configForms.whileServed([entry],()=>{
      const parts=[ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id,order:60,label:()=>title},Page)),
        ctx.slots.inject('settings.section.icon',()=>ctx.slots.register({name:'settings.section.icon',id},Icon)),
        ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:id},Panel)),
        ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id,order:20,label:()=>short},Icon))]
      return ()=>{for (const remove of parts) remove()}
    }),'soul-world: pages')
  }
  return {name:'dsh-soul-world-settings',inject:['slots','remote','remote.settings','configForms'],apply,groups,tidy,refusal,pageOf,panelOf}
},meta:()=>({stylesheets:{'src/client/settings.css':{text:()=>`
.soulw-page{display:flex;flex-direction:column;gap:28px;width:100%;min-width:0;padding:8px 0;color:var(--dsw-alias-label-primary)}
.soulw-title{margin:0;font-size:18px;line-height:28px;font-weight:500}
.soulw-group{display:flex;flex-direction:column;gap:10px;min-width:0}
.soulw-group>h3{margin:0;font-size:13px;line-height:22px;font-weight:500}
.soulw-card{min-width:0;padding:0 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
.soulw-field{display:flex;flex-direction:column;gap:4px;padding:16px 0}
.soulw-field+.soulw-field{border-top:.5px solid var(--dsw-alias-border-l2)}
.soulw-row{display:flex;align-items:center;justify-content:space-between;gap:24px}
.soulw-label{font-size:14px;line-height:20px}
.soulw-hint,.soulw-line{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.soulw-title+.soulw-hint{margin-top:4px}
.soulw-line{margin-top:4px}
.soulw-line[data-state=saved],.soulw-line[data-state=good]{color:var(--dsw-alias-state-success-primary)}
.soulw-line[data-state=wait]{color:var(--dsw-alias-state-warn-label)}
.soulw-line[data-state=bad]{color:var(--dsw-alias-state-error-primary)}
.soulw-entry{display:flex;align-items:center;gap:8px;margin-top:6px}
.soulw-input{flex:1;min-width:0;box-sizing:border-box;height:36px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.soulw-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.soulw-input:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.soulw-input:disabled{color:var(--dsw-alias-label-tertiary)}
.soulw-entry button{flex:none}
.soulw-wait{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:32px clamp(20px,4vw,48px)}
`}}})})
