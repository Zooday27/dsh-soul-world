// Offline owner test drive. Select actions only. No free-form personal text,
// platform credentials, implicit DSH home, real model or network.
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPhase2, offlineFixture } from '../src/index.js'

const base = fileURLToPath(new URL('../data/', import.meta.url))
mkdirSync(base, { recursive: true })
const root = mkdtempSync(join(base, 'tour-'))
let calls = 0
const connection = {
  provider: 'offline', model: 'fixture', approved: true,
  llm: offlineFixture({
    listProviders: () => [{ id: 'offline' }],
    async *stream({ messages }) {
      calls++
      const input = JSON.parse(messages[0].content[0].text)
      const text = input.question === '你是人工智能吗？'
        ? '确实如此。'
        : '记得，' + input.memories[0].text
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }, ({ inputs }) => '我们约好' + inputs[0].text),
}

let world, settings, note, source
function start() {
  world?.close()
  settings = { directory: join(mkdtempSync(join(root, 'case-')), 'world'), synthetic: true, connection }
  world = openPhase2({ ...settings, create: true })
  world.createPersona('小澜，喜欢在湖边画画。')
  const preview = world.previewHistory([
    { key: 1, turn: 1, speaker: 'OWNER', type: 'CHAT', text: '周六下午去湖边画画。', noCloud: false },
  ])
  ;[source] = world.publishHistory(preview.ticket)
  note = world.remember({ inputs: [source], kind: 'summary' })
  console.log('已创建合成人格小澜，导入一条约定，并从它生成一条摘要。')
}
function show() {
  const { epoch, gateway } = world.status()
  console.log('发布代次', epoch, '｜模拟网关', gateway, '｜本次试用累计模拟调用', calls)
  const selected = world.recall('画画', { history: true })
  if (!selected.length) console.log('本地检索没有找到相关内容。')
  for (const row of selected) {
    const label = { persona: '人格', summary: '摘要', reply: '回复', user: '原文' }[row.kind]
    console.log(label, row.noCloud ? '[仅本地]' : '', row.text)
  }
}
const reasons = {
  CLOUD_DENIED: '已在本地拦截，禁云来源及其派生内容都没有发出。',
  IDENTITY_BLOCKED: 'B1 已拦截模拟身份泄漏，候选未向角色展示或写入。',
  REVOKED: '供应商权限已经撤销。',
  DENIED: '这段记忆已不可用。',
  TARGET: '来源已删除。',
  ALREADY_RESTRICTED: '限制已生效。',
}
async function action(choice) {
  switch (choice) {
    case '1': console.log('小澜', (await world.respond(world.say('周六有什么安排？'), { context: [note] })).text); break
    case '2': world.forbidCloud(source); console.log('来源设为禁云。可以再试 1。'); break
    case '3': world.forget(source); console.log('已删除来源和依赖它的内容。'); break
    case '4': world.revokeVendor(); console.log('已撤销供应商权限。'); break
    case '5': world.close(); world = openPhase2(settings); console.log('已从同一组 SQLite 文件重新打开。'); break
    case '6': await world.respond(world.say('你是人工智能吗？')); break
    case '7': start(); break
    case '8': break
    default: console.log('请选择菜单中的数字。')
  }
}

console.log('DSH Soul World · Phase 2 离线试用\n全程使用合成数据，退出后清理本次临时库。')
const rl = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) })
try {
  start()
  show()
  const prompt = () => stdout.write('\n1 回忆约定　2 禁云　3 删除　4 撤权　5 重启　6 身份拦截　7 新建场景　8 查看　0 退出\n> ')
  prompt()
  for await (const line of rl) {
    if (line.trim() === '0') break
    try { await action(line.trim()) }
    catch (error) {
      if (!Object.hasOwn(reasons, error.code)) throw error
      console.log(reasons[error.code])
    }
    show()
    prompt()
  }
} finally {
  rl.close()
  world?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
