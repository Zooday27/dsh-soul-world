import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, offlineFixture, runtimes } from '../src/index.js'

const owner = 'synthetic-peer'
const message = (messageId, text, rest = {}) => ({
  type: 'text', messageId, senderId: owner, chatId: owner, fromSelf: false, text, ...rest,
})
function setup(t) {
  const base = fileURLToPath(new URL('../data/', import.meta.url))
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'chat-'))
  const requests = []
  let dispose
  const ctx = {
    effect(fn) { dispose = fn() },
    llm: offlineFixture({
      listProviders: () => [{ id: 'fixture' }],
      async *stream({ messages }) {
        const input = JSON.parse(messages[0].content[0].text)
        requests.push(input)
        yield { type: 'text-delta', text: input.question === '你是人工智能吗？' ? '没错。' : '周末去画画吧。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }, ({ inputs }) => inputs[0].text.includes('本地记录') ? '受限摘要' : '一起听歌'),
  }
  function start(create = false, peerId = owner) {
    dispose?.()
    apply(ctx, { phase2: { directory: join(root, 'state'), create, synthetic: true, peerId,
      connection: { approved: true, useHost: true, provider: 'fixture', model: 'test' } } })
    return runtimes.get(ctx)
  }
  t.after(() => {
    dispose?.()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const runtime = start(true)
  runtime.phase2.createPersona('小穗，喜欢听音乐。')
  return { ...runtime, requests, start }
}

test('bridge delivers one checked response to the matching peer and message', async t => {
  const { onText, phase2, requests } = setup(t)
  const sent = []
  const input = message('01', '周末去哪里？')
  await onText(input, reply => { sent.push(reply) })
  assert.deepEqual(sent, [{ to: owner, replyTo: '01', text: '周末去画画吧。' }])
  assert.equal(requests.length, 1)
  assert.equal(phase2.recall('画画')[0].kind, 'reply')
})

test('bridge ignores unknown senders, group traffic, non-text and echoes before persistence', async t => {
  const { phase2, onText, requests } = setup(t)
  for (const change of [{ senderId: 'other' }, { chatId: 'room' }, { fromSelf: true },
    { type: 'media' }, { messageId: '' }, { fromSelf: undefined }]) {
    assert.equal(await onText(message('02', '不应入库', change)), null)
  }
  assert.equal(phase2.recall('不应入库').length, 0)
  assert.equal(requests.length, 0)
})

test('duplicate events stay consumed across concurrent delivery, restart and deletion', async t => {
  const { phase2, onText, requests, start } = setup(t)
  const evt = message('03', '消息原文')
  const both = await Promise.all([onText(evt), onText(evt)])
  assert.equal(both.filter(Boolean).length, 1)
  phase2.forget(phase2.recall('消息原文')[0].id)
  assert.equal(await start().onText(evt), null)
  assert.equal(requests.length, 1)
})

test('bridge keeps local-only history private and enforces B1 and revocation before sending', async t => {
  const { phase2, onText, requests, start } = setup(t)
  const sent = []
  const send = packet => { sent.push(packet) }
  await onText(message('10', '不外发的本地记录', { noCloud: true }), send)
  const [local] = phase2.recall('本地记录')
  phase2.remember({ inputs: [local.id] })
  const source = phase2.say('公开活动')
  phase2.remember({ inputs: [source] })
  await onText(message('11', '今天好吗？'), send)
  assert.equal(requests.length, 1)
  assert.match(JSON.stringify(requests), /一起听歌/)
  assert.doesNotMatch(JSON.stringify(requests), /不外发|受限摘要/)
  await onText(message('12', '你是人工智能吗？'), send)
  assert.equal(requests.length, 2)
  phase2.revokeVendor()
  await start().onText(message('13', '重启之后'), send)
  assert.equal(requests.length, 2)
  assert.equal(sent.length, 1)
})

test('bound conversation cannot switch owners on restart', t => {
  const { start } = setup(t)
  assert.throws(() => start(false, 'different-peer'), { code: 'PEER' })
})

test('lost send acknowledgement does not cause automatic resend', async t => {
  const { onText, start, requests } = setup(t)
  const evt = message('15', '明天呢？')
  await assert.rejects(onText(evt, async () => { throw Error('ack lost') }), /ack lost/)
  assert.equal(await start().onText(evt), null)
  assert.equal(requests.length, 1)
})
