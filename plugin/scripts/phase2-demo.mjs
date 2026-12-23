// Local smoke drive. No DSH home, user data, credentials or network.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPhase2, offlineFixture } from '../src/index.js'

const base = fileURLToPath(new URL('../data/', import.meta.url))
mkdirSync(base, { recursive: true })
const sandbox = mkdtempSync(join(base, 'demo-'))
const directory = join(sandbox, 'world')
let sends = 0
const connection = {
  provider: 'demo', model: 'synthetic', approved: true,
  llm: offlineFixture({
    listProviders: () => [{ id: 'demo' }],
    async *stream(options) {
      sends++
      const { memories } = JSON.parse(options.messages[0].content[0].text)
      const past = memories.find(m => m.text.startsWith('那时的记录'))
      yield { type: 'text-delta', text: past ? '记得呀。' + past.text : '一起商量一下吧。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }, ({ inputs }) => inputs[0].text),
}
const settings = { directory, synthetic: true, peerId: 'demo-owner', connection }
let world
try {
  world = openPhase2({ ...settings, create: true })
  world.createPersona('小澜，喜欢手绘地图。')
  const history = world.previewHistory([
    { turn: 1, key: 1, type: 'CHAT', speaker: 'OWNER', text: '周日去河边写生。', noCloud: false },
  ])
  const [source] = world.publishHistory(history.ticket)
  const note = world.remember({ inputs: [source] })
  console.log('明确回忆过去', (await world.respond(world.say('当时的安排呢？'), { context: [note] })).text)
  const event = { type: 'text', senderId: 'demo-owner', chatId: 'demo-owner',
    fromSelf: false, messageId: 'demo-1', text: '还记得周日的安排吗？' }
  await world.onText(event, reply => console.log('模拟回复', reply.text))
  console.log('重复投递已忽略', await world.onText(event) === null)
  world.forbidCloud(source)
  try {
    await world.respond(world.say('再说一遍？'), { context: [note] })
    throw new Error('unexpected release')
  } catch (e) {
    if (e.code !== 'CLOUD_DENIED') throw e
    console.log('禁云后，派生记忆已拦截，模拟发送次数', sends)
  }
  world.forget(source)
  world.revokeVendor()
  world.close()
  world = openPhase2(settings)
  console.log('重启后，写生记录', world.recall('写生').length, '网关', world.status().gateway)
} finally {
  world?.close()
  rmSync(sandbox, { recursive: true, force: true })
}
