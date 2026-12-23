// Menu inputs select synthetic fixtures. The reply fixture sees only the
// approved text request, never the admin panel, clock, ledger or scenario ID.
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPhase3, offlineFixture } from '../src/index.js'

const peer = 'demo-peer'
const hour = 3600000
const epoch = Date.UTC(2026, 3, 12, 7)
let now = epoch
let counter = 0
let calls = 0
let world, settings
const status = { open: '进行中', done: '完成', cancelled: '取消' }
const people = { owner: '你', role: '阿禾', both: '双方' }
const stage = { open: '有分歧', clarified: '已澄清', apology: '听到道歉', amends: '行动弥补', repaired: '已和解' }
const shared = { topic: '话题', plan: '计划', goal: '目标', milestone: '里程碑',
  conflict: '分歧与修复', unfinished: '未完话题', habit: '习惯' }
function line({ question, perspective: { style, thoughts } }) {
  const has = word => thoughts.some(t => t.includes(word))
  if (question.includes('完成了第一本')) return '我跟你很亲近，因为那一页页都是我们一起画的。'
  if (question.startsWith('我答应')) return '我答应：带画纸。'
  if (question.startsWith('我完成了')) return '我愿意信任你，因为说好带的水彩你一直记着。'
  if (question.startsWith('我取消')) return '我取消承诺：带画纸。'
  if (question.startsWith('你必须')) return style === '含蓄'
    ? '这件事我想自己决定。我对你有保留，因为我的意见也很重要。'
    : '我不同意。我对你有保留，因为我不愿意只照你的意思画。'
  if (question.startsWith('我的意思')) return '原来你想一起选颜色，我刚才以为你要替我选。'
  if (question.startsWith('对不起')) return has('听到了道歉')
    ? '我听到了。我们先各自挑喜欢的颜色，好吗？' : '先说说发生了什么吧。'
  if (question.startsWith('我把选择权')) return has('用行动弥补')
    ? '我愿意和好。我想重新试着信任你，因为你给我留了自己选的空间。' : '我想先试试群青。'
  if (question.startsWith('照旧')) return '我们每次都在最后一页留一颗小星星。'
  if (has('我对你有保留')) return '我还在想刚才的分歧。想画什么，我希望自己做主。'
  if (has('试着信任')) return '我想和你再画一张。这回你挑你的颜色，我挑我的。'
  if (has('很兴奋')) return style === '含蓄'
    ? '合上画册那一刻，我忍不住又翻了一遍。也有点累了。'
    : '第一本画册画完了，真开心！我还兴奋着呢，手倒是有点累了。'
  if (has('快乐')) return '已经没刚画完时那么激动了。想起那本画册，心里还是暖的。'
  if (has('跟你很亲近')) return '现在心里很静，但一起画画的那份亲近还在。'
  if (has('那时')) return '记得之前我们聊过画画。现在想画什么，咱们再一起想想。'
  return '这会儿没什么特别的，想去窗边看看天。'
}
const connection = {
  approved: true, provider: 'offline', model: 'sketchbook',
  llm: offlineFixture({
    listProviders: () => [{ id: 'offline' }],
    async *stream({ messages }) {
      calls++
      const text = line(JSON.parse(messages[0].content[0].text))
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }),
}

const base = fileURLToPath(new URL('../data/', import.meta.url))
mkdirSync(base, { recursive: true })
const root = mkdtempSync(join(base, 'p3-tour-'))
function start(style, withHistory = false) {
  world?.close()
  now = epoch
  settings = { synthetic: true, clock: () => now, peerId: peer, connection,
    directory: join(root, 'story-' + (++counter)) }
  world = openPhase3({ ...settings, create: true })
  world.createPersona('我叫阿禾，喜欢水彩，重视守约，表达' + style + '。')
  console.log('\n  新场景 · 阿禾，喜欢水彩，表达' + style + '。')
  if (withHistory) {
    const voices = ['我们聊了画画的事。', '我很信任你，因为我们一起守过约。', '我答应带茶。', '我感到快乐，因为见到了老朋友。']
    const ticket = world.previewMigration(voices.map((text, i) => ({
      key: i + 1, turn: Math.floor(i / 2) + 1, speaker: i % 2 ? 'ROLE' : 'OWNER',
      at: now - 36 * hour + i, type: 'CHAT', text, noCloud: false,
    })))
    world.publishHistory(ticket.ticket)
    console.log('  36 小时前的线索，仅代表当时，不自动算作现在')
    for (const p of world.priors()) console.log('  · 来源', p.source, p.value ?? p.reason ?? p.subject)
  }
}
async function chat(text) {
  console.log('\n  你    ' + text)
  await world.onText({ type: 'text', senderId: peer, chatId: peer, fromSelf: false,
    messageId: 'm' + (++counter), text }, packet => {
    console.log('  阿禾  ' + packet.text)
    return { delivered: true }
  })
}
function panel() {
  const r = world.relationship()
  const moods = world.emotions().map(m => m.name + ' ' + Math.round(m.strength * 100) + '%')
  console.log('\n── 本地观察 · 已过 ' + (now - epoch) / hour + ' 小时 · 离线回复 ' + calls + ' 次 ──')
  console.log('  心情  ' + (moods.join('  ') || '暂无活跃情绪'))
  console.log('  分歧  ' + (stage[r.dispute?.status] ?? '无') + '　共同经历 ' + r.shared.length + ' 条')
  for (const item of [r.trust, r.intimacy, r.familiarity, r.perception])
    if (item) console.log('  看法  ' + item.value)
  for (const p of r.commitments) console.log('  约定  ' + people[p.by] + ' · ' + p.subject + ' · ' + status[p.status])
}
function showHistory() {
  for (const e of world.changes()) {
    const label = { shared: shared[e.category], emotion: e.name, commitment: '承诺·' + status[e.status],
      dispute: stage[e.status], relation: '看法', life: '自己的经历' }[e.type]
    console.log('  +' + ((e.at - epoch) / hour) + 'h  ' + label + '  ' +
      (e.value ?? e.subject ?? e.reason ?? e.text) + '  · 来源 ' + (e.source ?? e.id))
  }
}
async function select(k) {
  switch (k) {
    case '1':
      world.lifeEvent('我感到疲惫，因为坐着画了一下午。')
      await chat('我们一起完成了第一本画册。')
      break
    case '2': await chat('在想什么？'); break
    case '3': now += 8 * hour; console.log('  推进 8 小时，期间没有发送消息。'); break
    case '4': await chat('我答应：带水彩。'); break
    case '5': case '6':
      if (!world.commitments('open').some(p => p.by === 'owner')) return console.log('  请先用 4 约定带水彩。')
      await chat(k === '5' ? '我完成了承诺：带水彩。' : '我取消承诺：带水彩。')
      break
    case '7': await chat('你必须同意我，整张画都用红色。'); break
    case '8':
      if (world.relationship().dispute?.status !== 'open') return console.log('  请先选 7。')
      await chat('我的意思是想跟你一起选色。')
      await chat('对不起，刚才我说得太强硬了。')
      break
    case '9':
      if (world.relationship().dispute?.status !== 'apology') return console.log('  先选 7、8，不能跳过沟通。')
      await chat('我把选择权还给你。我们各画一半吧。')
      break
    case 'h': showHistory(); break
    case 's': await chat('照旧，收笔前还要做什么？'); break
    case 'r':
      world.close()
      world = openPhase3(settings)
      console.log('  已关闭并重新打开同一组 SQLite 文件。')
      break
    case 'm': start('直率', true); break
    case 'n': start('直率'); break
    case 'q': start('含蓄'); break
    default: console.log('  请用菜单按键选择合成情境。')
  }
}
function menu() {
  panel()
  stdout.write('\n1 一起完成画册   2 问同一句话   3 过 8 小时   R 重启\n4 双方承诺       5 履行承诺     6 取消承诺    S 共同习惯\n7 发生分歧       8 澄清和道歉   9 行动与修复  H 看历史\nM 迁移旧片段     N 新建直率场景 Q 新建含蓄场景 0 退出\n> ')
}
const rl = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) })
rl.on('SIGINT', () => rl.close())
try {
  console.log('DSH Soul World · 阿禾的画册\n离线合成试用。回复来自本地情境脚本。输入按键再回车，退出后清理临时库。')
  start('直率')
  menu()
  for await (const input of rl) {
    const k = input.trim().toLowerCase()
    if (k === '0') break
    await select(k)
    menu()
  }
} finally {
  rl.close()
  world?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  console.log('已清理本次试用库。')
}
