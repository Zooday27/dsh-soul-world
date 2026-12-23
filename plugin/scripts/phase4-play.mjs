// Keystrokes pick offline scenes. Only the usual filtered text envelope
// reaches the reply fixture, never the dashboard or life engine.
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPhase4, offlineFixture } from '../src/index.js'

const hour = 3600000
const day = 24 * hour
const start = Date.UTC(2026, 3, 12, 6)
const peer = 'sketchbook'
const data = fileURLToPath(new URL('../data/', import.meta.url))
const time = at => new Date(at).toISOString().slice(5, 16).replace('T',' ')
const print = line => console.log('  ' + line)
let world, options, now, scene = 0, turn = 0

function answer({ question, perspective: { thoughts } }) {
  const find = prefix => thoughts.find(t => t.startsWith(prefix))
  const writing = find('我给《')
  const recent = find('最近的一件事：')?.slice('最近的一件事：'.length)
  const thought = find('我写下的感想：')?.slice('我写下的感想：'.length)
  if (question.includes('读一句')) return writing || recent?.split(' 接下来')[0] || '等我攒到第一句就念给你听。'
  if (recent) return recent.split(' 接下来')[0] + (find('慢慢发现') ?? thought ?? '')
  return '刚醒，脑袋里还留着半场梦。等会儿想去窗边坐一坐。'
}
const connection = {
  approved: true, provider: 'offline', model: 'window',
  llm: offlineFixture({
    listProviders: () => [{ id: 'offline' }],
    async *stream({ messages }) {
      yield { type: 'text-delta', text: answer(JSON.parse(messages[0].content[0].text)) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }),
}

function begin(past = false) {
  world?.close()
  now = start
  options = { directory: join(root, 'book-' + (++scene)), peerId: peer, synthetic: true,
    clock: () => now, scheduler: false, connection }
  world = openPhase4({ ...options, create:true })
  world.createPersona('阿禾，喜欢水彩，习惯随身带一支铅笔，重视守约。')
  const cfg = { offset:0, dates:[{ on:'04-13', kind:'birthday' }] }
  if (past) {
    world.life.migrate([
      { key:1, at:start-180*day, type:'event', text:'我在旧车站等过一场雨。', noCloud:false },
      { key:2, at:start-180*day+hour, type:'diary', text:'候车室的钟慢了两格，我把它画了下来。', refs:[1], noCloud:false },
      { key:3, at:start-175*day, type:'development', text:'从那时起喜欢在车票背面速写。', noCloud:false },
    ], cfg)
    print('旧手记 · 迁移前的发展与此后的演化分开，空白的 175 天不补写。')
    for (const row of world.life.timeline()) print(time(row.at) + '  ' + row.text)
  } else {
    world.life.start(cfg)
    print('阿禾的目标是攒六幅小画，每幅配一句诗。明天是她的生日。')
  }
}
function dashboard() {
  const state = world.life.state()
  const emotions = world.emotions().map(e => e.name).slice(0, 3).join('、')
  const goal = state.goals.at(-1)
  console.log('')
  print(time(now) + '  ·  ' + (state.paused ? '生活已暂停' : state.routine.activity + ' / ' + state.routine.availability) +
    '  ·  ' + (emotions || '心绪平稳'))
  print(goal.text + '  ' + '●'.repeat(goal.done) + '○'.repeat(goal.total-goal.done) +
    '   ' + goal.done + '/' + goal.total + '    下一步  ' + state.plan.text)
  stdout.write('\n  1 到下午动笔    2 走过一天      3 停机 72 小时   4 离开 30 天\n' +
    '  5 翻日记        6 看演化        7 问问近况       8 听一行诗\n' +
    '  P 暂停或继续    R 重启          M 迁移旧手记     N 另开一本    0 退出\n> ')
}
function show(run) {
  const kind = { live:'日常', detail:'详细补算', chapter:'压缩补算', paused:'暂停', idle:'没有新时段' }[run.mode]
  print(kind + ' · ' + run.events + ' 件经历，' + run.diaries + ' 篇新日记')
  if (run.events) {
    const events = world.life.events().slice(-run.events)
    for (const row of events) {
      print(time(row.at) + '  ' + row.text)
      if (row.adjusted) print('              计划有变 · ' + row.plan.text + '。')
    }
  }
}
function restart(elapsed) {
  const paused = world.life.state().paused
  world.close()
  now += elapsed
  world = openPhase4({ ...options, downtime: elapsed > 3*day ? 'host' : 'process' })
  print('重新打开同一组 SQLite 文件，承接原有进度。')
  if (elapsed) show(paused ? { mode:'paused', events:0, diaries:0 } : world.life.operations().at(-1))
}
function diary() {
  const pages = world.life.diaries().slice(-3)
  if (!pages.length) print('日记在一天结束时写下。按 2 走过一天，再来看看。')
  for (const p of pages) {
    print('─ ' + p.date + ' · ' + (p.priorOnly ? '旧手记' : '日记') + ' · ' + p.links.length + ' 条出处')
    print(p.text)
  }
}
function growth() {
  const rows = world.life.evolution()
  print('初始人格 · ' + world.get(1).text)
  if (!rows.length) print('还没有候选。按 1 画第一幅，隔几天再看变化。')
  const threshold = world.life.state().evidenceDays
  for (const r of rows.slice(-6)) {
    const status = r.status === 'active' ? '生效' : '候选'
    print(time(r.at) + '  ' + status + ' · ' + r.value + '  ·  ' + r.dates.length +
      '/' + threshold + ' 天  依据 #' + r.evidence.join('、#'))
  }
  print('只看不同日期的亲历，不需要点批准。人格核心保持原样。')
}
async function chat(text) {
  print('你 · ' + text)
  const ack = await world.onText({
    type:'text', senderId:peer, chatId:peer, fromSelf:false, text, messageId:String(++turn),
  }, ({ text }) => { print('阿禾 · ' + text); return { delivered:true } })
  if (!ack) print('这次没有交付回复。')
}
async function select(k) {
  switch (k) {
    case '1': now = Math.floor(now / day) * day + 15 * hour + (now % day >= 15 * hour ? day : 0)
      show(world.life.tick()); break
    case '2': now += day; show(world.life.tick()); break
    case '3': restart(3 * day); break
    case '4': restart(30 * day); break
    case '5': diary(); break
    case '6': growth(); break
    case '7': await chat('这阵子你过得怎么样？'); break
    case '8': await chat('能给我读一句你写的诗吗？'); break
    case 'p':
      if (world.life.state().paused) { world.life.resume(); print('从现在继续，暂停期间不补写。') }
      else { world.life.pause(); print('已暂停，可以试着让时间走过几天。') }
      break
    case 'r': restart(0); break
    case 'm': begin(true); break
    case 'n': begin(); break
    default: print('请选择一个菜单按键。')
  }
}

mkdirSync(data, { recursive:true })
const root = mkdtempSync(join(data, 'p4-tour-'))
const rl = createInterface({ input:stdin, output:stdout, terminal:Boolean(stdin.isTTY) })
rl.on('SIGINT', () => rl.close())
try {
  console.log('阿禾的窗边  ·  六幅画，六行诗\n离线合成试用，按键后回车。建议先试 1 → 6 → 3 → 5 → 6 → 8 → R → 4。')
  begin()
  dashboard()
  for await (const line of rl) {
    const key = line.toLowerCase().trim()
    if (key === '0') break
    await select(key)
    dashboard()
  }
} finally {
  rl.close()
  world?.close()
  rmSync(root, { recursive:true, force:true, maxRetries:3 })
  print('已清理本次试用库。')
}
