import test from 'node:test'
import assert from 'node:assert/strict'
import { openPhase5 } from '../src/index.js'
import { lab, epoch, day, hour } from './fixtures/phase5-lab.mjs'

const minute = 60000
const enabled = { enabled:true, intervalMinutes:0, quiet:null }
const event = '我完成了码头水彩的最后一笔。'
const other = '我学会了用嘴巴模仿白鹭清晨的叫声。'

test('PRO-003..007 independent gates survive restart; silence lasts until peer replies', async t => {
  const f = lab(t)
  const id = f.world.lifeEvent(event)
  assert.equal(await f.engine.poll(),'OFF')
  f.engine.configure({enabled:true, quiet:['09:00','11:00']})
  assert.equal(await f.engine.poll(),'DND')
  f.after(hour)
  assert.equal(await f.engine.poll(),'SENT')
  assert.equal(f.offers[0].to,'demo')
  assert.match(f.offers[0].text,/码头/)
  f.world.lifeEvent(other)
  assert.equal(await f.engine.poll(),'SPACING')
  f.offline(90*minute)
  assert.equal(await f.engine.poll(),'UNANSWERED')
  await f.chat('看到了。')
  assert.equal(await f.engine.poll(),'IN_CONVERSATION')
  f.after(5*minute)
  assert.equal(await f.engine.poll(),'SENT')
  f.engine.configure({enabled:false})
  f.open()
  assert.equal(await f.engine.poll(),'OFF')
  const history = f.engine.history()
  const offer = history.find(r => r.trigger === id)
  assert.equal(offer.text,f.offers[0].text)
  assert.equal(offer.result,'SENT')
  assert.equal(f.offers.length,2)
  assert.equal(f.engine.status().used,2)
})

test('PRO-005 default 15 actual debits, across restart; user replies and late ACK are not charged', async t => {
  const f = lab(t)
  assert.equal(f.engine.status().settings.limit,15)
  f.engine.configure(enabled)
  const subjects = ['河岸边的落日手稿','闹钟的拆装分解图','小提琴的第三首变奏','森林路线的木刻地图',
    '四月旅行的窗景相册','一盏灯的陶土原型','给朋友的旧衣改造','六页春天花卉图鉴',
    '剧本末幕的旁白定稿','邮票小册子的封面','书房角落的收纳木架','蜻蜓翅膀的逆光速写',
    '咖啡店橱窗的小报','远航故事的初版绘本','屋顶阳台的栽种计划','剪纸窗花的边角装饰']
  for (const [i,subject] of subjects.entries()) {
    if (i === 7) f.open()
    f.world.lifeEvent('我完成了' + subject + '。')
    assert.equal(await f.engine.poll(),i === 15 ? 'CAP':'SENT',subject)
    assert.ok(await f.chat('收到了第' + i + '条。'))
    f.after(6*minute)
  }
  assert.equal(f.offers.length,15)
  assert.equal(f.chatlog.length,16)
  assert.equal(f.engine.status().remaining,0)
  f.offline(day)
  assert.equal(f.engine.status().used,0)
  assert.equal(await f.engine.poll(),'SENT')
})

test('exact fixed-offset midnight reset, overnight quiet hours, spacing crosses the day boundary', async t => {
  const f = lab(t,{at:epoch+4*hour-1,rules:{offset:480}})
  f.engine.configure({ enabled:true,limit:1,intervalMinutes:650,quiet:['23:00','07:30'] })
  f.world.lifeEvent(event)
  assert.equal(await f.engine.poll(),'SENT')
  await f.chat('收到了。')
  f.after(hour)
  assert.equal(await f.engine.poll(),'CAP') // 22:59:59.999
  f.after(1)
  assert.equal(await f.engine.poll(),'DND') // 23:00:00
  f.after(hour-1)
  assert.equal(f.engine.status().date,'2026-04-12')
  assert.equal(f.engine.status().used,1)
  f.after(1)
  assert.equal(f.engine.status().date,'2026-04-13')
  assert.equal(f.engine.status().used,0)
  f.after(450*minute-1)
  assert.equal(await f.engine.poll(),'DND')
  f.after(1)
  assert.equal(await f.engine.poll(),'SPACING')
  f.world.lifeEvent(other)
  f.after(2*hour)
  assert.equal(await f.engine.poll(),'SENT')
})

test('conflict, low importance and opt-out prevent automatic greetings', async t => {
  const f = lab(t)
  f.engine.configure(enabled)
  assert.equal(await f.engine.poll(),'SILENT')
  f.world.lifeEvent('刚才打开了一扇窗。')
  assert.equal(await f.engine.poll(),'SILENT')
  await f.chat('你必须同意我。')
  f.after(hour)
  f.world.lifeEvent(event)
  assert.equal(await f.engine.poll(),'GIVE_SPACE')
  assert.deepEqual(f.offers,[])
  for (const invalid of [{limit:-1},{quiet:['24:00','06:00']},{enabled:1},{mode:'always'},
    {intervalMinutes:-1},{initiative:'pushy'},{quiet:['12:00','12:00']}])
    assert.throws(() => f.engine.configure(invalid), {code:'SETTINGS'})
})

test('PRO-007 similar content blocked by text across different source ids', async t => {
  const f = lab(t)
  f.engine.configure(enabled)
  f.world.lifeEvent(event)
  assert.equal(await f.engine.poll(),'SENT')
  await f.chat('嗯。')
  f.after(6*minute)
  f.world.lifeEvent(event.replace('。','啦！'))
  assert.notEqual(await f.engine.poll(),'SENT')
  assert.equal(f.offers.length,1)
})

for (const kind of ['FAILED','UNCERTAIN']) test('PRO-009 ' + kind + ' is terminal across restarts and deletion', async t => {
  const f = lab(t)
  f.engine.configure({...enabled,limit:1})
  const id = f.world.lifeEvent(event)
  f.deliver(() => { if (kind==='FAILED') return { delivered:false }; throw Error('lost ack') })
  assert.equal(await f.engine.poll(),kind)
  const first = f.engine.history()[0]
  assert.equal(first.result,kind)
  f.world.forget(id)
  f.open()
  assert.equal(f.engine.history()[0].text,null)
  assert.throws(() => f.world.forget(first.id),{code:'PROTECTED'})
  assert.equal(await f.engine.poll(),'CAP')
  assert.equal(f.offers.length,1)
})

test('no-cloud, fading, vendor revocation and demand for fake credit never authorize proactive text', async t => {
  const f = lab(t)
  f.engine.configure(enabled)
  const source = f.world.say('只在这里保留。',{noCloud:true})
  f.world.lifeEvent(event,{inputs:[source]})
  f.world.fade(f.world.lifeEvent(other))
  f.open()
  assert.equal(await f.engine.poll(),'SILENT')
  f.world.lifeEvent('我收到了一个好消息。')
  f.world.revokeVendor()
  f.open()
  assert.equal(await f.engine.poll(),'NOT_READY')
  assert.equal(f.offers.length,0)
})

test('pinned plan, admission and spending hold across competing instances while the ACK is pending', async t => {
  const f = lab(t)
  const answer = Promise.withResolvers()
  f.deliver(() => answer.promise)
  f.engine.configure({...enabled,limit:1})
  f.world.lifeEvent(event)
  const competing = openPhase5(f.opts)
  try {
    const sending = f.engine.poll()
    assert.equal(await f.engine.poll(),'BUSY')
    assert.equal(await competing.interaction.poll(),'CAP')
    assert.equal(f.offers.length,1)
    answer.resolve({delivered:true})
    assert.equal(await sending,'SENT')
    competing.interaction.configure({enabled:false})
    assert.equal(await f.engine.poll(),'OFF')
  } finally { competing.close() }
})

test('scheduled sender can volunteer with no chat, kill switch prevents subsequent sends', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const f = lab(t,{scheduler:true})
  f.engine.configure(enabled)
  f.world.lifeEvent(event)
  f.after(15*minute)
  t.mock.timers.tick(15*minute)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.offers.length,1)
  await f.chat('收到啦')
  f.world.lifeEvent(other)
  f.engine.configure({enabled:false})
  f.after(15*minute)
  t.mock.timers.tick(15*minute)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.offers.length,1)
})

test('PRO-010/015: initiative and a local anniversary', async t => {
  const a = lab(t)
  const b = lab(t,{rules:{dates:[{kind:'anniversary',on:'04-13'}]}})
  a.engine.configure({...enabled,initiative:'quiet'})
  a.after(6*hour)
  assert.equal(await a.engine.poll(),'LOW_INTEREST')
  a.engine.configure({initiative:'normal'})
  assert.equal(await a.engine.poll(),'SENT')
  b.engine.configure({...enabled,initiative:'quiet'})
  b.offline(day)
  assert.equal(await b.engine.poll(),'SENT')
  assert.match(b.offers[0].text,/纪念日/)
})

test('PRO-001/014: return to a suspended thread and trace the reason', async t => {
  const f = lab(t)
  f.engine.configure(enabled)
  await f.chat('我们还没聊完山里的北斗星。')
  f.after(hour)
  assert.equal(await f.engine.poll(),'SENT')
  const entry = f.engine.history().at(-1)
  assert.equal(entry.kind,'thread')
  assert.match(entry.text,/北斗星/)
  assert.equal(entry.evidence.recent,true)
})
