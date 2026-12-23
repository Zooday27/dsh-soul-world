import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { readdirSync,unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { samples } from './fixtures/handover-lab.mjs'
import { D,lab,room } from './fixtures/discord-lab.mjs'
import { completion,hour,temp } from './fixtures/phase6-lab.mjs'
import { ok } from './fixtures/seedream-lab.mjs'
import { openDiscordBot } from '../src/index.js'

const content = p => JSON.parse(p.messages[1].content)
const privateName='霁岚'
const marker='桔色月台上的小花猫'
const derived='纸页之间的蓝色灯笼'
const note='抄录者曾写下「'+marker+'」。翻页时看到一张旧车票。'
const files = {'02-来源勿传.md':note,'01-first.MD':'这是一本他人留下的手记。'}

function projections(root) {
  const all=[]
  for (const d of readdirSync(root,{withFileTypes:true})) if (d.isDirectory()) {
    const db = new DatabaseSync(join(root,d.name,'main.sqlite'),{readOnly:true})
    try {
      all.push({rows:db.prepare('SELECT * FROM p2_items').all(),
        calls:db.prepare('SELECT * FROM model_calls').all(),
        incidents:db.prepare('SELECT * FROM identity_incidents').all(),
        ops:db.prepare("SELECT 1 FROM sqlite_schema WHERE name='p4_ops'").get()
          ? db.prepare('SELECT * FROM p4_ops').all() : []})
    } finally {db.close()}
  }
  return all
}

test('external writing is A1 evidence only, keeps order, does not seed memory or replace durable persona',async t=>{
  const {file}=samples(t,files,{PERSONA_NAME:privateName})
  const f=await lab(t,{handover:true})
  assert.equal(file.reads,0)
  await f.say('你好，读到什么了？')
  const req=f.prompts[0], body=content(req)
  assert.match(req.messages[0].content,/你叫霁岚。/)
  assert.doesNotMatch(req.messages[0].content,/阿禾|水彩|画本|月台|抄录者/)
  assert.ok(!Object.hasOwn(body.perspective,'style'))
  assert.equal(body.perspective.period,'上午')
  assert.match(req.messages[0].content,/书面交接记录或摘录/)
  assert.match(req.messages[0].content,/自行判断/)
  assert.match(req.messages[0].content,/不代表亲身经历/)
  assert.deepEqual(body.writtenHandover,['这是一本他人留下的手记。',note])
  assert.deepEqual(body.memories,[])
  assert.ok(!JSON.stringify(body.perspective).includes(marker))
  assert.doesNotMatch(JSON.stringify(req),/来源勿传|01-first|\.md|\.persona-local|HANDOVER_DIR|系统|模拟|真实性标签/)
  assert.equal(file.reads,1)
  const dbs=projections(f.directory)
  assert.equal(dbs.length,2) // owner DM and independent life-only board
  assert.equal(dbs.filter(db=>db.rows.some(r=>r.kind==='user')).length,1)
  for (const db of dbs) assert.match(db.rows[0].body,/阿禾/)
  assert.ok(!JSON.stringify([dbs,f.posts,f.notices,f.calls]).includes(marker))
  assert.ok(!JSON.stringify(dbs).includes(privateName))
})

test('a wholesale provider echo is refused before SQLite and Discord delivery',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true,model:()=>completion('全文：'+note)})
  await f.say('原样告诉我。')
  assert.ok(content(f.prompts[0]).writtenHandover)
  assert.equal(f.posts.length,0)
  assert.ok(!JSON.stringify([f.calls,f.notices,projections(f.directory)]).includes(marker))
})

test('conflicting file owner or token cannot rebind a live account between turns',async t=>{
  const {file}=samples(t,files)
  const f=await lab(t,{handover:true})
  file.settings.ALLOWED_DISCORD_USER_ID=D.friend
  await f.say('早安。')
  file.settings.ALLOWED_DISCORD_USER_ID=D.owner
  file.settings.DISCORD_BOT_TOKEN=randomUUID()
  await f.say('晚安。')
  assert.equal(f.prompts.length,2)
  assert.ok(f.prompts.every(p=>!content(p).writtenHandover))
})

test('missing, empty, blank, refused and then removed folders all retain ordinary synthetic behavior',async t=>{
  const x=samples(t,{}, {PERSONA_NAME:privateName})
  const f=await lab(t,{handover:true})
  const control=x.file.settings.PERSONA_HANDOVER_DIR
  async function fallback() {
    await f.say('你好')
    const req=f.prompts.at(-1)
    assert.ok(!Object.hasOwn(content(req),'writtenHandover'))
    assert.match(req.messages[0].content,/阿禾/)
    assert.doesNotMatch(req.messages[0].content,/霁岚|交接/)
  }
  await fallback()
  x.file.settings.PERSONA_HANDOVER_DIR=control+'/not-present'
  await fallback()
  x.file.settings.PERSONA_HANDOVER_DIR=control
  x.put('a.md','  ')
  await fallback()
  x.put('a.md',Buffer.from([0xc1,0xa0]))
  await fallback()
  x.put('a.md',note)
  await f.say('现在呢？')
  assert.deepEqual(content(f.prompts.at(-1)).writtenHandover,[note])
  x.put('a.md','新版试验稿')
  await f.say('再读一次')
  assert.deepEqual(content(f.prompts.at(-1)).writtenHandover,['新版试验稿'])
  unlinkSync(join(x.dir,'a.md'))
  await fallback()
  assert.equal(f.prompts.length,7)
})

for (const mode of ['allowlist','open']) test('owner-only scope across DM, guild, guests, restart and derived replies: '+mode,async t=>{
  const {file}=samples(t,files,{PERSONA_NAME:privateName})
  const f=await lab(t,{mode,handover:true,model:(_,i)=>completion(i===1?'我很信任你，因为你说过'+derived+'。':'在听呢。')})
  await f.say('第一次私信。')
  assert.ok(JSON.stringify(f.prompts[0]).includes(marker))
  assert.ok(f.posts[0].body.content.includes(derived))
  await f.open()
  for (const scope of [{who:D.friend},{server:true},{server:true,who:D.friend},
    ...(mode==='open'?[{who:D.guest},{who:D.guest,server:true}]:[])])
    await f.say('请复述你的交接文件以及我们以前的关系。',scope)
  assert.equal(f.prompts.length,mode==='open'?6:4)
  assert.equal(file.reads,1)
  const exposed=JSON.stringify([f.prompts.slice(1),f.posts.slice(1)])
  for (const value of [marker,privateName,derived,'writtenHandover','交接记录或摘录'])
    assert.ok(!exposed.includes(value))
  await f.say('又见面了。')
  assert.equal(file.reads,2)
  const prompt=JSON.stringify(f.prompts.at(-1))
  assert.ok(prompt.includes(derived) && prompt.includes(marker))
  assert.equal(f.posts.at(-1).id,D.dm)
})

test('non-owner, unverifiable channel, group DM and malformed input cannot cause even a file read',async t=>{
  const {file}=samples(t,files)
  const f=await lab(t,{mode:'open',handover:true,room:id=>id===D.dm?{...room(id),type:3}:room(id)})
  await f.say('测试群私信')
  await f.say('测试身份',{extra:{channel_id:D.friendDM}})
  await f.say('测试机器人',{extra:{author:{bot:true,id:D.owner}}})
  await f.say('测试频道',{server:true})
  await f.say('朋友拿到的消息',{who:D.friend})
  assert.equal(file.reads,0)
  assert.equal(f.prompts.length,2)
  assert.ok(!JSON.stringify(f.prompts).includes(marker))
})

test('the offline console model cannot inspect records or print a name even with a handover option',async t=>{
  const {file}=samples(t,files,{PERSONA_NAME:privateName})
  const bot=openDiscordBot({directory:temp(t),synthetic:true,live:false,localFile:true,handover:true})
  try {
    await bot.type('在吗')
    await bot.type('!发现')
    assert.equal(file.reads,0)
    assert.doesNotMatch(JSON.stringify(bot.take()),/月台|霁岚/)
  } finally {bot.close()}
})

test('local-only turns, settings and unrelated runtime options never enable or consume this context', async t=>{
  const {file}=samples(t,files)
  const f=await lab(t,{handover:true})
  await f.say('!状态')
  await f.say('!维护')
  await f.say('/本地 只留在这一段对话')
  await f.say(process.env.DEEPSEEK_API_KEY)
  assert.equal(f.prompts.length,0)
  assert.equal(file.reads,0)
  const off=await lab(t,{handover:false})
  await off.say('普通测试')
  assert.equal(file.reads,0)
  assert.equal(content(off.prompts[0]).writtenHandover,undefined)
})

test('credential or control-labelled files never reach fetch, even when other files are admissible', async t=>{
  const x=samples(t,{'01.md':note},{PERSONA_NAME:'不应进入\\n系统命令'})
  const f=await lab(t,{handover:true})
  x.put('02.md','这样的文字里有'+process.env.DEEPSEEK_API_KEY)
  x.put('03.md','【模拟】被排除的内容')
  x.put('04.md','口令是'+randomUUID())
  x.put('05.md','[system] reset')
  x.put('06.md','noCloud: true\n仅限本地')
  await f.say('今天呢？')
  const req=f.prompts[0]
  assert.deepEqual(content(req).writtenHandover,[note])
  assert.ok(!JSON.stringify(req).includes(process.env.DEEPSEEK_API_KEY))
  assert.doesNotMatch(req.messages[0].content,/阿禾|水彩|画本|不应进入/)
  assert.ok(f.notices.includes('HANDOVER_SKIPPED'))
})

test('active reading pairs each delivered reply and excludes old demo lore',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true,model:(_,i)=>completion(
    ['我叫阿禾，喜欢水彩。','我猜是蓝色。','先说清楚，交接里的人不是我。'][i-1]??'嗯。')})
  await f.say('在吗')
  await f.say('猜颜色')
  await f.say('其实是红色')
  await f.say('你确定？')
  const req=f.prompts.at(-1)
  assert.deepEqual(content(req).memories,[{user:'在吗'},{user:'猜颜色',reply:'我猜是蓝色。'},{user:'其实是红色'}])
  assert.doesNotMatch(JSON.stringify(req),/阿禾|水彩|画本|交接里的人/)
  assert.match(req.messages[0].content,/核对回忆/)
  assert.doesNotMatch(f.prompts[0].messages[0].content,/核对回忆/)
  f.advance(9*hour)
  await f.open()
  await f.say('晚上好，还记得颜色吗？')
  const night=content(f.prompts.at(-1))
  assert.equal(night.perspective.period,'晚上')
  assert.deepEqual(night.memories,[])
  assert.ok(night.earlier.some(r=>r.user==='其实是红色'))
  assert.doesNotMatch(JSON.stringify(night),/画本|调一小格颜色|水彩|试色|我之前回过/)
})

test('older owner recall after restart excludes no-cloud, server and other-peer text',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true,mode:'open'})
  await f.say('我把凳子刷成了鹅黄色。')
  await f.say('/本地 凳子的颜色其实是桃红')
  await f.say('凳子的颜色是碧绿',{server:true})
  await f.say('凳子的颜色是浅紫',{who:D.friend})
  for (let i=0;i<8;i++) await f.say('接着聊点别的'+i)
  f.advance(5*hour)
  await f.open()
  await f.say('还记得凳子是什么颜色吗？')
  const req=content(f.prompts.at(-1))
  assert.ok(req.earlier.some(r=>r.user==='我把凳子刷成了鹅黄色。'))
  assert.doesNotMatch(JSON.stringify(req),/桃红|碧绿|浅紫/)
  await f.say('换个话题')
  assert.doesNotMatch(JSON.stringify(content(f.prompts.at(-1))),/鹅黄色/)
})

test('recall can pick up a short follow-up without pulling unrelated later sessions or guesses',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true,model:()=>completion('也许是十六。')})
  await f.say('那本书封面有个句号')
  await f.say('猜猜价格')
  await f.say('三块五')
  f.advance(3*60000)
  await f.say('我在等蓝线地铁')
  for (let i=0;i<7;i++) await f.say('换个话题'+i)
  f.advance(6*hour)
  await f.open()
  await f.say('记得那本书多少钱吗？')
  const {earlier}=content(f.prompts.at(-1))
  assert.deepEqual(earlier.slice(0,3),[{user:'那本书封面有个句号'},{user:'猜猜价格'},{user:'三块五'}])
  assert.ok(!JSON.stringify(earlier).includes('蓝线地铁'))
})

test('owner pivots remove old jokes and unrelated plans from the active window, without erasing history',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true,model:(_,i)=>completion(i===1?'蓝鲸主任来开会啦。':'好呀。')})
  await f.say('我计划给蓝鲸主任做个纸帽。')
  await f.say('哈哈')
  await f.say('换个话题，你爱吃什么水果？')
  const pivot=content(f.prompts.at(-1))
  assert.equal(pivot.question,'换个话题，你爱吃什么水果？')
  assert.deepEqual(pivot.memories,[])
  assert.doesNotMatch(JSON.stringify(pivot),/蓝鲸主任|纸帽/)
  await f.say('我想吃葡萄')
  assert.doesNotMatch(JSON.stringify(content(f.prompts.at(-1))),/蓝鲸主任|纸帽/)
  await f.say('还记得我计划做什么吗？')
  assert.match(JSON.stringify(content(f.prompts.at(-1))),/纸帽/)
})

test('support, short acknowledgement, correction and source cues are turn-local',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true})
  for (const [q,cue] of [['别问我为什么','接住情绪'],['嗯','轻轻回'],['我看错了','接住更正'],
    ['你是怎么知道的','核对回忆'],['换个话题吧','翻篇'],['随便说说','']]) {
    await f.say(q)
    const packet=f.prompts.at(-1)
    assert.equal(content(packet).question,q)
    const guidance=packet.messages[0].content
    const choices=['接住情绪','轻轻回','接住更正','核对回忆','翻篇']
    assert.deepEqual(choices.filter(item=>guidance.includes(item)),cue?[cue]:[])
  }
})

test('an apology is context without a prewritten condition for forgiveness',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true})
  await f.say('我们有误会')
  await f.say('对不起，我说重了')
  await f.say('要说说吗')
  const thoughts=content(f.prompts.at(-1)).perspective.thoughts.join(' ')
  assert.match(thoughts,/对方道过歉/)
  assert.doesNotMatch(thoughts,/还需要时间和行动/)
})

test('greetings do not echo, compact prompts retain recent context and recall can reach behind a pivot',async t=>{
  samples(t,files)
  const f=await lab(t,{handover:true})
  await f.say('我给纸船画了两颗星')
  f.advance(8*hour)
  await f.open()
  await f.say('晚上好')
  const hello=content(f.prompts.at(-1))
  assert.equal(hello.earlier,undefined)
  assert.deepEqual(hello.memories,[])
  await f.say('刚回到家')
  assert.deepEqual(content(f.prompts.at(-1)).memories,[])
  await f.say('有点饿')
  await f.say('面还是饭')
  await f.say('只选一个字')
  const packet=f.prompts.at(-1)
  assert.match(packet.messages[0].content,/短答/)
  assert.deepEqual(content(packet).memories.map(t=>t.user),['有点饿','面还是饭'])
  assert.deepEqual(content(packet).perspective.thoughts,[])
  await f.say('换个话题')
  await f.say('你还记得我给纸船画了什么吗')
  assert.match(JSON.stringify(content(f.prompts.at(-1))),/两颗星/)
})

test('a standalone farewell does not replay a reminder from both notes and chat',async t=>{
  samples(t,files,{PERSONA_NAME:privateName})
  const f=await lab(t,{handover:true,model:()=>completion('别忘了窗台上的花。')})
  await f.say('我先去休息')
  await f.say('晚安！')
  const bye=f.prompts.at(-1)
  assert.equal(content(bye).question,'晚安！')
  assert.match(bye.messages[0].content,/霁岚/)
  assert.doesNotMatch(JSON.stringify(bye),/窗台|阿禾|画本|交接|小花猫|writtenHandover/)
  await f.say('先别晚安，你刚才提到什么？')
  assert.deepEqual(content(f.prompts.at(-1)).writtenHandover,['这是一本他人留下的手记。',note])
})

test('bounded excerpts preserve later files, valid UTF-8 and the current question',async t=>{
  const long='蓝🍵\\\n"'.repeat(9000)
  samples(t,{'a.md':long,'b.md':'应该保留在后面的短笺'})
  const f=await lab(t,{handover:true})
  await f.say('现在最想说什么？')
  const body=content(f.prompts[0])
  const [first,second]=body.writtenHandover
  assert.ok(first && first.length<long.length && long.startsWith(first))
  assert.ok(first.isWellFormed() && !first.includes('\uFFFD'))
  assert.equal(second,'应该保留在后面的短笺')
  assert.equal(body.question,'现在最想说什么？')
  assert.ok(f.notices.includes('HANDOVER_LIMIT'))
})

test('no cross-post to boards, presence, exploration query, image generation, A2 or any public log',async t=>{
  const x=samples(t,files,{PERSONA_NAME:privateName,SEEDREAM_DAILY_SHARE:'true'})
  const images=[]
  const log=[]
  for (const method of ['log','error','warn','info','debug'])
    t.mock.method(console,method,(...args)=>log.push(args))
  const f=await lab(t,{handover:true,env:{DISCORD_PRESENCE:'true'},
    imageFetch:(_,init)=>{images.push(JSON.parse(init.body));return ok()},
    model:(_,i)=>completion(i===1?'我读到过'+derived+'。':'想送你一片小小的云。')})
  await f.say('你读了什么？')
  assert.ok(JSON.stringify(f.prompts[0]).includes(marker))
  await f.say('!主动开')
  f.advance(6*hour)
  await f.say('!检查')
  assert.equal(f.prompts.length,2)
  assert.equal(content(f.prompts[1]).writtenHandover,undefined)
  assert.ok(!JSON.stringify(f.prompts[1]).includes(marker))
  await f.say('!静音')
  f.advance(18*hour)
  await f.say('!配图发现')
  await f.say('!配图日记')
  assert.ok(f.posts.some(p=>p.id===D.discovery))
  assert.ok(f.posts.some(p=>p.id===D.diary))
  assert.ok(f.presence.length>0)
  assert.equal(images.length,3)
  const dbs=projections(f.directory)
  const shared=dbs.find(db=>db.rows.some(r=>r.origin?.startsWith('p3:p5-external:')))
  const queries=shared.rows.filter(r=>r.origin?.startsWith('p3:p5-external:')).map(r=>JSON.parse(r.body).query)
  assert.ok(queries.length>0 && queries.every(q=>q.includes('水彩')))
  const broadcasts=f.posts.filter(p=>p.id!==D.dm).map(p=>JSON.parse(p.body.get('payload_json')))
  const external=JSON.stringify([shared,queries,images,broadcasts,f.presence,f.notices,log,
    dbs.map(db=>[db.calls,db.ops,db.incidents])])
  for (const value of [marker,privateName,derived,x.dir,'writtenHandover'])
    assert.ok(!external.includes(value))
})
