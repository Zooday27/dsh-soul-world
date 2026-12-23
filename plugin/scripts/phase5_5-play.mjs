// Everything in the tour is fictional, including the two publishers.
// The adapter gets exactly the same closed question as the HTTP stub.
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { openPhase5, readingProvider } from '../src/index.js'
import { sampleArticles, sampleSources } from '../src/exploration/mock.js'

const hour = 3600000
const local = at => new Date(at + 8*hour).toISOString().slice(5,16).replace('T',' ')
const peer = 'tour'
const say = line => console.log('  ' + line)
const types = { corroborated:'两个出版方的摘要相符', opinion:'个人体验，单独保留', unconfirmed:'待核实' }
const reasons = { duplicate:'重复', bait:'标题党', spam:'推广', instruction:'指令注入',
  unsafe:'不安全', repeat:'读过', irrelevant:'不相关', source:'来源不明', format:'格式异常' }
const actions = { OFF:'开关已关闭', DND:'勿扰中，暂不打扰', CAP:'今日已达上限', SPACING:'离上次太近',
  UNANSWERED:'还没收到回应，不追发', REST:'正在休息', SILENT:'暂时没什么想分享的',
  IN_CONVERSATION:'刚聊过，等一等', SENT:'已交付给本地适配器', DUPLICATE:'和之前说过的太像了',
  ALREADY_USED:'这件事已经分享过了', LOW_INTEREST:'这会儿不太想说' }
const profiles = {
  n:['阿禾','水彩','我叫阿禾，喜欢水彩，出门总带着小画本。'],
  m:['微澜','旋律','我叫微澜，喜欢吉他和音乐。'],
  p:['小满','短诗','我叫小满，爱读短诗。'],
}
let world, options, now, count = 0, turn = 0, profile
const rootDir = fileURLToPath(new URL('../data/',import.meta.url))

function newBook(id) {
  world?.close()
  now = Date.UTC(2026,3,12,2)
  profile = profiles[id]
  options = {
    synthetic:true, directory:join(root, 'book-' + (++count)), create:false,
    clock:() => now, scheduler:false, peerId:peer,
    exploration:{ provider:readingProvider(sampleSources, query => {
      say('递给本地文章源的全部查询词「' + query + '」')
      return sampleArticles(query)
    }) },
    send(packet) {
      say((packet.proactive ? '主动来信' : '回复') + ' · ' + profile[0] + '  ' + packet.text)
      return { delivered:true }
    },
  }
  world = openPhase5({ ...options, create:true })
  world.createPersona(profile[2])
  world.life.start({offset:480})
  world.interaction.configure({enabled:true})
  // One synthetic common interest for the local sharing decision only.
  world.say('我喜欢' + profile[1] + '。')
  say('新场景 · ' + profile[2] + ' 你也提到过喜欢' + profile[1] + '。')
}
function topic() {
  const plan = world.exploration.preview()
  const goal = world.life.state().goals.at(-1)
  say('选题 · ' + plan.name + '，' + plan.season + '，' + plan.stage)
  say('本地创作目标 · ' + goal.text + '  ' + goal.done + '/' + goal.total)
}
async function read() {
  const r = await world.exploration.explore()
  if (r.status === 'ALREADY_READ') return say('今天已经读过，重启也不重复抓取。')
  if (r.status !== 'DONE') return say('本次阅读没有完成。')
  say('取回 ' + r.count + ' 篇 · 筛掉 ' + Object.entries(r.dropped).map(([k,n]) =>
    (reasons[k] ?? k) + ' ' + n).join('，'))
  say('新增外部观察 ' + r.ids.length + ' 条。')
  if (r.queued) {
    const note = world.life.events().find(e => e.id === r.queued)
    say('读后感 · ' + note.text)
    say('加入分享候选 #' + note.id + '，还没有发出。')
  }
}
function sources() {
  const items = world.exploration.observations()
  if (!items.length) say('还没有阅读记录。先选 2。')
  for (const item of items.slice(-4)) {
    say('观察 #' + item.id + ' · ' + local(item.fetchedAt) + ' · ' + types[item.status])
    say(item.summary)
    for (const r of item.sources) say('  ' + r.title + '  ' + r.url)
  }
}
function pass(ms) { now += ms; world.life.tick() }
function diary() {
  const end = Date.parse(world.life.state().date + 'T00:00:00+08:00') + 24*hour
  pass(end-now)
  const page = world.life.diaries().at(-1)
  if (page) {
    say('日记 · ' + page.date + ' · 关联 #' + page.links.join('、#'))
    say(page.text)
  } else say('今天还没有可写的片段。')
}
async function share() {
  const result = await world.interaction.poll()
  say('联系判断 · ' + (actions[result] ?? result))
}
function menu() {
  const s = world.interaction.status()
  console.log('')
  say(profile[0] + ' · ' + local(now) + '  UTC+8 · 主动联系' + (s.settings.enabled ? '开启' : '关闭') +
    ' · 今日 ' + s.used + '/' + s.settings.limit)
  stdout.write('\n  1 看选题     2 读文章     3 查出处     4 到午夜写日记\n' +
    '  5 判断分享   6 到早上八点再判断        7 追问来源\n' +
    '  K 主动开关   R 重启       N 水彩       M 旋律    P 短诗\n' +
    '  A 从头看完整流程          0 退出\n> ')
}
async function select(key) {
  switch (key) {
    case '1': topic(); break
    case '2': await read(); break
    case '3': sources(); break
    case '4': diary(); break
    case '5': await share(); break
    case '6': {
      const morning = Date.parse(world.life.state().date + 'T08:00:00+08:00')
      pass(morning-now + (morning < now ? 24*hour : 0))
      await share()
      break
    }
    case '7':
      say('你 · 刚才那篇文章的出处和链接呢？')
      await world.onText({type:'text',fromSelf:false,senderId:peer,chatId:peer,
        messageId:String(++turn),text:'刚才那篇文章的出处和链接呢？'})
      break
    case 'r':
      world.close()
      world = openPhase5(options)
      say('已重开同一组 SQLite，保留 ' + world.exploration.observations().length + ' 条外部观察。')
      break
    case 'k': world.interaction.configure({enabled:!world.interaction.status().settings.enabled}); break
    case 'n': case 'm': case 'p': newBook(key); break
    case 'a':
      newBook(Object.keys(profiles).find(k => profiles[k] === profile))
      for (const step of ['1','2','3','4','5','r','6','7']) await select(step)
      break
    default: say('请选择菜单上的按键。')
  }
}

mkdirSync(rootDir,{recursive:true})
const root = mkdtempSync(join(rootDir,'p55-tour-'))
const rl = createInterface({input:stdin,output:stdout,terminal:Boolean(stdin.isTTY)})
rl.on('SIGINT', () => rl.close())
try {
  console.log('窗边读报 · 一本小小的灵感簿')
  say('离线合成试用，网站与出处均为样例。按 A 回车看完整流程，或逐步选择。')
  say('演示中开启了本地分享，实际插件默认关闭。N / M / P 分别新开一页。')
  newBook('n')
  menu()
  for await (const line of rl) {
    const key = line.trim().toLowerCase()
    if (key === '0') break
    await select(key)
    menu()
  }
} finally {
  rl.close()
  try { world?.close() } finally { rmSync(root,{recursive:true,force:true,maxRetries:3}) }
  say('已清理本次试用库。')
}
