import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bubbles,pauseFor,pieces } from '../src/discord/bubbles.js'
import { discordConfig } from '../src/discord/config.js'
import { discordREST } from '../src/discord/rest.js'
import { demo } from '../src/discord/mock.js'
import { trialSettings } from '../src/native/settings.js'
import { awake,lab } from './fixtures/own-lab.mjs'

const a='今天路过河边，看见有人在放风筝。', b='风不大，风筝飞得很低，差一点就碰到树。', c='我站着看了好一会儿，回来的时候天都暗了。', d='你那边今天下雨了吗？记得带伞。'
const code='```js\nconst boat = 1\n\n\nconst river = 2\n\nconsole.log(boat)\n```'
// Nothing but white space may differ.
const words=text=>text.replace(/\s/gu,'')
const same=(parts,text)=>assert.equal(words(parts.join('')),words(text))

test('bubbles: one paragraph is one message, several paragraphs are several',()=>{
  assert.deepEqual(bubbles(''),[])
  assert.deepEqual(bubbles('  \n '),[])
  assert.deepEqual(bubbles(a),[a])
  assert.deepEqual(bubbles(a+'\n'+b),[a+'\n'+b])
  assert.deepEqual(bubbles([a,b].join('\n\n')),[a,b])
  assert.deepEqual(bubbles([a,b,c,d].join('\n\n')),[a,b,c,d])
  assert.deepEqual(bubbles(a+'\r\n\r\n'+b),[a,b])
  assert.deepEqual(bubbles(a+'\n  \n\n'+b),[a,b])
})

test('bubbles: short bits, lead-ins, headings and lists stay with their neighbours',()=>{
  assert.deepEqual(bubbles(['哈哈。',a,b].join('\n\n')),['哈哈。\n\n'+a,b])
  assert.deepEqual(bubbles([a,b,'晚安。'].join('\n\n')),[a,b+'\n\n晚安。'])
  assert.deepEqual(bubbles('嗯。\n\n好。\n\n行。'),['嗯。\n\n好。\n\n行。'])
  assert.deepEqual(bubbles(['我把今天看到的东西都写在下面了：',a,b].join('\n\n')),['我把今天看到的东西都写在下面了：\n\n'+a,b])
  assert.deepEqual(bubbles(['## 今天在河边看到的一些事情',a,b].join('\n\n')),['## 今天在河边看到的一些事情\n\n'+a,b])
  const list=['1. '+a,'2. '+b,'3. '+c].join('\n\n')
  assert.deepEqual(bubbles(list+'\n\n'+d),[list,d])
  assert.deepEqual(bubbles('下面是今天的三件小事，慢慢看：\n\n'+list+'\n\n'+d),['下面是今天的三件小事，慢慢看：\n\n'+list,d])
})

test('bubbles: at most four, the shortest neighbours go together, and no word is lost',()=>{
  for (const n of [5,6,9,30,200]) {
    const text=Array.from({length:n},(_,i)=>'第'+(i+1)+'段，'+(i%3 ? a : c)).join('\n\n'), parts=bubbles(text)
    assert.ok(parts.length<=4 && parts.length>=2,n+' '+parts.length)
    assert.ok(parts.every(p=>p.length<=1900))
    same(parts,text)
  }
  assert.deepEqual(bubbles([a.repeat(9),b,c,d.repeat(9),a.repeat(9)].join('\n\n')),[a.repeat(9),b+'\n\n'+c,d.repeat(9),a.repeat(9)])
  assert.equal(bubbles([a,b,c,d].join('\n\n'),{cap:2}).length,2)
  // Two that do not fit into one message are not put together and cut elsewhere.
  const long='云'.repeat(1897)+'。'
  assert.deepEqual(bubbles('哈哈。\n\n'+long),['哈哈。',long])
  assert.deepEqual(bubbles(long+'\n\n晚安。'),[long,'晚安。'])
  // The longest answer that may leave is 6000 characters. Whatever its shape,
  // it takes five messages at most.
  for (const size of [40,90,300,700,1000,1300,1900,2500,6000]) {
    const text=Array.from({length:Math.ceil(6000/(size+2))},()=>'云'.repeat(size-1)+'。').join('\n\n').slice(0,6000), parts=bubbles(text)
    assert.ok(parts.length<=5,size+' '+parts.length)
    assert.ok(parts.every(p=>p.length<=1900))
    same(parts,text)
  }
})

test('bubbles: a code block is never opened up, whatever is inside it',()=>{
  assert.deepEqual(bubbles([a,code,b].join('\n\n')),[a,code,b])
  assert.deepEqual(bubbles(a+'\n'+code+'\n\n'+b),[a+'\n'+code,b])
  for (const block of [code.replaceAll('```','~~~'),'````md\n'+code+'\n\n'+a+'\n````']) assert.deepEqual(bubbles([a,block,b].join('\n\n')),[a,block,b])
  // The one case that takes more than five: six blocks, no two of which fit
  // into one message. Nothing is cut or left out to keep the number down.
  const blocks=Array.from({length:6},(_,i)=>'```\n'+String(i).repeat(945)+'\n```')
  assert.ok(blocks.join('\n\n').length<=6000)
  assert.deepEqual(bubbles(blocks.join('\n\n')),blocks)
  // Never closed: all of the rest is code.
  assert.deepEqual(bubbles(a+'\n\n```\none\n\ntwo\n\n'+b),[a,'```\none\n\ntwo\n\n'+b])
  // It fits into a message, but not behind the words before it.
  const block='```py\n'+Array.from({length:120},(_,i)=>'print('+i+')\n').join('\n')+'```'
  assert.ok(block.length<1900)
  const text='云'.repeat(1500)+'。\n'+block
  assert.deepEqual(pieces(text),['云'.repeat(1500)+'。',block])
  assert.ok(bubbles(text).includes(block))
})

test('bubbles: code longer than a message becomes several complete code blocks',()=>{
  const lines=Array.from({length:300},(_,i)=>'  line_'+i+' = '+i), text=a+'\n\n```py\n'+lines.join('\n')+'\n```\n\n'+b
  const parts=bubbles(text), blocks=parts.filter(p=>p.startsWith('```py\n'))
  assert.equal(parts[0],a)
  assert.ok(blocks.length>=2 && blocks.every(p=>/\n```(?:\n\n|$)/.test(p) && p.match(/```/g).length===2))
  assert.ok(parts.every(p=>p.length<=1900))
  assert.deepEqual(parts.join('\n').split('\n').filter(l=>l.startsWith('  line_')),lines)
  const flat=pieces('```\n\n'+'x'.repeat(5000)+'\n```')
  assert.ok(flat.every(p=>p.length<=1900 && p.startsWith('```') && p.endsWith('```')))
  assert.equal(flat.join('').replace(/[`\s]/g,''),'x'.repeat(5000))
  for (const head of ['','x','```\n','```\nx']) {
    const text=head+'😀'.repeat(2500)+(head.length>1 ? '\n```' : ''), odd=pieces(text)
    assert.ok(odd.every(p=>p.length<=1900 && p.isWellFormed()),JSON.stringify(head))
    assert.equal(odd.join('').replace(/[`\s]/g,''),text.replace(/[`\s]/g,''))
  }
})

test('bubbles: a web address is never cut, also at its own ? , ; and !',()=>{
  const url='https://www.example.com/rain?a=1,2;3&b=what!?&c='+'x'.repeat(300)+'#end'
  for (let n=1300;n<1905;n+=7) {
    const text='云'.repeat(n)+' '+url+' 看这里。'+a
    for (const parts of [pieces(text),bubbles(text)]) {
      assert.equal(parts.filter(p=>p.includes(url)).length,1,String(n))
      assert.ok(parts.every(p=>p.length<=1900))
      same(parts,text)
    }
  }
  // Too long for any message. It still arrives, and the loop ends.
  const huge='https://www.example.com/'+'y'.repeat(4000)
  assert.equal(pieces(huge).join(''),huge)
})

test('bubbles: strange input ends, fits and loses nothing',()=>{
  const bits=['`','```','````','~~~','\n','\n\n',' ','https://a.example/b?c=d,','。','云','x'.repeat(700),'😀','：','1. ','# ','\t']
  let seed=7
  const next=n=>(seed=(seed*1103515245+12345)%2147483648)%n
  for (let i=0;i<1500;i++) {
    const text=Array.from({length:1+next(30)},()=>bits[next(bits.length)]).join('').slice(0,6000)
    const parts=bubbles(text)
    assert.ok(parts.every(p=>p.trim() && p.length<=1900 && p.isWellFormed()),JSON.stringify(text))
    // Only the fences of a code block that had to be divided may be added.
    const bare=t=>t.replace(/[\s`~]/gu,'')
    assert.equal(bare(parts.join('')),bare(text))
  }
})

test('bubbles: the pause grows with the next message, between 0.8 and 2 seconds, or none',()=>{
  assert.ok(pauseFor('嗯')>=800 && pauseFor('嗯')<pauseFor(a) && pauseFor(a)<2000)
  assert.equal(pauseFor(a.repeat(50)),2000)
  assert.equal(pauseFor(a.repeat(50),1000),1000)
  assert.equal(pauseFor(a.repeat(50),5000),5000)
  assert.equal(pauseFor(a,0),0)
})

const four=[a,b,c,d], story=four.join('\n\n')
// The pauses are recorded, not waited for. hold(n) stops in the nth.
function clocked() {
  const waits=[]
  let stop=0
  const reached=Promise.withResolvers()
  return {waits,reached:reached.promise,hold(n){stop=n},wait:(ms,_,{signal})=>new Promise((go,no)=>{
    signal.throwIfAborted()
    waits.push(ms)
    signal.addEventListener('abort',()=>no(Error('ABORTED')),{once:true})
    if (waits.length===stop) reached.resolve()
    else go()
  })}
}
const talk=(t,mind,time,rest={})=>lab(t,mind,{wrap:x=>({...x,wait:time.wait,...rest.io}),options:rest.options})

test('discord: a reply comes as separate messages, with typing and a pause between them',async t=>{
  const time=clocked(), f=await talk(t,({text})=>text==='讲讲' ? story : '好。',time)
  const wire=[]
  f.demo.type('讲讲')
  await f.bridge.drain()
  for (const m of f.demo.take()) wire.push([m.channel,m.text])
  assert.deepEqual(wire,four.map(text=>[demo.dm,text]))
  assert.deepEqual(f.demo.typed,[demo.dm,demo.dm,demo.dm])
  assert.deepEqual(time.waits,four.slice(1).map(p=>pauseFor(p)))
  assert.ok(time.waits.every(ms=>ms>=800 && ms<=2000))
  // A single message has neither.
  assert.deepEqual(await f.tell('早'),['好。'])
  assert.equal(f.demo.typed.length,3)
  // One turn in the store and in the chat, not four.
  assert.deepEqual(f.rows('p5-dsh-reply').map(r=>r.text),[story,'好。'])
})

test('discord: without pauses there is no typing, and the owner can have it in one piece',async t=>{
  const time=clocked(), f=await talk(t,()=>story,time,{options:{pause:0}})
  assert.deepEqual(await f.tell('讲讲'),four)
  assert.deepEqual([time.waits,f.demo.typed],[[],[]])
  const g=await lab(t,()=>story,{wrap:x=>({...x,config:{...x.config,bubbles:false}})})
  assert.deepEqual(await g.tell('讲讲'),[story])
})

test('discord: !静音 stops the rest of a reply at once, and she knows what did not arrive',async t=>{
  const time=clocked(), news=[]
  let facts
  const f=await talk(t,input=>{facts=input.facts;return input.text==='讲讲' ? story : '好。'},time,{options:{notice:code=>news.push(code)}})
  await awake(f)
  time.hold(2)
  f.demo.type('讲讲')
  const done=f.bridge.drain()
  await time.reached
  f.demo.type('!静音')
  await done
  await f.bridge.drain()
  const sent=f.sent()
  assert.deepEqual(sent.slice(0,2),[a,b])
  assert.equal(sent.length,3)
  assert.match(sent[2],/^已静音/)
  assert.ok(news.includes('REPLY_CUT'))
  // The chat goes on. She is told once.
  time.hold(0)
  assert.deepEqual(await f.tell('还在吗'),['好。'])
  assert.match(facts,/只发出了前面一部分/)
  await f.tell('嗯')
  assert.doesNotMatch(facts,/只发出了前面一部分/)
  // Muted, her replies still come in full.
  assert.deepEqual(await f.tell('讲讲'),four)
})

test('discord: !静音 also stops a reply when outreach was never switched on',async t=>{
  const time=clocked(), f=await talk(t,()=>story,time)
  time.hold(1)
  f.demo.type('讲讲')
  const done=f.bridge.drain()
  await time.reached
  f.demo.type('!静音')
  await done
  await f.bridge.drain()
  assert.deepEqual(f.sent().slice(0,1),[a])
})

test('discord: another command or message does not cut a reply short',async t=>{
  const time=clocked()
  let go
  const held=new Promise(yes=>{go=yes}), reached=Promise.withResolvers()
  const f=await talk(t,({text})=>text==='讲讲' ? story : '好。',time,{io:{wait:async()=>{reached.resolve();await held}}})
  f.demo.type('讲讲')
  const done=f.bridge.drain()
  await reached.promise
  f.demo.type('早')
  f.demo.type('!帮助')
  go()
  await done
  await f.bridge.drain()
  const sent=f.sent()
  assert.deepEqual(sent.slice(0,5),[...four,'好。'])
  assert.match(sent[5],/^主人私信命令/)
})

test('discord: closing the window during a pause ends it, and nothing more is sent',async t=>{
  const time=clocked(), f=await talk(t,()=>story,time)
  time.hold(1)
  f.demo.type('讲讲')
  const done=f.bridge.drain()
  await time.reached
  const start=performance.now()
  await f.bridge.close()
  await done
  assert.ok(performance.now()-start<1000)
  assert.deepEqual(f.sent(),[a])
})

test('discord: the recipient is checked before every message, and a lost one ends the reply',async t=>{
  const time=clocked(), news=[]
  let checks=0, posts=0
  // The room turns into another one after the second message.
  const wrap=x=>({...x,wait:time.wait,async fetcher(url,init){
    const path=new URL(url).pathname
    if (path.endsWith('/messages')) posts++
    else if (/\/channels\/\d+$/.test(path)) {
      checks++
      if (posts===2) return Response.json({type:1,id:demo.dm,recipients:[{id:demo.friend}]})
    }
    return x.fetcher(url,init)
  }})
  const f=await lab(t,()=>story,{wrap,options:{notice:code=>news.push(code)}})
  assert.deepEqual(await f.tell('讲讲'),[a,b])
  assert.ok(checks>=3)
  assert.ok(news.includes('REPLY_CUT') && news.includes('DM_REFUSED'))
})

test('discord: a new connection in the middle of a reply costs none of it',async t=>{
  const sockets=[]
  let posts=0
  const wrap=x=>({...x,socketFactory(){const s=x.socketFactory();sockets.push(s);return s},async fetcher(url,init){
    const answer=await x.fetcher(url,init)
    // Discord asks the bot to connect again right after the first message.
    if (url.endsWith('/messages') && ++posts===1) sockets.at(-1).dispatchEvent(new MessageEvent('message',{data:JSON.stringify({op:7})}))
    return answer
  }})
  const f=await lab(t,()=>story,{wrap,options:{pause:0}})
  assert.deepEqual(await f.tell('讲讲'),four)
  assert.equal(sockets.length,2)
  assert.equal(f.bridge.status(),'READY')
})

test('discord: when the connection stays away the reply ends, and she knows',async t=>{
  const news=[], waits=[]
  let gone=false, last, facts
  const wrap=x=>({...x,wait:async ms=>{waits.push(ms)},socketFactory(){
    if (gone) return Object.assign(new EventTarget(),{readyState:0,close(){},send(){}})
    return last=x.socketFactory()
  },async fetcher(url,init){
    const answer=await x.fetcher(url,init)
    if (url.endsWith('/messages') && !gone) {
      gone=true
      last.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({op:7})}))
    }
    return answer
  }})
  const f=await lab(t,()=>story,{wrap,options:{pause:0,notice:code=>news.push(code)}})
  assert.deepEqual(await f.tell('讲讲'),[a])
  assert.deepEqual(waits,Array(30).fill(500))
  assert.ok(news.includes('REPLY_CUT'))
})

test('discord: her diary page and notices stay in one message',async t=>{
  const time=clocked(), f=await talk(t,async({call,text})=>{if (text==='写') await call('diary',{text:a+'\n\n'+b+'\n\n'+c});return '好。'},time)
  await f.tell('写')
  const page=await f.tell('!日记')
  assert.equal(page.length,1)
  assert.ok(page[0].includes(c))
  assert.deepEqual(time.waits,[])
})

test('discord: typing is a courtesy, a refusal or a limit holds no words back',async()=>{
  const asked=[], cfg={token:'x'.repeat(30),owner:demo.owner}
  let status=204
  const api=discordREST(cfg,{fetcher:async(url,init)=>{
    asked.push([init.method,new URL(url).pathname,init.body])
    if (url.endsWith('/typing')) return status===204 ? new Response(null,{status,headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset-after':'5'}}) :
      Response.json({retry_after:20},{status})
    return Response.json({id:'200000000000000001',channel_id:demo.dm})
  }})
  assert.equal(await api.typing(demo.dm),true)
  assert.deepEqual(asked,[['POST','/api/v10/channels/'+demo.dm+'/typing',undefined]])
  for (status of [429,403,500]) assert.equal(await api.typing(demo.dm),false)
  assert.equal(await api.typing('elsewhere'),false)
  assert.equal(asked.length,4)
  assert.deepEqual(await api.send(demo.dm,'k','好。'),{delivered:true})
  const off=discordREST(cfg,{fetcher:(_,{signal})=>new Promise((_,no)=>signal.addEventListener('abort',()=>no(signal.reason)))}), stop=new AbortController()
  const pending=off.typing(demo.dm,stop.signal)
  stop.abort()
  assert.equal(await pending,false)
})

test('settings: bubbles can be switched off and the pause changed, and both reach the DSH process',t=>{
  const names=['DISCORD_BUBBLES','DISCORD_BUBBLE_PAUSE_MS','DISCORD_BOT_TOKEN','ALLOWED_DISCORD_USER_ID','DEEPSEEK_API_KEY']
  const saved=names.map(k=>[k,process.env[k]])
  const clear=()=>names.forEach(k=>{delete process.env[k]})
  t.after(()=>{clear();for (const [k,v] of saved) if (v!==undefined) process.env[k]=v})
  clear()
  const file={DEEPSEEK_API_KEY:'local-key-0001',DISCORD_BOT_TOKEN:'x'.repeat(30),ALLOWED_DISCORD_USER_ID:demo.owner}
  const read=more=>discordConfig(true,{...file,...more})
  assert.deepEqual([read().bubbles,read().pause],[true,2000])
  assert.deepEqual([read({DISCORD_BUBBLES:'false'}).bubbles,read({DISCORD_BUBBLE_PAUSE_MS:'0'}).pause],[false,0])
  for (const bad of [{DISCORD_BUBBLES:'no'},{DISCORD_BUBBLE_PAUSE_MS:'-1'},{DISCORD_BUBBLE_PAUSE_MS:'9000'},{DISCORD_BUBBLE_PAUSE_MS:'1s'}])
    assert.throws(()=>read(bad),error=>error.code==='DISCORD_CONFIG')
  const plain=trialSettings({file,discord:true})
  assert.ok(!Object.keys(plain).some(k=>k.startsWith('DISCORD_BUBBLE')))
  const env=trialSettings({file:{...file,DISCORD_BUBBLES:'false',DISCORD_BUBBLE_PAUSE_MS:'500'},discord:true})
  assert.deepEqual([env.DISCORD_BUBBLES,env.DISCORD_BUBBLE_PAUSE_MS],['false','500'])
})

test('desktop: the chat there knows nothing of this',()=>{
  for (const file of ['desktop.js','native/desktop.js','native/chat.js','native/session.js','native/tools.js'])
    assert.doesNotMatch(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),/bubbles/,file)
})
