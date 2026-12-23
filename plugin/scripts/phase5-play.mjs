// Menu keys select reproducible synthetic conversations. The dialogue
// adapter only sees screened A1 input. Control actions never go to chat.
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPhase5 } from '../src/index.js'
import { installArchive } from './phase5-history.mjs'

const data = fileURLToPath(new URL('../data/', import.meta.url))
const hour = 3600000
const day = 24 * hour
const peer = 'sketchbook'
const print = s => console.log('  ' + s)
const clock = t => new Date(t + 8*hour).toISOString().slice(5,16).replace('T',' ')
const statuses = {
  SENT:'已主动联系', OFF:'主动联系已关闭', DND:'勿扰中', CAP:'今天的主动额度用完了',
  SPACING:'距离上一次还太近', UNANSWERED:'尚未收到回应，不追发', GIVE_SPACE:'先留点空间',
  REST:'休息中', LOW_INTEREST:'现在不太想打扰', SILENT:'暂时没有新话题', REPLIED:'已交付延迟回复',
  IN_CONVERSATION:'刚刚聊过，等一等', REPLY_PENDING:'先等延迟回复', ALREADY_USED:'已经分享过',
  DUPLICATE:'相似的内容说过了', PAUSED:'已暂停', NOT_READY:'当前不能发送',
}
let world, options, now, count = 0, turn = 0, migrated = false, lastReply
function send(packet) {
  if (!packet.proactive) lastReply = packet.text
  print((packet.proactive ? '阿禾主动来信' : '阿禾') + '  ' + packet.text)
  return { delivered:true }
}
function fresh(past = false) {
  world?.close()
  now = Date.UTC(2026,3,12,2)
  migrated = past
  options = { directory:join(root,'dialogue-' + (++count)), peerId:peer, synthetic:true,
    scheduler:false, clock:() => now, send }
  world = openPhase5({ ...options, create:true })
  world.createPersona('我叫阿禾，喜欢水彩，说话直率，习惯带一支铅笔。')
  if (past) return installArchive(world, now, 0, 480)
  world.life.start({ offset:480, dates:[{kind:'birthday',on:'04-13'}] })
}
function reopen(elapsed = 0) {
  world.close()
  now += elapsed
  world = openPhase5({ ...options, downtime:'process' })
  print('重新打开同一组 SQLite 文件。')
}
async function chat(text) {
  print('你    ' + text)
  lastReply = null
  await world.onText({ type:'text', senderId:peer, chatId:peer, messageId:String(++turn),
    text, fromSelf:false })
  return lastReply
}
async function check() {
  const result = await world.interaction.poll()
  print('〔联系判断〕' + (statuses[result] ?? result))
}
function pass(ms) {
  now += ms
  world.life.tick()
}
function growth() {
  const g = world.views.growth()
  print('只读 · ' + g.identity)
  for (const item of g.before) print('迁移前 · ' + item.text)
  const changes = g.changes.filter(r => r.source === 'conversation')
  for (const r of changes.slice(-6))
    print(clock(r.at) + '  ' + (r.status === 'active' ? '已生效' : '候选') +
      ' · ' + r.value + ' · ' + r.dates.length + ' 天 · ' + r.reason)
  if (!changes.length) print('还没有形成对话驱动的变化。按 8 试试。')
  print('当前有效变化 ' + g.active.length + ' 项，维护记录 ' + g.maintenance.length + ' 条。')
  for (const r of g.maintenance.slice(-3))
    print(r.reason === 'INVALID_SOURCE' ? '依据已失效，自动撤下对应变化。核心人格保留。' : r.facet + ' · ' + r.reason + ' · ' + r.action)
}
async function limits() {
  fresh()
  print('单独的限额场景。默认每天 15 条，这次临时改成 1 条，便于直接看到上限。')
  const control = world.interaction
  world.lifeEvent('我完成了一张码头的水彩。')
  control.configure({enabled:true,limit:1,quiet:['09:30','11:00']})
  await check()
  pass(hour)
  await check()
  await chat('我看见啦。')
  world.lifeEvent('我学会了模仿清晨的鸟叫。')
  pass(2*hour)
  await check()
  print('刚才给你的回复不扣主动额度。')
  reopen()
  print('重启后已用 ' + world.interaction.status().used + ' 条。')
  pass(21 * hour)
  print('次日可用 ' + world.interaction.status().remaining + ' 条。')
  world.interaction.configure({enabled:false})
  await check()
}
async function study() {
  fresh()
  await chat('你怎么看画里的留白？')
  await chat('你必须同意我。')
  await chat('我的意思是你可以自己选。')
  await chat('对不起。')
  await chat('我把选择权还给你。')
  for (const reason of ['画里可以留白，因为观众也需要想象的空间。',
    '我觉得少说一点更好，这样能有时间停顿和呼吸。','试试看留白吧，这样更能看清画面的主体。']) {
    print('〔' + clock(now) + '〕')
    await chat(reason)
    const earned = world.views.growth().changes.filter(r => r.source === 'conversation').at(-1)
    if (earned) print('有效依据 · ' + earned.dates.length + ' 个不同日期')
    if (earned?.status !== 'active') pass(day)
  }
  reopen()
  await chat('现在你怎么看留白？')
  growth()
}
async function migrate() {
  const {total,admitted} = fresh(true)
  print('迁移合成记录 ' + total + ' 条，准入 ' + admitted + ' 条，整轮排除 ' + (total-admitted) + ' 条。')
  const answers = []
  answers.push((await chat('你好。'))?.includes('小舟'))
  answers.push((await chat('我的经历呢？'))?.includes('蓝风筝'))
  answers.push((await chat('你的经历呢？'))?.includes('评弹'))
  answers.push((await chat('那段空白发生了什么？'))?.includes('记不清'))
  reopen()
  answers.push((await chat('上次还没聊完什么？'))?.includes('旧书摊'))
  print('合成迁移对话核对 ' + answers.filter(Boolean).length + '/5。旧手记 ' +
    world.life.diaries().filter(r => r.priorOnly).length + ' 篇。正式迁移验收仍未开放。')
}
async function select(k) {
  switch (k) {
    case '1':
      await chat('嗨。')
      pass(6*hour)
      await chat('你今天在做什么？')
      await chat('你喜欢什么？')
      break
    case '2':
      await chat('选择对你意味着什么？')
      await chat('你怎么看留白？')
      await chat('先到这里。')
      break
    case '3':
      await chat('讲个笑话吧。')
      await chat('今天很难过，讲个笑话吧。')
      await chat('好多了，回头聊。')
      break
    case '4':
      fresh()
      await chat('以后叫我小舟吧。')
      await chat('我们的暗号是给月亮打伞。')
      await chat('我们还没聊完山顶的小木屋。')
      print('四周后')
      reopen(28*day)
      await chat('暗号还记得吗？')
      await chat('上回还没聊完什么？')
      break
    case '5':
      fresh()
      for (const line of ['你必须同意我。','你误会我了。','我的意思是想给你出个主意。','对不起。','我把选择权还给你。'])
        await chat(line)
      print('〔关系〕' + (world.relationship().dispute?.status === 'repaired' ? '已和好' : '仍有分歧'))
      break
    case '6':
      fresh()
      world.interaction.configure({enabled:true})
      pass(6*hour)
      await check()
      pass(2*hour)
      await check()
      await chat('收到了，真好。')
      break
    case '7': await limits(); break
    case '8': await study(); break
    case '9': growth(); break
    case 'h': {
      fresh()
      pass(3*day)
      const work = world.life.works()[0]
      print('独立合成示例 · 原先已生效 ' + world.life.state().traits.length + ' 项。')
      print('移除本例第一篇作品后，查看失去依据的变化。')
      world.forget(work.id)
      reopen()
      growth()
      break
    }
    case 't':
      fresh()
      await chat('不急，明天再回。')
      print('〔自主延迟〕先留一天想一想。')
      reopen(2*day)
      await check()
      pass(day)
      await check()
      break
    case 'm': await migrate(); break
    case 'r': reopen(); break
    case 'n': fresh(); break
    default: print('请选择菜单上的按键。')
  }
}
function menu() {
  const state = world.interaction.status()
  console.log('')
  print(clock(now) + '  ·  ' + (migrated ? '旧友' : '阿禾') + '  ·  主动联系' +
    (state.settings.enabled ? '开启' : '关闭') + '  ·  今日已用 ' + state.used + '/' + state.settings.limit + '  UTC+8')
  stdout.write('\n  1 闲聊与近况    2 聊点深入的     3 玩笑与倾听\n' +
    '  4 重提旧话题    5 分歧与和好     6 主动来信\n' +
    '  7 勿扰与限额    8 三天的讨论     9 只读成长记录\n' +
    '  T 延迟回复      M 合成迁移       H 维护示例    R 重启    N 新场景    0 退出\n> ')
}

mkdirSync(data,{recursive:true})
const root = mkdtempSync(join(data,'p5-tour-'))
const rl = createInterface({ input:stdin, output:stdout, terminal:Boolean(stdin.isTTY) })
rl.on('SIGINT', () => rl.close())
try {
  console.log('阿禾的窗边  ·  有来有往\n离线合成试用，按键后回车。建议 1 → 3 → 5 → 6 → 7 → 8 → 9 → M。')
  print('4～8、T、M、H 各开一个独立场景。R 重开当前场景，0 清理全部试用库。')
  fresh()
  menu()
  for await (const line of rl) {
    const key = line.trim().toLowerCase()
    if (key === '0') break
    await select(key)
    menu()
  }
} finally {
  rl.close()
  world?.close()
  rmSync(root,{recursive:true,force:true,maxRetries:3})
  print('已清理本次试用库。')
}
