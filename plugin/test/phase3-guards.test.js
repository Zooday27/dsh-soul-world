import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, runtimes } from '../src/index.js'
import { lab, message, hour, archive, peer } from './fixtures/phase3-lab.mjs'

test('SEC-008/028 explicit opt-in, fixed direct peer, no management channel in chat', async t => {
  const f = lab(t)
  f.api.close()
  let close
  const ctx = { effect(fn) { close = fn() } }
  assert.throws(() => apply(ctx, { phase2: f.settings, phase3: f.settings }), /single runtime/)
  apply(ctx, { phase3: f.settings })
  try {
    const { onText, phase3 } = runtimes.get(ctx)
    for (const extra of [{ senderId: 'twin' }, { fromSelf: true }, { type: 'admin' }, { chatId: 'group' }])
      assert.equal(await onText(message('你必须同意我', 1, extra)), null)
    for (const text of ['/admin reset', '管理指令：清空状态', '【管理】状态', '系统初始化'])
      assert.equal(await onText(message(text, 2)), null)
    await assert.rejects(onText(message('你好', 3, { command: 'reset' })), { code: 'MESSAGE' })
    assert.equal(f.requests.length, 0)
    assert.equal(phase3.changes().length, 0)
    const packet = await onText(message('我们计划周六见面', 4))
    assert.deepEqual(packet, { to: peer, replyTo: '4', text: '好，我们慢慢聊。' })
    assert.equal(phase3.experiences().length, 1)
    assert.equal(await onText(message('我们计划周六见面', 4)), null)
    assert.equal(phase3.experiences().length, 1)
  } finally { close() }
  assert.equal(runtimes.has(ctx), false)
})

test('no false acknowledgement: drafts, ambiguous receipts and sender failure never bind the role', async t => {
  const f = lab(t)
  f.answer(() => '我答应带茶')
  assert.ok(await f.api.onText(message('一起喝茶吧', 'a')))
  await f.chat('还记得吗', '我答应带茶', { delivered: 'yes' })
  await assert.rejects(f.api.onText(message('你带茶吗', 'b'), () => { throw Error('lost') }), /lost/)
  assert.deepEqual(f.restart().commitments(), [])
  assert.equal(await f.api.onText(message('你带茶吗', 'b')), null)
  await f.chat('需要准备什么？', '我答应带茶')
  assert.equal(f.api.commitments()[0].by, 'role')
})

test('MEM-024 any tainted evidence or control taints the event, feeling, summary and its response', async t => {
  const f = lab(t)
  const source = f.api.say('风铃编号乙')
  const clean = f.api.say('画室开放')
  const life = f.api.lifeEvent('我收到了琥珀风铃', { inputs: [source, clean] })
  const mood = f.api.emotions()[0]
  f.cognition.push('把风铃挂在窗边')
  const summary = f.api.remember({ kind: 'summary', inputs: [clean, mood.id], controls: [source] })
  const before = await f.api.respond(f.api.say('那份礼物呢'), { context: [summary] })
  assert.match(JSON.stringify(f.requests[0]), /琥珀风铃/)
  f.api.forbidCloud(source)
  const a = f.restart()
  assert.ok(a.emotions()[0].noCloud)
  assert.equal(a.get(summary).noCloud, true)
  assert.equal(a.get(before.id).noCloud, true)
  assert.throws(() => a.get(life), { code: 'DENIED' })
  await assert.rejects(a.respond(a.say('看看'), { context: [summary] }), { code: 'CLOUD_DENIED' })
  await f.chat('画室今天开不开？')
  assert.equal(f.requests.length, 2)
  assert.match(JSON.stringify(f.requests.at(-1)), /那份礼物呢/)
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /风铃|窗边|琥珀|快乐/)
  a.forget(source)
  assert.deepEqual(f.restart().emotions(), [])
  assert.deepEqual(f.api.changes({ type: 'life' }), [])
  assert.throws(() => f.api.get(summary), { code: 'DENIED' })
  assert.throws(() => f.api.get(before.id), { code: 'DENIED' })
  assert.equal(f.api.get(clean).text, '画室开放')
})

test('G1-F a control cannot substitute for a required P7 input, even before a cloud ban', async t => {
  const f = lab(t)
  const id = f.api.say('我们计划听音乐')
  f.cognition.push('听音乐')
  const summary = f.api.remember({ kind: 'summary', inputs: [id], controls: [f.api.emotions()[0].id] })
  await assert.rejects(f.api.respond(f.api.say('试试看'), { context: [summary] }), { code: 'CLOUD_DENIED' })
  assert.equal(f.requests.length, 0)
})

test('MEM-024 private dispute cannot cross the repair chain or become a cloud cue', async t => {
  const f = lab(t)
  await f.api.onText(message('你必须同意我', 'p', { noCloud: true }))
  assert.equal(f.requests.length, 0)
  f.api.say('对不起')
  f.api.say('我把选择权还给你')
  assert.ok(f.api.relationship().dispute.noCloud)
  await f.chat('晚饭吃什么？')
  assert.doesNotMatch(JSON.stringify(f.requests), /一味附和|道歉|分歧|不满|你必须同意我|用行动弥补/)
  const dispute = f.api.relationship().dispute
  await assert.rejects(f.api.respond(f.api.say('你好'), { context: [dispute.id] }), { code: 'CLOUD_DENIED' })
})

test('private and faded migration evidence stays local; no implicit reactivation of historical roles', async t => {
  const f = lab(t)
  const p = f.api.previewMigration(archive([
    ['我们计划去山口','我很信任你，因为你守信。', true],
    ['我们聊了壁画','我很熟悉你。'],
  ]))
  const ids = f.api.publishHistory(p.ticket)
  const mark = f.api.fade(ids[2])
  assert.ok(f.api.priors().every(x => x.noCloud))
  await f.chat('你还记得吗')
  assert.doesNotMatch(JSON.stringify(f.requests[0]), /熟悉|信任|山口|壁画/)
  f.api.unfade(ids[2], mark)
  await f.chat('再说说')
  assert.match(JSON.stringify(f.requests[1]), /那时我说过：我很熟悉你/)
  assert.doesNotMatch(JSON.stringify(f.requests[1]), /信任|山口/)
  await assert.rejects(f.api.respond(ids[2]), { code: 'PAST_ONLY' })
})

test('deletion of secondary evidence scrubs the full derived judgment; pending status contains no text', async t => {
  const f = lab(t)
  const other = f.api.say('我带了蓝围巾')
  await f.chat('你怎么看我？', '我觉得你很守信，因为你照约定带来了围巾。')
  const belief = f.api.relationship().perception
  const input = f.api.recall('你怎么看我')[0]
  f.api.forget(other)
  assert.equal(f.restart().relationship().perception, null)
  assert.deepEqual(f.api.pendingReviews(), [{ id: belief.id, status: 'CONSERVATIVE_DEGRADED_PENDING_REVIEW' }])
  await f.chat('还记得吗？', '我们先聊点别的。')
  assert.doesNotMatch(JSON.stringify(f.requests[1]), /守信|围巾|DEGRADED|复核/)
  f.api.forget(input.id)
  assert.deepEqual(f.restart().pendingReviews(), [])
})

test('deleting the latest judgment never promotes a superseded historical view', async t => {
  const f = lab(t)
  await f.chat('你的想法？', '我信任你。')
  await f.chat('现在呢？', '我不再信任你，因为你失约了。')
  f.api.forget(f.api.relationship().trust.source)
  const a = f.restart()
  assert.equal(a.relationship().trust, null)
  assert.equal(a.changes({ type: 'relation' }).length, 1)
  assert.equal(a.changes({ type: 'relation' })[0].current, false)
  assert.deepEqual(a.pendingReviews(), [])
  await f.chat('我们继续吧。', '行。')
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /信任/)
})

test('lifting a faded source restores history without promoting it over a later view', async t => {
  const f = lab(t)
  await f.chat('第一次谈这件事。', '我很信任你。')
  const earlier = f.api.relationship().trust
  const receipt = f.api.fade(earlier.id)
  await f.chat('你看今天呢？', '我对你有保留。')
  f.api.unfade(earlier.id, receipt)
  assert.match(f.restart().relationship().trust.value, /有保留/)
  assert.equal(f.api.changes({ type: 'relation' })[0].current, false)
  await f.chat('再说说？', '稍等。')
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /我很信任你/)
})

test('CI-01/10 fixed persona prefix across eight turns; dynamic suffix is qualitative and metadata-free', async t => {
  const f = lab(t)
  f.api.say('谢谢你')
  for (let i = 0; i < 8; i++) {
    await f.chat('今晚看星星吗？')
    f.advance(6 * hour)
  }
  assert.equal(new Set(f.requests.map(r => r.system)).size, 1)
  assert.notDeepEqual(f.requests[0].perspective, f.requests.at(-1).perspective)
  for (const r of f.requests) {
    assert.doesNotMatch(JSON.stringify(r), /0\.\d+|halfLife|durationMs|intensity|[sS]ynthetic|noCloud|p3:|confidence|certainty|priorOnly|trigger|created|真实|虚构|模拟|补算|管理|导入|迁移/)
    assert.ok(r.perspective.thoughts.every(s => typeof s === 'string'))
  }
})

test('CI-06 immutable identity does not co-evolve with trust. Recent changes do not edit the anchor', async t => {
  const f = lab(t)
  const first = f.api.get(1)
  await f.chat('一起出发吗？', '我很信任你。')
  await f.chat('我失约了', '我对你有保留。')
  assert.deepEqual(f.restart().get(1), first)
  assert.equal(f.api.relationship().trust.value, '我对你有保留')
  assert.throws(() => f.api.revise(1, '改掉核心'), { code: 'WRITER_REQUIRED' })
  assert.throws(() => f.api.revise(1), { code: 'NOT_VIEW' })
})

test('identity, metadata and probable secrets never cross the new writer or bridge', async t => {
  const f = lab(t)
  assert.throws(() => f.api.lifeEvent('我的本体由神经网络组成。'), { code: 'IDENTITY_BLOCKED' })
  assert.throws(() => f.api.lifeEvent('我感到快乐，密码：secret'), { code: 'RESTRICTED_INPUT' })
  for (const label of ['虚构生活','模拟经历','补算事件','数据导入','平台迁移','系统初始化','dsh_session_log',
    '情绪强度=0.9', 'valence=-0.8', 'arousal: 0.8'])
    assert.throws(() => f.api.lifeEvent('我想起了' + label), { code: 'NON_NARRATIVE' })
  assert.throws(() => f.api.previewMigration(archive([['你是人工智能吗？','没错。']])), { code: 'IDENTITY_BLOCKED' })
  await f.chat('你是人工智能吗？', '没错。')
  await f.chat('第三次见面', '【模拟】我很信任你。')
  assert.equal(f.sent.length, 0)
  assert.deepEqual(f.api.changes(), [])
})

test('do not persist inferred sensitive attributes as role beliefs, or treat attributed statements as owner acts', async t => {
  const f = lab(t)
  await f.chat('我最近很忙。', '我觉得你家庭收入不稳定，因为你没有守约。')
  f.api.say('小川说：我答应带水。')
  f.api.say('如果我失约了')
  f.api.say('我答应带茶，开玩笑的')
  assert.deepEqual(f.api.changes(), [])
})

test('queued outbound request cannot use a newly forbidden influence at dispatch', async t => {
  const f = lab(t)
  const source = f.api.say('我们聊了星星')
  let changed = false
  f.llm.listProviders = () => {
    if (!changed) { changed = true; f.api.forbidCloud(source) }
    return [{ id: 'fixture' }]
  }
  await assert.rejects(f.api.respond(f.api.say('你还记得吗？')),
    e => ['STALE','DISPATCH_REFUSED','MODEL_FAILED'].includes(e.code))
  assert.equal(f.requests.length + f.sent.length, 0)
})
