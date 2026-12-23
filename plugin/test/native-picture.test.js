import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync,linkSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,symlinkSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSeedream } from '../src/index.js'
import { demo } from '../src/discord/mock.js'
import { soulDefinitions } from '../src/native/tools.js'
import { awake,clock,lab } from './fixtures/own-lab.mjs'
import { dataURL,jpeg,localFile,ok,png } from './fixtures/seedream-lab.mjs'
import { sandbox,shell } from './fixtures/desktop-shell.mjs'

const minute=60000, hour=60*minute
const ark='https://ark.cn-beijing.volces.com/api/v3', model='doubao-seedream-5-5-261028'
const boat='一艘纸船停在窗台上，窗外在下雨。'
const reject=(status,body={},headers={})=>()=>Response.json(body,{status,headers})
const tooFast=reject(400,{code:50035,message:'Invalid Form Body',errors:{avatar:{_errors:[{code:'AVATAR_RATE_LIMIT',message:'You are changing your avatar too fast. Try again later.'}]}}})

// The real lane and bridge. Discord and the drawing service are stand-ins, the
// settings file is an invented one, the clock is set by hand.
async function studio(t,mind,{settings={},at=clock(14,5),options={},config={},patience}={}) {
  const file=localFile(t,{SEEDREAM_BASE_URL:ark,SEEDREAM_MODEL:model,...settings})
  const count=mkdtempSync(join(tmpdir(),'count-'))
  t.after(()=>rmSync(count,{recursive:true,force:true,maxRetries:4}))
  const s={file,count,asked:[],patches:[],posts:[],notices:[],news:[],draw:ok,patch:()=>Response.json({id:demo.bot}),post:null}
  const now=()=>s.f?.at ?? at
  s.f=await lab(t,mind,{at,options:{pictures:true,notice:(code,record)=>{s.notices.push(code);if (record) s.news.push(record)},...options},wrap:mock=>({...mock,config:{...mock.config,...config},
    image:{directory:count,clock:now,patience,async fetcher(url,init) {
      s.asked.push({url,auth:init.headers.Authorization,body:JSON.parse(init.body)})
      return s.draw(init)
    }},
    async fetcher(url,init) {
      if (init.method==='PATCH') {
        s.patches.push({url,body:JSON.parse(init.body)})
        return s.patch(init)
      }
      if (init.method==='POST') {
        const form=init.body instanceof FormData
        const post={body:JSON.parse(form ? init.body.get('payload_json') : init.body),file:form ? init.body.get('files[0]') : null}
        s.posts.push(post)
        const answer=s.post?.(post)
        if (answer) return answer
      }
      return mock.fetcher(url,init)
    }})})
  s.media=()=>join(s.f.home,readdirSync(s.f.home).find(n=>n.startsWith('soul-')),'media')
  // One message, the tool calls she makes for it, and what they gave back.
  s.turn=async(text,...calls)=>{
    const results=[]
    s.f.mind=async({call})=>{
      for (const c of calls) results.push(await call(...(typeof c==='function' ? c(results) : c)))
      return '好了。'
    }
    s.reply=await s.f.tell(text)
    return results
  }
  return s
}
const make=(share)=>['picture',{prompt:boat,...(share && {share})}]
const wear=(share)=>results=>['avatar',{picture:results.at(-1).picture,...(share && {share})}]

test('picture: she draws one, it is stored in her folder, and Discord shows it as her avatar and beside her words',async t=>{
  const s=await studio(t)
  assert.equal(s.f.bridge.avatar(),true)
  const [made,worn]=await s.turn('换个头像吧',make(),wear(true))
  assert.match(made.picture,/^2026-12-22-[0-9a-f]{6}\.png$/)
  assert.deepEqual(made,{saved:true,picture:made.picture,left:2})
  assert.deepEqual(worn,{changed:true,picture:made.picture,shared:true})
  // Her words and nothing else go to the service, with the settings of the file.
  assert.deepEqual(s.asked,[{url:ark+'/images/generations',auth:'Bearer '+s.file.settings.SEEDREAM_API_KEY,
    body:{model,prompt:boat,size:'1024x1024',response_format:'b64_json',output_format:'jpeg'}}])
  assert.deepEqual(readdirSync(s.media()),[made.picture])
  assert.deepEqual(readFileSync(join(s.media(),made.picture)),png)
  // Only the avatar of the bot itself.
  assert.deepEqual(s.patches,[{url:'https://discord.com/api/v10/users/@me',body:{avatar:dataURL}}])
  assert.equal(s.posts.length,1)
  assert.equal(s.posts[0].body.content,'好了。')
  assert.ok(s.posts[0].body.message_reference)
  assert.deepEqual(Buffer.from(await s.posts[0].file.arrayBuffer()),png)
  assert.equal(s.posts[0].file.name,made.picture)
  // She remembers it, here and after a restart, without looking it up.
  const facts=[]
  for (let i=0;i<2;i++) {
    s.f.mind=({facts:told})=>{facts.push(told);return '嗯。'}
    await s.f.tell('好看')
    await s.f.open()
  }
  assert.ok(facts.every(f=>f.includes('自己换上的头像：'+boat)))
  assert.deepEqual(s.f.rows('p5-dsh-avatar').map(r=>[r.file,r.text]),[[made.picture,boat]])
  assert.ok(!JSON.stringify([s.f.rows(),s.posts,s.patches,s.f.ctx.log,s.notices]).includes(s.file.settings.SEEDREAM_API_KEY))
})

test('picture: the JPEG that is asked for is stored, worn and sent as one',async t=>{
  const s=await studio(t)
  s.draw=()=>Response.json({data:[{b64_json:jpeg.toString('base64')}]})
  const [made,worn]=await s.turn('换个头像吧',make(),wear(true))
  assert.match(made.picture,/^2026-12-22-[0-9a-f]{6}\.jpg$/)
  assert.ok(worn.changed && worn.shared)
  assert.deepEqual(readFileSync(join(s.media(),made.picture)),jpeg)
  assert.equal(s.patches[0].body.avatar,'data:image/jpeg;base64,'+jpeg.toString('base64'))
  assert.deepEqual([s.posts[0].file.name,s.posts[0].file.type],[made.picture,'image/jpeg'])
})

test('picture: she can look at what she has, show an older one and put it on again',async t=>{
  const s=await studio(t)
  const [first]=await s.turn('画一张',make())
  s.f.at+=minute
  const [second]=await s.turn('再画一张',['picture',{prompt:'一盆刚浇过水的薄荷。'}],wear())
  s.f.at+=hour
  const [list,one,now]=await s.turn('有哪些',['picture'],['picture',{picture:first.picture,share:true}],['avatar'])
  assert.deepEqual(list.pictures.map(p=>[p.picture,p.about,!!p.avatar]),[[first.picture,boat,false],[second.picture,'一盆刚浇过水的薄荷。',true]])
  assert.equal(list.left,1)
  assert.deepEqual([one.picture,one.about,one.shared],[first.picture,boat,true])
  assert.equal(s.posts.at(-1).file.name,first.picture)
  assert.deepEqual([now.avatar.picture,now.change],[second.picture,'现在可以换'])
  const [back]=await s.turn('换回第一张',['avatar',{picture:first.picture.replace('.png','')}])
  assert.equal(back.changed,true)
  assert.equal(s.patches.length,2)
  assert.equal(s.asked.length,2)
  // Nothing is sent along when nobody asked for it.
  assert.equal(s.posts.at(-1).file,null)
})

test('picture: three a day for everything that draws with the same settings, until midnight in UTC+8',async t=>{
  const s=await studio(t,undefined,{at:clock(22,30)})
  const [a,b,c,d]=await s.turn('多画几张',make(),make(),make(),make())
  assert.deepEqual([a.left,b.left,c.left],[2,1,0])
  assert.equal(d.error,'not_drawn')
  assert.match(d.why,/张数用完了，北京时间零点/)
  assert.equal(s.asked.length,3)
  // The same count as for the other bridge and direct calls. A restart changes nothing.
  assert.equal(createSeedream({live:true},{fetcher:()=>{throw Error('no')},directory:s.count,clock:()=>s.f.at}).status().used,3)
  await s.f.open()
  assert.equal((await s.turn('再来',make()))[0].error,'not_drawn')
  assert.match((await s.f.tell('!状态'))[0],/画了 3\/3 张图。/)
  s.f.at=clock(23,59)
  assert.equal((await s.turn('再来',make()))[0].error,'not_drawn')
  s.f.at=clock(0,1,23)
  assert.equal((await s.turn('新的一天',make()))[0].left,2)
  assert.equal(s.asked.length,4)
  assert.equal(readdirSync(s.media()).length,4)
})

test('picture: two at once with one left, and only one is drawn',async t=>{
  const s=await studio(t,undefined,{settings:{SEEDREAM_DAILY_CAP:'1'}})
  s.f.mind=async({call})=>{
    const both=await Promise.all([call(...make()),call(...make())])
    assert.deepEqual(both.map(r=>!!r.saved).sort(),[false,true])
    return '好了。'
  }
  assert.deepEqual(await s.f.tell('画两张'),['好了。'])
  assert.equal(s.asked.length,1)
})

test('picture: without settings, with wrong ones or with a failing service she says so and the chat goes on',async t=>{
  const s=await studio(t,undefined,{settings:{SEEDREAM_API_KEY:''}})
  const [off,list]=await s.turn('画一张',make(),['picture'])
  assert.deepEqual([off.error,list],['not_drawn',{pictures:[],left:0}])
  assert.match(off.why,/还没有设置/)
  assert.deepEqual(s.reply,['好了。'])
  assert.equal(s.f.bridge.drawing(),null)
  assert.doesNotMatch((await s.f.tell('!状态'))[0],/张图/)
  s.file.settings.SEEDREAM_API_KEY=randomUUID()
  s.file.settings.SEEDREAM_BASE_URL='http://example.invalid/v1'
  assert.match((await s.turn('画一张',make()))[0].why,/设置填得不对/)
  assert.equal(s.f.bridge.drawing(),'SETUP')
  assert.match((await s.f.tell('!状态'))[0],/绘图设置有问题/)
  assert.equal(s.asked.length,0)
  // Filled in while the window is open. The next call uses it.
  s.file.settings.SEEDREAM_BASE_URL=ark
  s.file.settings.SEEDREAM_DAILY_CAP='20'
  assert.deepEqual(s.f.bridge.drawing(),{cap:20,remaining:20,used:0,failed:0,halted:false})
  for (const [draw,why] of [
    [reject(400,{error:{code:'InputTextSensitiveContentDetected',message:'x'}}),/不肯画这个画面/],
    [reject(400,{error:{code:'OutputImageSensitiveContentDetected.PolicyViolation'}}),/不肯画这个画面/],
    [reject(400,{error:{code:'InvalidParameter'}}),/没有接受这段描述/],
    [reject(401),/密钥或型号/],[reject(404,{error:{code:'ModelNotOpen'}}),/密钥或型号/],[reject(403,{error:{code:'AccountOverdueError'}}),/余额不够/],
    [reject(429),/这会儿没有画成/],[reject(500),/这会儿没有画成/],[()=>{throw Error('offline')},/连接断了/],
    [()=>{throw Object.assign(TypeError('fetch failed'),{cause:{code:'ENOTFOUND',syscall:'getaddrinfo'}})},/连不上/],
    [()=>Response.json({data:[{url:'https://example.invalid/x.png'}]}),/这会儿没有画成/]]) {
    s.draw=draw
    const [result]=await s.turn('画一张',make())
    assert.equal(result.error,'not_drawn')
    assert.match(result.why,why)
    assert.deepEqual(s.reply,['好了。'])
    // None of them takes a picture away. A new day after a few, or the failed ones would be too many.
    const {remaining,failed}=s.f.bridge.drawing()
    assert.equal(remaining,20)
    if (failed===5) s.f.at+=24*hour
  }
  assert.equal(existsSync(s.media()) ? readdirSync(s.media()).length : 0,0)
  assert.equal(s.f.rows('p5-dsh-picture').length,0)
})

test('avatar: not twice within half an hour, also after a restart',async t=>{
  const s=await studio(t)
  const [made,worn]=await s.turn('换头像',make(),wear())
  assert.ok(worn.changed)
  s.f.at+=10*minute
  const [soon]=await s.turn('再换',['avatar',{picture:made.picture}])
  assert.equal(soon.error,'not_changed')
  assert.match(soon.why,/刚换过不久。2026-12-22 \d\d:35 以后再换。/)
  await s.f.open()
  s.f.at+=19*minute
  assert.equal((await s.turn('现在呢',['avatar',{picture:made.picture}]))[0].error,'not_changed')
  assert.match((await s.turn('什么时候能换',['avatar']))[0].change,/以后可以换/)
  assert.equal(s.patches.length,1)
  s.f.at+=2*minute
  assert.ok((await s.turn('现在呢',['avatar',{picture:made.picture}]))[0].changed)
  assert.equal(s.patches.length,2)
})

for (const [name,answer,wait] of [
  ['429 with a time of one hour',reject(429,{message:'You are being rate limited.',retry_after:3600,global:false},{'retry-after':'3600'}),60],
  ['429 with a short time',reject(429,{retry_after:5}),30],
  ['400 that names the limit',tooFast,120],
]) test('avatar: '+name+' holds back the avatar and never the chat',async t=>{
  const s=await studio(t)
  s.patch=answer
  const [made,refused]=await s.turn('换头像',make(),wear())
  assert.equal(refused.error,'not_changed')
  assert.match(refused.why,/换得太勤.*以后再换/)
  assert.deepEqual(s.reply,['好了。'])
  // The very next words still go out at once.
  const begun=performance.now()
  s.f.mind=()=>'在的。'
  assert.deepEqual(await s.f.tell('在吗'),['在的。'])
  assert.ok(performance.now()-begun<3000)
  assert.equal(s.f.rows('p5-dsh-avatar').length,0)
  s.patch=()=>Response.json({id:demo.bot})
  s.f.at+=(wait-1)*minute
  assert.equal((await s.turn('再试',['avatar',{picture:made.picture}]))[0].error,'not_changed')
  assert.equal(s.patches.length,1)
  s.f.at+=2*minute
  assert.ok((await s.turn('再试',['avatar',{picture:made.picture}]))[0].changed)
})

test('avatar: a picture Discord does not take, a missing right, a lost answer and a lost connection are told apart',async t=>{
  const s=await studio(t)
  const [made]=await s.turn('画一张',make())
  const again=async()=>(await s.turn('换上',['avatar',{picture:made.picture}]))[0]
  for (const [patch,why,pause] of [
    [reject(400,{code:50035,errors:{avatar:{_errors:[{code:'IMAGE_INVALID',message:'x'}]}}}),/没有接受这张图片/,2],
    [()=>new Response('nothing readable',{status:400}),/没有接受这张图片/,2],
    [reject(401),/不允许换头像/,2],[reject(403),/不允许换头像/,2],
    [reject(502),/没有收到 Discord 的回音/,31],[()=>{throw Error('gone')},/没有收到 Discord 的回音/,31]]) {
    s.patch=patch
    const result=await again()
    assert.equal(result.error,'not_changed')
    assert.match(result.why,why)
    assert.deepEqual(s.reply,['好了。'])
    // Without an answer it may have changed. Then half an hour has to pass.
    if (pause>30) {s.f.at+=2*minute;assert.match((await again()).why,/刚换过不久/)}
    s.f.at+=pause*minute
  }
  s.patch=()=>Response.json({id:demo.bot})
  assert.ok((await again()).changed)
})

test('avatar: the owner can rule it out, and drawing still works',async t=>{
  // DISCORD_ALLOW_PROFILE=false, as discordConfig hands it on.
  const s=await studio(t,undefined,{config:{avatar:false}})
  assert.equal(s.f.bridge.avatar(),false)
  const [made,refused,look]=await s.turn('换头像',make(true),wear(),['avatar'])
  assert.ok(made.saved && made.shared)
  assert.deepEqual([refused.error,/设置里是关着的/.test(refused.why),/设置里是关着的/.test(look.change)],['not_changed',true,true])
  assert.equal(s.patches.length,0)
  assert.ok(s.posts.at(-1).file)
})

test('avatar: a clock that was set back does not lock it for good',async t=>{
  const s=await studio(t,undefined,{at:clock(14,5,28)})
  const [made,worn]=await s.turn('换头像',make(),wear())
  assert.ok(worn.changed)
  await s.f.bridge.close()
  s.f.at=clock(15,0)
  await s.f.open()
  assert.ok((await s.turn('再换',['avatar',{picture:made.picture}]))[0].changed)
})

test('picture: a name reaches only a real picture in her own folder',async t=>{
  const s=await studio(t)
  const [made]=await s.turn('画一张',make())
  const media=s.media(), out=mkdtempSync(join(tmpdir(),'outside-'))
  t.after(()=>rmSync(out,{recursive:true,force:true,maxRetries:4}))
  writeFileSync(join(out,'private.png'),png)
  writeFileSync(join(media,'notes.png'),'just words, no picture at all')
  writeFileSync(join(media,'half.png.part'),png)
  writeFileSync(join(media,'readme.txt'),'x')
  mkdirSync(join(media,'folder.png'))
  linkSync(join(out,'private.png'),join(media,'hard.png'))
  symlinkSync(out,join(media,'linked'),'junction')
  const before=s.posts.length
  for (const picture of ['../w.sqlite','..\\..\\private.png',join(out,'private.png'),'/etc/passwd','C:\\Windows\\Web\\x.png','\\\\server\\share\\x.png',
    'linked/private.png','linked\\private.png','folder.png','half.png','half.png.part','readme.txt','notes.png','hard.png',made.picture+':x.png','media/'+made.picture,'nothing.png','.','..']) {
    const [avatar,shown]=await s.turn('试试',['avatar',{picture}],['picture',{picture,share:true}])
    assert.equal(avatar.error,'not_changed',picture)
    assert.match(avatar.why,/没有这张图片|读不出来/,picture)
    assert.equal(shown.error,'not_drawn',picture)
  }
  assert.equal(s.patches.length,0)
  assert.ok(s.posts.slice(before).every(p=>p.file===null))
  // One that the owner puts there is hers to use, by its name.
  writeFileSync(join(media,'小猫.png'),png)
  const [list,worn]=await s.turn('还有吗',['picture'],['avatar',{picture:'小猫.png'}])
  assert.ok(list.pictures.some(p=>p.picture==='小猫.png' && !p.about))
  assert.ok(worn.changed)
  // Too large for an avatar. That is said before anything is sent.
  s.f.at+=hour
  writeFileSync(join(media,'large.png'),Buffer.concat([png.subarray(0,-12),Buffer.alloc(5*1024*1024),png.subarray(-12)]))
  assert.match((await s.turn('换这张',['avatar',{picture:'large.png'}]))[0].why,/太大/)
  assert.equal(s.patches.length,1)
  // The folder itself may not be a link either.
  rmSync(media,{recursive:true})
  symlinkSync(out,media,'junction')
  assert.match((await s.turn('换这张',['avatar',{picture:'private.png'}]))[0].why,/文件夹打不开/)
  assert.match((await s.turn('画一张',make()))[0].why,/文件夹打不开/)
  assert.equal(s.asked.length,1)
  assert.deepEqual(readdirSync(out),['private.png'])
})

test('picture: keys, contact details, addresses, names and copied background never reach the drawing service',async t=>{
  const s=await studio(t)
  await s.f.tell('我叫林小雨，你呢')
  await s.f.tell('/本地 我住在保密路。')
  await s.turn('记一下',['remember',{text:'主人的真名是林小雨。'}],['remember',{text:'对方叫Alice Chen。'}])
  const secret=s.file.settings.SEEDREAM_API_KEY
  for (const prompt of ['窗边的纸船，牌子上写着 '+secret,'门上写着密码是 hunter2abc 的纸条','纸船，旁边写 138 0013 8000','一张写着 a.b@example.com 的卡片',
    '像 https://example.com/me 里那样','门牌上写着青石巷 12 号','她站在幸福小区3栋楼下','身份证上的那张照片','手机号码是一二三的贺卡','贺卡上写着林小雨生日快乐','写着 Alice Chen 的信封',
    '我是人工智能，画出我的样子']) {
    const [result]=await s.turn('画吧',['picture',{prompt}])
    assert.equal(result.error,'not_drawn',prompt)
    assert.doesNotMatch(JSON.stringify(result),/hunter2|林小雨|Alice|12 号/)
  }
  assert.equal(s.asked.length,0)
  assert.equal(s.f.bridge.drawing().remaining,3)
  assert.ok(s.f.ctx.log.every(line=>/^Soul World: soul_\w+(?::| not saved:) [A-Z_]+$/.test(line)),s.f.ctx.log.join('\n'))
  // Ordinary pictures are not held up by the same rules.
  for (const prompt of ['红色电话亭旁边的一只白猫，雨后的街角。','1998 年的老街，墙上贴着旧海报。','银色短发的人坐在屋顶上看月亮，手里拿着手机。'])
    assert.ok((await s.turn('画吧',['picture',{prompt}]))[0].saved,prompt)
  assert.ok(!JSON.stringify(s.asked.map(a=>a.body)).includes('保密路'))
})

test('picture: the written background is not copied into a request',async t=>{
  const page='她小时候住在河边的木屋里，窗台上总放着一只蓝色的陶碗。'
  const s=await studio(t,undefined,{options:{handover:true}})
  mkdirSync(join(s.f.home,'.persona-local'))
  writeFileSync(join(s.f.home,'.persona-local','one.md'),page+'\n')
  const [read,copied,own]=await s.turn('看看背景再画',['handover',{query:'木屋'}],['picture',{prompt:page}],['picture',{prompt:'河边一间木屋，窗台上有只蓝碗。'}])
  assert.deepEqual(read.written,[page])
  assert.match(copied.why,/照抄/)
  assert.ok(own.saved)
  assert.equal(s.asked.length,1)
})

test('picture: words that Discord takes arrive even when the picture beside them does not',async t=>{
  const s=await studio(t)
  s.post=({file})=>file ? Response.json({code:40005,message:'Request entity too large'},{status:413}) : null
  const [made]=await s.turn('给我看看',make(true))
  assert.ok(made.shared)
  assert.deepEqual(s.reply,['好了。'])
  assert.equal(s.posts.length,2)
  assert.notEqual(s.posts[0].body.nonce,s.posts[1].body.nonce)
  assert.ok(s.notices.includes('PICTURE_LEFT_OUT'))
})

// What happened on the evening of 2026-12-22: the service never got its picture
// across, she tried again at once, and both tries were taken off the day.
test('picture: a service that hangs costs one wait and no picture, and the next message can try again',async t=>{
  const patience={answer:500}
  const s=await studio(t,undefined,{patience})
  const hang=init=>new Promise((_,no)=>init.signal.addEventListener('abort',()=>no(init.signal.reason)))
  s.draw=hang
  const [first,second,third]=await s.turn('画一张给我看看',make(true),make(true),make(true))
  assert.equal(s.asked.length,1)
  assert.match(first.why,/等了两分钟.*没有画成.*张数没有少.*这一轮先不再画/)
  assert.deepEqual([second,third].map(r=>r.why),Array(2).fill('刚才没有画成，这一轮不再画了。过一阵可以再试。'))
  assert.deepEqual(s.reply,['好了。'])
  assert.deepEqual(s.f.bridge.drawing(),{cap:3,remaining:3,used:0,failed:1,halted:false})
  assert.match((await s.f.tell('!状态'))[0],/画了 0\/3 张图，没画成 1 次。/)
  // The window and the log hear of the one request, and nothing of what was asked for.
  assert.deepEqual(s.news.map(r=>[r.result,r.stage,r.status,r.bytes]),[['IMAGE_TIMEOUT','ANSWER',null,0]])
  assert.ok(s.f.ctx.log.includes('Soul World: drawing IMAGE_TIMEOUT ANSWER'))
  assert.doesNotMatch(JSON.stringify([s.news,s.f.ctx.log]),/纸船/)
  // Two calls in one message take turns, so the second does not hang as well.
  s.f.mind=async({call})=>{
    const both=await Promise.all([call(...make()),call(...make())])
    assert.deepEqual(both.map(r=>r.error),['not_drawn','not_drawn'])
    return '好了。'
  }
  await s.f.tell('画两张')
  assert.equal(s.asked.length,2)
  s.draw=ok
  const [made]=await s.turn('再试试',make(true))
  assert.deepEqual([made.saved,made.left],[true,2])
  assert.ok(s.posts.at(-1).file)
  // Too many of them, and it rests until midnight. Nothing is asked for then.
  s.draw=hang
  for (let i=0;i<4;i++) await s.turn('再画',make())
  const asked=s.asked.length
  assert.match((await s.turn('再画',make()))[0].why,/没画成的次数太多.*北京时间零点/)
  assert.equal(s.asked.length,asked)
  assert.match((await s.f.tell('!状态'))[0],/画了 1\/3 张图，没画成 6 次，今天先不画了。/)
  s.f.at=clock(8,30,23)
  s.draw=ok
  assert.equal((await s.turn('早',make()))[0].left,2)
})

test('picture: a refused description may be put in other words once in the same turn',async t=>{
  const s=await studio(t)
  const no=reject(400,{error:{code:'InputTextSensitiveContentDetected'}})
  s.draw=()=>s.asked.length===1 ? no() : ok()
  const [declined,made]=await s.turn('画一张',make(),['picture',{prompt:'一盆薄荷。'}])
  assert.match(declined.why,/不肯画这个画面.*只再试一次/)
  assert.deepEqual([made.saved,made.left],[true,2])
  s.draw=no
  const [one,two,three]=await s.turn('再画一张',make(),make(),make())
  assert.deepEqual([one,two].map(r=>/不肯画/.test(r.why)),[true,true])
  assert.match(three.why,/这一轮不再画了/)
  assert.equal(s.asked.length,4)
})

test('picture: in time of her own a drawing may take longer than the moment itself, a silent model may not',async t=>{
  const s=await studio(t,undefined,{options:{ownLimit:1500}})
  await awake(s.f)
  s.draw=()=>new Promise(go=>setTimeout(()=>go(ok()),2200))
  const made=[]
  let silent=false
  s.f.mind=async({text,call,tools})=>{
    if (!text.includes('这段时间')) return '不说'
    if (silent) return new Promise(()=>{})
    if (tools.has('soul_picture')) made.push(await call('picture',{prompt:boat}))
    return '好'
  }
  s.f.at=clock(20,25)
  assert.equal((await s.f.beat()).moment,'DONE')
  assert.ok(made[0].saved)
  silent=true
  s.f.at=clock(20,25,23)
  assert.equal((await s.f.beat()).moment,'FAILED')
})

test('picture: a drawing that takes long does not end the turn, a silent model still does',async t=>{
  const s=await studio(t,undefined,{options:{limit:500}})
  s.draw=()=>new Promise(go=>setTimeout(()=>go(ok()),900))
  const [made]=await s.turn('画一张',make(true))
  assert.ok(made.saved)
  assert.deepEqual(s.reply,['好了。'])
  s.f.mind=()=>new Promise(()=>{})
  assert.deepEqual(await s.f.tell('在吗'),['（这条没能回出来，请再发一次。）'])
})

test('picture: in time of her own she may choose an avatar once in a while, and tells of it with the picture',async t=>{
  const s=await studio(t,undefined,{at:clock(14,5)})
  await awake(s.f)
  const seen=[]
  const live=async({text,call,tools,kind})=>{
    if (kind==='user') return '嗯。'
    if (text.includes('你之前想告诉对方')) {
      const {avatar}=await call('avatar')
      await call('picture',{picture:avatar.picture,share:true})
      return '我换了新头像，你看看。'
    }
    seen.push({text,tools:[...tools.keys()].sort()})
    if (!tools.has('soul_picture')) return '好'
    assert.ok(!('share' in tools.get('soul_picture').parameters.properties))
    const made=await call('picture',{prompt:boat})
    await call('avatar',{picture:made.picture})
    await call('share',{text:'换了一个有纸船的头像。'})
    return '好'
  }
  s.f.mind=live
  s.f.at=clock(20,25)
  assert.deepEqual(await s.f.beat(),{moment:'DONE',outreach:'SENT'})
  assert.match(seen[0].text,/还没有自己选过头像/)
  assert.ok(seen[0].tools.includes('soul_avatar'))
  assert.equal(s.patches.length,1)
  const own=s.posts.at(-1)
  assert.equal(own.body.content,'我换了新头像，你看看。')
  assert.equal(own.body.message_reference,undefined)
  assert.deepEqual(Buffer.from(await own.file.arrayBuffer()),png)
  // The next day there is nothing about it, a week later there is.
  await s.f.tell('好看')
  s.f.at=clock(20,25,23)
  await s.f.beat()
  assert.ok(!seen.at(-1).tools.includes('soul_picture') && !seen.at(-1).text.includes('头像用了'))
  assert.match(seen.at(-1).text,/把头像换成了：一艘纸船/)
  s.f.at=clock(20,25,30)
  await s.f.beat()
  assert.match(seen.at(-1).text,/现在的头像用了好一阵子了/)
  assert.equal(s.asked.length,2)
})

test('picture: a mute ends a drawing in time of her own, and nothing is put on',async t=>{
  const s=await studio(t)
  await awake(s.f)
  const begun=Promise.withResolvers()
  let aborted=false
  s.draw=init=>new Promise((_,no)=>{init.signal.addEventListener('abort',()=>{aborted=true;no(init.signal.reason)});begun.resolve()})
  s.f.mind=async({text,call,tools})=>{
    if (tools.has('soul_picture') && text.includes('这段时间')) await call('picture',{prompt:boat})
    return '好'
  }
  s.f.at=clock(20,25)
  const beat=s.f.beat()
  await begun.promise
  assert.match((await s.f.tell('!静音'))[0],/已静音/)
  assert.equal((await beat).moment,'FAILED')
  assert.ok(aborted)
  assert.equal(s.f.rows('p5-dsh-picture').length+s.patches.length,0)
})

// The Desktop plugin as it is installed: no Discord and no .env.local beside it.
function desktop(t,extra='') {
  const box=sandbox(t), world=shell(t,box), key=randomUUID(), seen=[]
  const file=join(box.root,'.env.local')
  writeFileSync(file,'SEEDREAM_API_KEY='+key+'\nSEEDREAM_BASE_URL='+ark+'\nSEEDREAM_MODEL='+model+'\nDISCORD_BOT_TOKEN='+'x'.repeat(30)+'\n'+extra)
  t.mock.method(globalThis,'fetch',async(url,init)=>{seen.push({url,auth:init.headers.Authorization,body:JSON.parse(init.body)});return ok()})
  const chat=world.session()
  return {box,world,key,seen,file,chat,call:async(...args)=>{chat.command();return chat.call(...args)},media:()=>join(world.store,'media')}
}

test('Desktop: without Discord she can still have a picture drawn and stored, and is told where the avatar can be changed',async t=>{
  const d=desktop(t)
  d.chat.command()
  assert.ok(['soul_picture','soul_avatar'].every(n=>d.chat.names().includes(n)))
  assert.ok(!('share' in d.chat.tool('picture').parameters.properties) && !('share' in d.chat.tool('avatar').parameters.properties))
  // Not set up. Nothing is read, asked or counted, and the rest works.
  const off=await d.call('picture',{prompt:boat})
  assert.equal(off.error,'not_drawn')
  assert.match(off.why,/还没有设置/)
  assert.deepEqual(await d.call('picture'),{pictures:[],left:0})
  assert.match((await d.call('avatar')).change,/没有连着 Discord/)
  assert.equal(d.seen.length,0)
  d.world.config.seedreamFile=d.file
  const made=await d.call('picture',{prompt:boat})
  assert.deepEqual([made.saved,made.left],[true,2])
  assert.deepEqual(d.seen,[{url:ark+'/images/generations',auth:'Bearer '+d.key,body:{model,prompt:boat,size:'1024x1024',response_format:'b64_json',output_format:'jpeg'}}])
  assert.deepEqual(readFileSync(join(d.media(),made.picture)),png)
  const refused=await d.call('avatar',{picture:made.picture})
  assert.equal(refused.error,'not_changed')
  assert.match(refused.why,/没有连着 Discord.*在 Discord 私信里换.*图片都在/)
  assert.deepEqual((await d.call('picture')).pictures.map(p=>[p.picture,p.about]),[[made.picture,boat]])
  // One count beside the settings file, and no key or path in what she is told.
  assert.ok(existsSync(join(d.box.root,'data','seedream-budget.sqlite')))
  assert.ok(!JSON.stringify([made,refused,d.world.log]).includes(d.key) && !JSON.stringify([made,refused]).includes(d.box.root.split('\\').at(-1)))
  assert.equal((await d.call('picture',{prompt:'写着 '+'x'.repeat(30)+' 的纸'})).error,'not_drawn')
  assert.equal(d.seen.length,1)
})

test('Desktop: a wrong settings path is said plainly and nothing else is opened',async t=>{
  const d=desktop(t)
  const other=join(d.box.root,'notes.txt')
  writeFileSync(other,readFileSync(d.file))
  for (const path of [other,'.env.local','\\\\server\\share\\.env.local','//server/share/.env.local',d.box.root]) {
    d.world.config.seedreamFile=path
    assert.match((await d.call('picture',{prompt:boat})).why,/设置填得不对/,path)
  }
  d.world.config.seedreamFile=join(d.box.root,'missing.env.local')
  assert.match((await d.call('picture',{prompt:boat})).why,/还没有设置/)
  assert.equal(d.seen.length,0)
  assert.equal(existsSync(d.media()),false)
})

test('Desktop: time of her own offers a drawing only when it is set up, and no avatar',async t=>{
  const asked=[]
  const {ctx}=(await import('./fixtures/own-lab.mjs')).host(async({text,tools,call})=>{
    asked.push([text,[...tools.keys()]])
    if (tools.has('soul_picture')) await call('picture',{prompt:boat})
    return '好'
  })
  t.mock.timers.enable({apis:['Date'],now:clock(20,25)})
  const box=sandbox(t)
  const world=shell(t,box,'owner',{create:ctx.agents.create,services:{agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})}}})
  t.mock.method(globalThis,'fetch',async()=>ok())
  const chat=world.session()
  for (const text of ['喜欢坐在窗边。','阳台上有两盆薄荷。','旧书店周五关门早。']) {chat.command();await chat.call('remember',{text})}
  world.config.autonomy=true
  t.mock.timers.setTime(clock(20,25,23))
  assert.equal(await world.provided.soulWorldLife.beat(),'QUIET')
  assert.ok(!asked.at(-1)[1].includes('soul_picture'))
  const file=join(box.root,'.env.local')
  writeFileSync(file,'SEEDREAM_API_KEY='+randomUUID()+'\nSEEDREAM_BASE_URL='+ark+'\nSEEDREAM_MODEL='+model+'\n')
  world.config.seedreamFile=file
  t.mock.timers.setTime(clock(20,25,24))
  assert.equal(await world.provided.soulWorldLife.beat(),'DONE')
  assert.match(asked.at(-1)[0],/想画点什么/)
  assert.doesNotMatch(asked.at(-1)[0],/头像/)
  assert.ok(asked.at(-1)[1].includes('soul_picture') && !asked.at(-1)[1].includes('soul_avatar'))
  assert.equal(readdirSync(join(world.store,'media')).length,1)
})

test('picture: what she is told about a failure can be passed on in a message',async t=>{
  const {checkIdentity}=await import('../src/identity/semantic.js')
  const source=readFileSync(new URL('../src/native/pictures.js',import.meta.url),'utf8')
  const told=[...source.slice(source.indexOf('const setup='),source.indexOf('const spent=')).matchAll(/'([^']*\p{Script=Han}[^']*)'/gu)].map(m=>m[1])
  assert.ok(told.length>=28)
  for (const text of told) assert.ok(checkIdentity('我跟你说，'+text,{question:'换个头像吧'}).allowed,text)
})

test('picture: the tools say what they do and nothing about her looks',()=>{
  const {tools}=soulDefinitions({journal:{},current:()=>({}),secret:()=>false,studio:{show:true,wear:()=>{}}})
  const words=JSON.stringify(tools.filter(t=>['soul_picture','soul_avatar'].includes(t.name)).map(t=>[t.description,t.parameters]))
  assert.match(words,/soul|图片/)
  assert.doesNotMatch(words,/[她他男女]|少年|可爱|漂亮|好看|帅|美丽|风格|画风|二次元|动漫|水彩|写实|发型|头发|长发|短发|眼睛|年轻|表情|衣服/)
})
