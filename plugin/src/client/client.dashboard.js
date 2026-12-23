// The page 「心世界」 in DSH Desktop: how the character is, what is left of the
// day, notes, days and pictures. It runs in the window and only shows what
// src/native/dashboard.js answers. Settings are changed in one place, the
// settings page, which this page shows in its last tab. DSH takes a second file
// of a package in this form and by this kind of name. It is fetched when the
// page is opened for the first time.
window.__ModuleLoader__.load({id:'dsh-soul-world',chunk:'client.dashboard.js',factory:require=>{
  const {jsx,jsxs}=require('react/jsx-runtime')
  const {useEffect,useId,useRef,useState}=require('react')
  const {Button,IconRefreshOutlineRegular,IconSearchOutlineRegular,ImageLightbox,Input,Pill,SegmentedTabs,Tag}=
    require('@deepseek-ai/dsh-client-ui-primitives/client')

  const h=(type,{key,...props}={},...inside)=>inside.length>1 ? jsxs(type,{...props,children:inside},key) :
    jsx(type,inside.length ? {...props,children:inside[0]} : props,key)

  // ---- time. Notes carry the time of this computer. Whatever counts by the day does so in Beijing.
  const two=n=>String(n).padStart(2,'0'), day=86400000
  const clock=at=>{const d=new Date(at);return two(d.getHours())+':'+two(d.getMinutes())}
  const midnight=at=>{const d=new Date(at);return new Date(d.getFullYear(),d.getMonth(),d.getDate())}
  function when(at,now) {
    const d=new Date(at), ago=Math.round((midnight(now)-midnight(at))/day)
    const date=ago===0 ? '今天' : ago===1 ? '昨天' : (d.getFullYear()===new Date(now).getFullYear() ? '' : d.getFullYear()+'年')+(d.getMonth()+1)+'月'+d.getDate()+'日'
    return date+' '+clock(at)
  }
  const beijing=at=>new Date(at+8*3600000).toISOString().slice(11,16)
  const elsewhere=at=>beijing(at)!==clock(at)
  const instant=at=>'北京时间 '+beijing(at)+(elsewhere(at) ? `（本机 ${clock(at)}）` : '')
  // Said once where only Beijing time stands, and only on a computer that has another one.
  function apart(at) {
    const hours=-new Date(at).getTimezoneOffset()/60-8
    return hours ? `这里是北京时间，本机的钟${hours>0 ? '快' : '慢'} ${Math.abs(hours)} 小时。` : ''
  }

  // ---- small parts
  const Hint=({children})=>h('p',{className:'soulw-hint'},children)
  const Empty=({children})=>h('p',{className:'soulw-empty'},children)
  function Card({title,tag,aside,wide,children}) {
    return h('section',{className:'soulw-tile','data-wide':wide || undefined},
      h('header',{},h('h2',{},title),tag && h(Tag,{tone:tag[0]},tag[1]),h('span',{className:'soulw-gap'}),aside),...[children].flat())
  }
  const Rows=({list})=>h('dl',{className:'soulw-rows'},list.filter(Boolean).map(([name,...value])=>
    h('div',{key:name},h('dt',{},name),h('dd',{},...value))))
  // One number of the day against its limit.
  function Meter({what,value,limit,unit}) {
    return h('div',{className:'soulw-figure'},
      h('p',{},what+' ',h('strong',{},value),`/${limit} ${unit}`),
      h('div',{className:'soulw-meter',role:'meter','aria-label':what,'aria-valuemin':0,'aria-valuemax':limit,'aria-valuenow':value,'data-full':value>=limit || undefined},
        h('span',{style:{width:Math.min(100,100*value/Math.max(1,limit))+'%'}})))
  }
  // A long text shows its beginning first.
  function Words({text,most=120,inside='p'}) {
    const [open,setOpen]=useState(false), long=[...text].length>most
    return h(inside,{className:'soulw-words'},long && !open ? [...text].slice(0,most-10).join('')+'… ' : text+' ',
      long && h('button',{type:'button',className:'soulw-more','aria-expanded':open,onClick:()=>setOpen(!open)},open ? '收起' : '展开'))
  }
  const link=url=>{
    try {
      const {protocol,hostname}=new URL(url)
      return protocol==='https:' && h('a',{className:'soulw-link',href:url,target:'_blank',rel:'noreferrer noopener',title:url},hostname.replace(/^www\./,'')+' ↗')
    } catch {return null}
  }

  // ---- one note, wherever it stands
  const names={memory:'记忆',feeling:'心情',relationship:'关系',event:'生活',routine:'在做',diary:'日记',discovery:'读到',share:'想说',trait:'养成',lean:'琢磨',picture:'画图',avatar:'头像'}
  function Note({note,now,plain}) {
    const {kind,text,emotion,facet,why,source,skimmed,day:about,later,tag,veiled}=note
    const words=veiled ? '这条里像是有密码或密钥，不在这里显示。' : (facet ? `${facet}「${text}」` : text)+(why ? ' '+why : '')
    return h('li',{className:'soulw-note','data-kind':kind,'data-now':note.now},
      h('div',{className:'soulw-note-head'},
        !plain && h('span',{className:'soulw-kind'},names[kind]),
        emotion && h('strong',{},emotion),
        h('time',{dateTime:new Date(note.at).toISOString()},when(note.at,now)),
        about && h('span',{},`写的是 ${about}`),
        tag && h(Tag,{tone:note.now ? 'success' : 'neutral'},tag),
        later && h(Tag,{tone:'outline'},'有后续')),
      h(Words,{text:words || '没有写说明。'}),
      later && h(Hint,{},`${when(later,now)} 又记了相关的一条，说法不同时以那条为准。`),
      kind==='discovery' && !veiled && h(Hint,{},...(source ? ['来源 ',link(source)] : ['来源链接用不了。']),skimmed && '，只看过摘要'))
  }
  const Notes=({list,now,plain})=>h('ul',{className:'soulw-notes'},list.map(note=>h(Note,{key:note.id,note,now,plain})))

  // ---- how she is, and what is left of the day
  const slots={morning:['上午','过日子'],reading:['下午','上网看看'],evening:['傍晚','过日子'],diary:['夜里','写日记']}
  function Being({v,go,picture}) {
    const {state={},feelings=[],doing,relationship,diary,avatar,habits=[],at}=v
    const said=n=>[h(Words,{text:n.text,most:90,inside:'span'}),h('time',{},when(n.at,at))]
    const rows=[doing ? ['在做',...said(doing)] : state.activity && ['这会儿',`通常在${state.activity}。`],
      feelings.length>0 && ['心情',h('ul',{},feelings.map(n=>h('li',{key:n.id},h('strong',{},n.emotion),' ',...said(n))))],
      relationship && ['关系',...said(relationship)],
      habits.length>0 && ['养成的',habits.map(n=>n.text).join('、')],
      diary && ['最近的日记',...said(diary)]]
    return h(Card,{title:'近况',wide:true,aside:diary && h(Button,{variant:'outline',size:'sm',onClick:()=>go('days')},'看生活和日记')},
      !rows.some(Boolean) ? h(Empty,{},'还没有近况。聊过几次以后，心情、关系和在做的事会出现在这里。') :
        h('div',{className:'soulw-being'},
          avatar?.file && h('img',{key:avatar.file,src:picture(avatar.file),alt:avatar.text || '现在的头像',title:avatar.text,onError:e=>{e.currentTarget.style.display='none'}}),
          h(Rows,{list:rows})))
  }
  function OwnTime({v,go}) {
    const {on,muted,lines,slots:list,next,at}=v, line=lines.autonomy
    const tag=!on ? ['outline','关着'] : muted ? ['warning','先停着'] : line?.state==='good' ? ['success','开着'] : line?.state==='bad' ? ['danger','有问题'] : ['warning','还没开始']
    const had=list?.filter(s=>s.had).length ?? 0
    const stand=s=>s.had ? '有过了' : !on || muted ? '' : next?.slot===s.slot && next.from===s.from ? '接下来' : s.to<=at ? '过去了' : '还没到'
    return h(Card,{title:'自己的时间',tag,aside:h(Button,{variant:'outline',size:'sm',onClick:()=>go('settings')},'去设置')},
      h(Meter,{what:'今天',value:had,limit:list?.length ?? 4,unit:'次'}),
      list && h('ul',{className:'soulw-slots'},list.map(s=>h('li',{key:s.slot,'data-had':s.had || undefined,'data-next':stand(s)==='接下来' || undefined},
        h('span',{},slots[s.slot].join(' · ')),h('span',{},beijing(s.from)+'–'+beijing(s.to)),h('span',{},stand(s))))),
      h(Hint,{},(line?.text ?? '打开后，角色每天最多有四次自己的时间。')+(list ? apart(at) : '')))
  }
  const sent={SENT:'送到了',FAILED:'没有发出去',UNCERTAIN:'没能确认送到'}
  function Reach({v}) {
    const {reach,at}=v
    return h(Card,{title:'Discord 主动私信',tag:!reach ? ['outline','没开过'] : reach.on ? ['success','开着'] : ['outline','已静音']},
      reach && h(Meter,{what:'今天主动发了',value:reach.used,limit:reach.limit,unit:'条'}),
      reach && h(Rows,{list:[
        ['勿扰',reach.quiet ? `北京时间 ${reach.quiet.join('–')}`+(reach.resting ? '，现在就是' : '') : '没有设'],
        ['上一条',reach.last ? when(reach.last.at,at)+'，'+(sent[reach.last.result] ?? sent.UNCERTAIN) : '还没有主动发过']]}),
      h(Hint,{},'在 Discord 私信里发 !主动开 或 !静音 来开关。'))
  }
  function Drawing({v,go}) {
    const {drawing:d,tries,resets,change,at}=v, set=d && d!=='SETUP'
    const tag=!d ? ['outline','没有设置'] : !set ? ['danger','设置有问题'] : d.halted ? ['warning','今天先停'] : d.remaining ? ['success','可以画'] : ['warning','今天画完了']
    return h(Card,{title:'画图',tag,aside:!set && h(Button,{variant:'outline',size:'sm',onClick:()=>go('settings')},'去设置')},
      set && h(Meter,{what:'今天画了',value:d.used,limit:d.cap,unit:'张'}),
      h(Rows,{list:[set && ['没画成',`${d.failed}/${tries} 次，不占张数`],set && ['重新算',instant(resets)],
        change!==undefined && ['换头像',change>at && change<=at+day ? when(change,at)+' 以后可以换' : '现在可以换，在 Discord 里']]}),
      !set && h(Hint,{},d ? '绘图设置文件里填得不对，或者旁边记次数的文件打不开。' : '桌面版还没有选绘图设置文件，所以看不到今天的张数。'))
  }
  function Store({v,go}) {
    const {place,lines,count,talk,gone,at}=v, line=lines.dataDir, total=count && Object.values(count).reduce((a,b)=>a+b,0)
    return h(Card,{title:'记忆库',tag:line?.state==='bad' ? ['danger','打不开'] : count ? ['success','正常'] : ['outline','还没有']},
      count && h('p',{className:'soulw-figure'},'一共 ',h('strong',{},total),' 条'),
      count && h('div',{className:'soulw-chips'},groups.map(([id,name,kinds])=>{
        const n=kinds.reduce((sum,k)=>sum+count[k],0)
        return n>0 && h(Pill,{key:id,onClick:()=>go('browse',{group:id})},`${name} ${n}`)
      })),
      h(Rows,{list:[['位置',place.custom ? '自己选的文件夹' : '默认位置'],place.path && ['文件夹',h('code',{},place.path)],
        count && ['桌面版',place.desktop ? when(place.desktop,at)+' 聊过' : '还没有聊过'],
        count && ['Discord',place.discord ? when(place.discord,at)+' 聊过' : '还没有聊过'],
        talk>0 && ['聊天记录',`${talk} 句，只有 Discord 的`],gone>0 && ['收回的',`${gone} 条，不显示内容`]]}),
      line && line.state!=='good' && h(Hint,{},line.text))
  }
  const Present=({v,go,picture})=>h('div',{className:'soulw-tiles'},
    v.trouble ? h(Trouble,{code:v.trouble,go}) : h(Being,{v,go,picture}),
    h(OwnTime,{v,go}),!v.trouble && h(Reach,{v}),h(Drawing,{v,go}),h(Store,{v,go}))

  // ---- all notes
  const groups=[['memory','记忆',['memory']],['feeling','心情',['feeling']],['relationship','关系',['relationship']],['life','生活',['event','routine']],
    ['diary','日记',['diary']],['discovery','读到的',['discovery']],['share','想说的',['share']],['taste','喜好',['trait','lean']],['picture','图片和头像',['picture','avatar']]]
  const nothing={text:'',group:'',state:'',from:'',to:''}
  const step=30, longest=300
  // The first moment of a day in the calendar field, in the time of this computer.
  const starts=(date,more=0)=>{const [y,m,d]=date.split('-').map(Number);return new Date(y,m-1,d+more).getTime()}
  const question=({text,group,state,from,to},most)=>({part:'browse',query:text.trim().slice(0,200),state,most,kinds:groups.find(([id])=>id===group)?.[2] ?? [],
    // Half typed years are no dates yet.
    ...(from && starts(from)>0 && {from:starts(from)}),...(to && starts(to,1)>0 && {to:starts(to,1)})})
  function Filters({asked,set}) {
    const id=useId(), pick=(name,value)=>set({...asked,[name]:value}), any=Object.keys(nothing).some(k=>asked[k])
    const choice=(name,list)=>list.map(([value,label])=>h(Pill,{key:value,active:asked[name]===value,'aria-pressed':asked[name]===value,onClick:()=>pick(name,value)},label))
    return h('div',{className:'soulw-filters'},
      h(Input,{type:'search',icon:h(IconSearchOutlineRegular,{}),'aria-label':'搜索',placeholder:'搜角色记下的事，例如 咖啡',maxLength:200,value:asked.text,onChange:e=>pick('text',e.target.value)}),
      h('div',{className:'soulw-chips',role:'group','aria-label':'种类'},choice('group',[['','全部'],...groups])),
      h('div',{className:'soulw-chips'},
        h('span',{className:'soulw-chips',role:'group','aria-label':'还算不算数'},choice('state',[['','新旧都看'],['now','在用的'],['old','旧的']])),
        h('span',{className:'soulw-dates'},h('label',{htmlFor:id+'a'},'从'),h('input',{id:id+'a',type:'date',max:asked.to || undefined,value:asked.from,onChange:e=>pick('from',e.target.value)}),
          h('label',{htmlFor:id+'b'},'到'),h('input',{id:id+'b',type:'date',min:asked.from || undefined,value:asked.to,onChange:e=>pick('to',e.target.value)})),
        any && h(Button,{size:'sm',onClick:()=>set(nothing)},'清空条件')))
  }
  function Browse({asked,set,most,grow,v,go}) {
    const some=Object.keys(nothing).some(k=>asked[k])
    return h('div',{className:'soulw-stack'},h(Filters,{asked,set}),
      v && (v.trouble ? h(Trouble,{code:v.trouble,go}) : h('div',{className:'soulw-stack'},
        h('div',{role:'status'},h(Hint,{},!v.matched ? v.total ? '没有直接对上的。下面几条最接近。' : '没有找到。换个词，或者放宽条件。' :
          v.total ? (asked.text.trim() ? `找到 ${v.total} 条，最对得上的在前面。` : `一共 ${v.total} 条，新的在前面。`)+'「旧的」是后来又记过，或者已经过去，角色以新的为准。' :
            some ? '没有符合条件的记录。' : '还没有记录。聊天时角色会自己记下一些事。')),
        v.notes.length>0 && h(Notes,{list:v.notes,now:v.at}),
        v.total>most && h('div',{},most<longest ? h(Button,{variant:'outline',onClick:grow},`再看 ${step} 条`) :
          h(Hint,{},`这里最多列 ${longest} 条。用种类、日期或搜索缩小范围，可以看到更早的。`)))))
  }

  // ---- diary, days, moods and finds
  function Days({v,go}) {
    if (v.trouble) return h(Trouble,{code:v.trouble,go})
    // Leads to the same number of notes as it says.
    const all=(group,what='全部')=>{
      const n=groups.find(([id])=>id===group)[2].reduce((sum,k)=>sum+(v.count[k] ?? 0),0)
      return n>0 && h(Button,{key:group,variant:'outline',size:'sm',onClick:()=>go('browse',{group})},`看${what} ${n} 条`)
    }
    const part=(title,list,none,aside,plain)=>h(Card,{title,wide:true,aside,key:title},list.length ? h(Notes,{list,now:v.at,plain}) : h(Empty,{},none))
    return h('div',{className:'soulw-tiles'},
      part('日记',v.diary,'还没有日记。开了自己的时间，角色晚上会写一页。',all('diary'),true),
      h('div',{className:'soulw-line-up'},part('心情和关系',v.moods,'还没有记下心情。',[all('feeling','心情'),all('relationship','关系')])),
      part('近来的事',v.events,'还没有记下生活里的事。',all('life')),
      h(Card,{title:'喜好和习惯',wide:true,aside:all('taste')},
        !v.habits.length && !v.open.length ? h(Empty,{},'还没有养成什么。同一个念头隔几天还在，才会记成喜好或习惯。') : h(Notes,{list:[...v.habits,...v.open],now:v.at})),
      part('网上读到的',v.found,'还没有读到什么。开了自己的时间，角色下午会上网看看。',all('discovery'),true))
  }

  // ---- pictures
  function Gallery({v,most,grow,picture,go}) {
    const [shown,setShown]=useState(null), [broken,setBroken]=useState([])
    useEffect(()=>setBroken([]),[v])
    if (v.trouble) return h(Trouble,{code:v.trouble,go})
    return h('div',{className:'soulw-stack'},
      !v.total ? h(Empty,{},'还没有图片。角色在聊天里或自己的时间里画的，都会出现在这里。') : h('ul',{className:'soulw-gallery'},v.pictures.map(p=>{
        const lost=!p.here || broken.includes(p.name), words=p.veiled ? '说明里像是有密码或密钥，不在这里显示。' : p.text || '没有留下说明。'
        return h('li',{key:p.name},
          lost ? h('div',{className:'soulw-lost'},p.here ? '图片读不出来' : '文件不在了') :
            h('button',{type:'button','aria-label':'放大 '+words.slice(0,40),onClick:()=>setShown({...p,words})},
              h('img',{src:picture(p.name),alt:words.slice(0,80),loading:'lazy',decoding:'async',onError:()=>setBroken(list=>[...list,p.name])})),
          h('div',{className:'soulw-note-head'},h('time',{},when(p.at,v.at)),
            p.worn && h(Tag,{tone:p.worn==='now' ? 'success' : 'neutral'},p.worn==='now' ? '正在当头像' : '当过头像')),
          h(Words,{text:words,most:60}))
      })),
      v.total>most && most<longest && h('div',{},h(Button,{variant:'outline',onClick:grow},'再看一些')),
      v.tries.length>0 && h(Card,{title:'最近几次画图',wide:true},h('ul',{className:'soulw-tries'},v.tries.map((r,i)=>
        h('li',{key:i,'data-ok':r.ok},h('time',{},when(r.at,v.at)),h('span',{},r.text))))),
      shown && h(ImageLightbox,{src:picture(shown.name),alt:shown.words,labels:{dialog:'图片',close:'关闭'},onClose:()=>setShown(null)}))
  }

  // ---- what stands in place of a part that cannot be shown
  function Trouble({code,go}) {
    const media=code==='PICTURE_FOLDER'
    return h(Card,{title:media ? '图片文件夹打不开' : '记忆库打不开',wide:true,tag:['danger',code],aside:!media && h(Button,{variant:'outline',size:'sm',onClick:()=>go('settings')},'去设置')},
      h(Hint,{},media ? '记忆库里的 media 应该是普通文件夹，现在不是，或者被换成了链接。' :
        '请看设置里的「记忆库位置」。Discord 窗口正在写的话，等一会儿再刷新。记录还在原处，这一页不会动它。'))
  }

  // Asks the plugin, again when the question changes, when somebody comes back
  // to the window and once a minute. What a tab showed last stays until then.
  function useShown(ask,wanted,turn) {
    const key=JSON.stringify(wanted), [parts,setParts]=useState({}), [lost,setLost]=useState(null), latest=useRef(null)
    useEffect(()=>{
      if (!wanted) return undefined
      const mine=latest.current={}
      async function load() {
        let value, word=null
        try {
          const answer=await ask(wanted)
          if (answer.ok) value=await answer.json()
          else word=answer.status===404 ? 'IDLE' : 'FAILED'
        } catch {word='GONE'}
        if (latest.current!==mine) return
        if (value) setParts(old=>({...old,[wanted.part]:{key,value}}))
        setLost(word)
      }
      load()
      const timer=window.setInterval(()=>{if (!window.document.hidden) load()},60000)
      window.addEventListener('focus',load)
      return ()=>{
        latest.current=null
        window.clearInterval(timer)
        window.removeEventListener('focus',load)
      }
    },[key,turn])
    const mine=wanted && parts[wanted.part]
    return {v:mine?.value,lost:wanted && lost,late:!!mine && mine.key!==key}
  }

  const tabs=[['present','概览'],['browse','记忆'],['days','生活'],['gallery','图片'],['settings','设置']]
  const dashboardOf=({title,
    ask=wanted=>fetch('api/soul-world/view',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(wanted)}),
    picture=name=>'api/soul-world/picture?name='+encodeURIComponent(name)})=>function SoulWorld({renderFactorySlot}) {
    const id=useId(), top=useRef(null), [tab,setTab]=useState('present'), [turn,setTurn]=useState(0)
    const [asked,setAsked]=useState(nothing), [settled,setSettled]=useState(nothing), [most,setMost]=useState(step)
    function choose(next) {
      setAsked(next)
      setSettled(next)
      setMost(step)
    }
    // A word is looked up when the typing pauses, everything else at once.
    const typed=next=>next.text.trim() && next.text!==asked.text ? setAsked(next) : choose(next)
    useEffect(()=>{
      if (asked===settled) return undefined
      const wait=window.setTimeout(()=>choose(asked),300)
      return ()=>window.clearTimeout(wait)
    },[asked,settled])
    const wanted=tab==='settings' ? null : tab==='browse' ? question(settled,most) : {part:tab,...(tab==='gallery' && {most})}
    const {v,lost,late}=useShown(ask,wanted,turn)
    function go(next,filter) {
      if (filter) choose({...nothing,...filter})
      setMost(next==='gallery' ? 24 : step)
      setTab(next)
    }
    // A button far down leads to the beginning of another tab.
    useEffect(()=>{top.current?.scrollTo(0,0)},[tab])
    const grow=()=>setMost(n=>Math.min(longest,n+(tab==='gallery' ? 24 : step)))
    const parts={present:()=>h(Present,{v,go,picture}),days:()=>h(Days,{v,go}),gallery:()=>h(Gallery,{v,most,grow,picture,go}),
      settings:()=>renderFactorySlot('settings.section.view',{id:'soul-world',close:()=>go('present')})}
    return h('section',{ref:top,className:'soulw-world','aria-label':title},h('div',{className:'soulw-column'},
      h('header',{className:'soulw-heading'},h('h1',{},title),
        v && h('span',{className:'soulw-hint'},`${clock(v.at)} 的样子`),
        h(Button,{size:'sm',icon:h(IconRefreshOutlineRegular,{}),disabled:tab==='settings',onClick:()=>setTurn(n=>n+1)},'刷新')),
      h(SegmentedTabs,{size:'sm',label:title,className:'soulw-tabs',value:tab,onChange:next=>go(next),
        items:tabs.map(([value,label])=>({value,label,id:id+value,panelId:id+'panel'}))}),
      lost && h('p',{className:'soulw-line','data-state':'wait',role:'status'},lost==='IDLE' ? '心世界只在 DSH 桌面版里运行，这里没有可看的。' :
        (lost==='GONE' ? '和 DSH 后台的连接断了，' : 'DSH 后台没有回答，')+(v ? '下面是刚才的内容。' : '请稍后点「刷新」。')),
      h('div',{id:id+'panel',role:'tabpanel','aria-labelledby':id+tab,'aria-busy':late || !!wanted && !v && !lost,className:'soulw-panel','data-late':late || undefined},
        tab==='browse' ? h(Browse,{asked,set:typed,most,grow,v,go}) : tab==='settings' || v ? parts[tab]() : !lost && h(Hint,{},'正在看…'))))
  }
  return {dashboardOf,when,question}
},meta:()=>({stylesheets:{'src/client/dashboard.css':{text:()=>`
.soulw-world{box-sizing:border-box;width:100%;height:100%;overflow:auto;scrollbar-gutter:stable;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:14px;line-height:22px}
.soulw-column{box-sizing:border-box;display:flex;flex-direction:column;gap:16px;max-width:1056px;min-height:100%;margin:0 auto;padding:0 clamp(20px,4vw,48px) 48px}
.soulw-heading{display:flex;align-items:center;gap:12px;padding-top:28px}
:root[data-platform=darwin] .soulw-heading{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.soulw-heading h1{flex:1;min-width:0;margin:0;font-size:20px;line-height:28px;font-weight:500}
.soulw-tabs{max-width:560px}
.soulw-panel{min-width:0;transition:opacity .15s}
.soulw-panel[data-late]{opacity:.6}
.soulw-stack{display:flex;flex-direction:column;gap:16px;min-width:0}
.soulw-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px;min-width:0}
.soulw-tile{display:flex;flex-direction:column;gap:12px;min-width:0;padding:16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
.soulw-tile[data-wide],.soulw-line-up{grid-column:1/-1;min-width:0}
.soulw-tile>header{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:28px}
.soulw-tile h2{margin:0;font-size:14px;line-height:22px;font-weight:500}
.soulw-gap{flex:1}
.soulw-world .soulw-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.soulw-empty{margin:0;padding:8px 0;font-size:13px;color:var(--dsw-alias-label-tertiary)}
.soulw-rows{display:flex;flex-direction:column;gap:8px;min-width:0;margin:0;font-size:13px;line-height:20px}
.soulw-rows>div{display:grid;grid-template-columns:72px minmax(0,1fr);gap:12px}
.soulw-rows dt{color:var(--dsw-alias-label-tertiary)}
.soulw-rows dd{margin:0;overflow-wrap:anywhere}
.soulw-rows ul{margin:0;padding:0;list-style:none}
.soulw-rows .soulw-words{margin:0}
.soulw-rows code{font-family:var(--ds-font-family-code);font-size:12px;user-select:all}
.soulw-world time,.soulw-note-head>span{font-size:12px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.soulw-figure,.soulw-figure>p{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.soulw-figure strong{font-size:24px;line-height:32px;font-weight:600;color:var(--dsw-alias-label-primary)}
.soulw-meter{height:6px;margin-top:4px;overflow:hidden;border-radius:3px;--soulw-ink:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--soulw-ink) 16%,transparent)}
.soulw-meter[data-full]{--soulw-ink:var(--dsw-alias-state-warn-primary)}
.soulw-meter>span{display:block;height:100%;border-radius:0 3px 3px 0;background:var(--soulw-ink)}
.soulw-slots,.soulw-notes,.soulw-gallery,.soulw-tries{margin:0;padding:0;list-style:none}
.soulw-slots li{display:grid;grid-template-columns:minmax(0,1fr) auto 48px;gap:12px;padding:3px 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.soulw-slots li>:last-child{text-align:right;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.soulw-slots li[data-had]>:last-child{color:var(--dsw-alias-state-success-primary)}
.soulw-slots li[data-next],.soulw-slots li[data-next]>:last-child{color:var(--dsw-alias-label-primary)}
.soulw-being{display:flex;align-items:flex-start;gap:16px;min-width:0}
.soulw-being>img{flex:none;width:72px;height:72px;object-fit:cover;border-radius:50%;corner-shape:round;background:var(--dsw-alias-bg-module-platform)}
.soulw-being>.soulw-rows{flex:1}
.soulw-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.soulw-filters{display:flex;flex-direction:column;gap:12px}
.soulw-dates{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px;margin-left:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.soulw-dates input{box-sizing:border-box;height:28px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit}
.soulw-dates input:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.soulw-note{padding:10px 0}
.soulw-note+.soulw-note{border-top:.5px solid var(--dsw-alias-border-l2)}
.soulw-stack>.soulw-notes{padding:0 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
.soulw-note-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0}
.soulw-note-head strong{font-size:13px;font-weight:500}
.soulw-note-head>.soulw-kind{min-width:28px;color:var(--dsw-alias-label-secondary)}
.soulw-words{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-line}
.soulw-note[data-now=false] .soulw-words,.soulw-note[data-now=false] strong{color:var(--dsw-alias-label-tertiary)}
.soulw-more{padding:0;border:0;background:none;color:var(--dsw-alias-link);font:inherit;font-size:12px;cursor:pointer}
.soulw-link{color:var(--dsw-alias-link);text-decoration:none}
.soulw-link:hover{text-decoration:underline}
.soulw-line-up .soulw-note{position:relative;padding-left:20px;border-top:0}
.soulw-line-up .soulw-note::before{content:'';position:absolute;left:4px;top:18px;width:8px;height:8px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-state-idle-primary)}
.soulw-line-up .soulw-note[data-now=true]::before{background:var(--dsw-alias-state-success-primary)}
.soulw-line-up .soulw-note:not(:last-child)::after{content:'';position:absolute;left:7.5px;top:30px;bottom:-14px;width:1px;background:var(--dsw-alias-border-l2)}
.soulw-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,180px),1fr));gap:16px}
.soulw-gallery li{display:flex;flex-direction:column;gap:6px;min-width:0;font-size:13px;line-height:20px}
.soulw-gallery li>button,.soulw-lost{display:grid;place-items:center;box-sizing:border-box;width:100%;aspect-ratio:1;padding:0;overflow:hidden;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);font-size:12px;color:var(--dsw-alias-label-tertiary)}
.soulw-gallery li>button{cursor:zoom-in}
.soulw-gallery li>button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.soulw-gallery img{width:100%;height:100%;object-fit:cover}
.soulw-tries{font-size:13px;line-height:20px}
.soulw-tries li{display:grid;grid-template-columns:104px minmax(0,1fr);gap:12px;padding:3px 0;overflow-wrap:anywhere}
.soulw-tries li[data-ok=false]>span{color:var(--dsw-alias-state-warn-label)}
@media (max-width:560px){.soulw-rows>div{grid-template-columns:1fr;gap:0}.soulw-tries li{grid-template-columns:1fr;gap:0}.soulw-dates{margin-left:0}}
`}}})})
