import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, copyFileSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { execFile, spawnSync } from 'node:child_process'
import { apply, openPhase2, offlineFixture, runtimes } from '../src/index.js'
import { ModelGateway } from '../src/model/gateway.js'

const base = fileURLToPath(new URL('../data/', import.meta.url))
const code = expected => error => error.code === expected
const entry = (key, text, patch = {}) => ({
  key, turn: key, speaker: 'OWNER', type: 'CHAT', text, noCloud: false, ...patch,
})

function lab(t, answer = () => '我们下次再去公园散步。') {
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'synthetic-'))
  const directory = join(root, 'one')
  const sends = []
  const llm = {
    listProviders: () => [{ id: 'demo' }],
    async *stream(options) {
      sends.push(options)
      yield { type: 'text-delta', text: await answer(options) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const cognition = []
  const adapter = offlineFixture(llm, () => cognition.shift())
  const config = { directory, synthetic: true, connection: { provider: 'demo', model: 'fixture', approved: true, llm: adapter } }
  const handles = []
  const open = (create = false, overrides = {}) => {
    const world = openPhase2({ ...config, create, ...overrides })
    handles.push(world)
    return world
  }
  t.after(() => {
    for (const h of handles) h.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const world = open(true)
  const persona = world.createPersona('合成角色：小舟，爱看云。')
  return { root, directory, config, world, open, sends, persona, llm, cognition }
}

function dbEdit(directory, file, fn) {
  const db = new DatabaseSync(join(directory, file))
  try { return fn(db) } finally { db.close() }
}

test('explicit opt-in, no silent adoption, no implicit connection', async t => {
  assert.throws(() => openPhase2({}), code('SYNTHETIC_ONLY'))
  const { config, world, open } = lab(t)
  assert.throws(() => openPhase2({ ...config, create: true }))
  assert.throws(() => world.createPersona('第二个'), code('ALREADY_INITIALIZED'))
  assert.equal(world.review({ notice: true, expand: true, choices: [], c05: false }).code, 'HOLD')
  assert.equal(world.review({ notice: false, expand: false, choices: ['UC-19'], c05: false }).decisionEligible, false)
  assert.throws(() => openPhase2({ ...config, profile: { notice: false, expand: true, choices: [], c05: false } }), code('HOLD'))
  const isolated = open(false, { connection: null })
  assert.equal(isolated.status().gateway, 'NOT_READY')
  await assert.rejects(isolated.respond(1), code('NOT_READY'))
})

test('plugin activation uses only explicit synthetic database and no host model', async t => {
  const { config, world, sends, cognition } = lab(t)
  world.close()
  let dispose
  const ctx = { effect(fn) { dispose = fn() }, get llm() { throw Error('ambient provider') } }
  apply(ctx, { phase2: config })
  const api = runtimes.get(ctx).phase2
  try {
    assert.equal(api.status().gateway, 'READY')
    const p = api.previewHistory([entry(1, '兰花在周四开了。'), entry(2, '任务已登记。', { speaker: 'SERVICE', turn: 2 }),
      entry(3, '整轮排除', { turn: 2 }), entry(4, '旧材料', { type: 'LEGACY' })])
    assert.deepEqual([p.publishable, p.rejected, p.pending], [1, 2, 1])
    assert.throws(() => api.publishHistory('foreign'), code('NO_PREVIEW'))
    assert.equal(api.recall('兰花').length, 0)
    const [one] = api.publishHistory(p.ticket)
    assert.throws(() => api.publishHistory(p.ticket), code('NO_PREVIEW'))
    assert.throws(() => api.previewHistory([entry(1, '替代')]), code('REPLAY'))
    cognition.push('喜欢兰花','更偏爱白兰花')
    const first = api.remember({ kind: 'view', inputs: [one] })
    const latest = api.revise(first)
    assert.equal(api.recall('兰花', { history: true }).find(r => r.kind === 'view').id, first)
    assert.throws(() => api.get(first), code('DENIED'))
    const r = await api.respond(api.say('周四的安排呢？'), { context: [latest] })
    assert.equal(api.get(r.id).text, r.text)
    assert.equal(sends.length, 1)
    assert.match(JSON.stringify(sends), /白兰花/)
    assert.doesNotMatch(JSON.stringify(sends), /整轮排除|任务已登记|旧材料/)
  } finally { dispose() }
  assert.equal(api.status().state, 'CLOSED')
  assert.equal(runtimes.has(ctx), false)
})

test('MEM-024 persists across restart and includes derived and control influences', async t => {
  const { world, open, sends, cognition } = lab(t)
  cognition.push('重新组织的文字','控制依赖')
  const a = world.say('蓝色')
  const b = world.say('球赛', { noCloud: true })
  const c = world.remember({ inputs: [a,b], kind: 'summary' })
  const d = world.remember({ inputs: [a], controls: [b] })
  world.close()
  const reader = open()
  for (const id of [b,c,d]) {
    assert.equal(reader.get(id).noCloud, true)
    await assert.rejects(reader.respond(reader.say('今天呢？'), { context: [id] }), code('CLOUD_DENIED'))
  }
  await assert.rejects(reader.respond(b), code('CLOUD_DENIED'))
  assert.equal(sends.length, 0)
  await reader.respond(a)
  assert.equal(sends.length, 1)
  assert.doesNotMatch(JSON.stringify(sends), /球赛|控制依赖/)
})

test('changing a source after a reply fences every dependent sink', async t => {
  const { world, sends } = lab(t)
  const n = world.say('七点')
  const user = world.say('晚餐')
  const r = await world.respond(user, { context: [n] })
  world.forbidCloud(n)
  assert.equal(world.get(r.id).noCloud, true)
  await assert.rejects(world.respond(world.say('稍后'), { context: [r.id] }), code('CLOUD_DENIED'))
  world.forget(n)
  assert.throws(() => world.get(r.id), code('DENIED'))
  assert.equal(world.get(user).text, '晚餐')
  assert.equal(sends.length, 1)
})

test('fade, exact lift, version history and permanent delete remain distinct', t => {
  const { world, open, cognition } = lab(t)
  cognition.push('兰花','梅花')
  const user = world.say('种花')
  const a = world.remember({ inputs: [user], kind: 'view' })
  const b = world.revise(a)
  const receipt = world.fade(user)
  assert.equal(world.recall('花').length, 0)
  assert.throws(() => world.unfade(user, receipt + 1), code('DENIED'))
  world.unfade(user, receipt)
  assert.equal(world.get(b).text, '梅花')
  world.forget(user)
  world.close()
  const other = open()
  assert.equal(other.recall('花').length, 0)
  assert.equal(other.recall('花', { history: true }).length, 0)
  assert.throws(() => other.unfade(user, receipt), code('DENIED'))
  for (const id of [user,a,b]) assert.throws(() => other.get(id), code('DENIED'))
})

test('competing publication invalidates preview, deletion bars reimport', t => {
  const { world, open } = lab(t)
  const other = open()
  const entries = [entry(8, '船票')]
  const preview = world.previewHistory(entries)
  other.say('插入新一轮')
  assert.throws(() => world.publishHistory(preview.ticket), code('STALE'))
  assert.equal(world.recall('船票').length, 0)
  const [id] = world.publishHistory(world.previewHistory(entries).ticket)
  other.forget(id)
  assert.throws(() => world.previewHistory(entries), code('REPLAY'))
})

test('one message cannot be dispatched twice, even after a restart', async t => {
  const { world, open, sends } = lab(t)
  const input = world.say('在吗')
  await world.respond(input)
  world.close()
  await assert.rejects(open().respond(input), code('DISPATCH_REFUSED'))
  assert.equal(sends.length, 1)
})

test('publication after ownership change is denied even with a normal model finish', async t => {
  let finish, signal
  const ready = new Promise(resolve => { signal = resolve })
  const answer = new Promise(resolve => { finish = resolve })
  const { world, open } = lab(t, () => { signal(); return answer })
  const other = open()
  const input = world.say('现在几点？')
  const p = world.respond(input)
  await ready
  other.revokeVendor()
  finish('秘密响应不发布')
  await assert.rejects(p, code('STALE'))
  assert.deepEqual(world.recall('秘密'), [])
  assert.equal(world.status().gateway, 'NOT_READY')
})

test('revocation while waiting for readiness prevents the first byte', async t => {
  const { world, open, llm, sends } = lab(t)
  const other = open()
  llm.listProviders = () => { other.revokeVendor(); return [{ id: 'demo' }] }
  await assert.rejects(world.respond(world.say('现在几点？')), code('DISPATCH_REFUSED'))
  assert.equal(sends.length, 0)
})

test('identity rejection never returns or publishes the provider text', async t => {
  const { world, sends } = lab(t, () => '确实如此。')
  await assert.rejects(world.respond(world.say('你是人工智能吗？')), code('IDENTITY_BLOCKED'))
  assert.deepEqual(world.recall('确实如此'), [])
  assert.equal(sends.length, 1)
})

test('strict gateway requires a dispatch check before provider use', async t => {
  const { llm, sends, directory, world } = lab(t)
  world.close()
  const db = new DatabaseSync(join(directory, 'main.sqlite'))
  try {
    const gateway = new ModelGateway({ llm, provider: 'demo', db, requireDispatch: true })
    await assert.rejects(gateway.complete({ purpose: 'chat_reply', personalData: false, messages: [] }), code('DISPATCH_REFUSED'))
    assert.equal(sends.length, 0)
  } finally { db.close() }
})

for (const phase of ['f', 'main', 'w', 's']) {
  for (const action of ['DELETE','NO_CLOUD','VENDOR','TURN']) {
    test('Option A / ' + phase + ' / ' + action + ' survives abrupt exit and two restarts', async t => {
      const { world, directory, open, sends, cognition } = lab(t)
      cognition.push('在广场')
      const source = world.say('气球')
      const child = world.remember({ inputs: [source] })
      const peer = world.say('保留项')
      world.close()
      const cut = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/p2-cut.mjs', import.meta.url)),
        directory, phase, action], { encoding: 'utf8', timeout: 10000, windowsHide: true })
      assert.equal(cut.status, 73, cut.stderr)
      for (let i = 0; i < 2; i++) {
        const fresh = open()
        assert.equal(fresh.get(peer).text, '保留项')
        if (action === 'DELETE') {
          assert.deepEqual(fresh.recall('广场'), [])
          assert.throws(() => fresh.get(source), code('DENIED'))
        } else if (action === 'TURN') {
          assert.equal(fresh.recall('事务中断').length, phase === 'f' ? 0 : 1)
        } else {
          await assert.rejects(fresh.respond(peer, { context: [child] }), code(action === 'VENDOR' ? 'REVOKED' : 'CLOUD_DENIED'))
          assert.equal(sends.length, 0)
        }
        fresh.close()
      }
      if (action === 'DELETE') {
        const text = dbEdit(directory, 'main.sqlite', db => db.prepare('SELECT body FROM p2_items WHERE id IN (2,3)').all())
        assert.deepEqual(text.map(x => x.body), [null, null])
      }
    })
  }
}

for (const file of ['f.sqlite','main.sqlite','w.sqlite','s.sqlite']) {
  test('missing ledger site refuses open: ' + file, t => {
    const { directory, world, open } = lab(t)
    world.revokeVendor()
    world.close()
    renameSync(join(directory,file),join(directory,'moved'))
    assert.throws(() => open(), code('ISOLATE'))
  })
}

test('old primary cannot restore a deleted source or an earlier vendor permission', t => {
  const { root, directory, world, open } = lab(t)
  const before = join(root, 'before.sqlite')
  const file = join(directory, 'main.sqlite')
  const id = world.say('已删除')
  world.close()
  copyFileSync(file, before)
  const changed = open()
  changed.forget(id)
  changed.revokeVendor()
  changed.close()
  copyFileSync(before, file)
  assert.throws(() => open(), code('ISOLATE'))
})

test('valid SQLite with a changed row fails the independent projection digest', t => {
  const { directory, world, open } = lab(t)
  world.say('保持原文', { noCloud: true })
  world.close()
  dbEdit(directory, 'main.sqlite', db => db.exec('UPDATE p2_items SET no_cloud=0 WHERE id=2'))
  assert.throws(() => open(), code('ISOLATE'))
})

test('regeneration only after rejection, same immutable user task, no rejected text stored', async t => {
  let call = 0
  const { config, open, world, sends } = lab(t, () => ++call === 1 ? '我的本体由神经网络组成。' : '一起画画吧。')
  const id = world.say('来做什么呢？')
  const api = open(false, { connection: { ...config.connection, attempts: 2 } })
  const answer = await api.respond(id)
  assert.equal(answer.text, '一起画画吧。')
  assert.deepEqual(sends[0].messages, sends[1].messages)
  assert.equal(sends[0].system, sends[1].system)
  assert.deepEqual(world.recall('神经网络'), [])
  assert.deepEqual(world.dispatchStatus(id), { status: 'COMPLETED', attempts: 2 })
  await assert.rejects(world.respond(id), code('DISPATCH_REFUSED'))
})

test('unresolved transport cannot spend a second dispatch after restart', async t => {
  const { world, open, config, sends } = lab(t, () => { throw new Error('provider transport unavailable') })
  const api = open(false, { connection: { ...config.connection, attempts: 3 } })
  const id = world.say('合成输入')
  await assert.rejects(api.respond(id), code('MODEL_FAILED'))
  world.close()
  api.close()
  const reader = open()
  assert.deepEqual(reader.dispatchStatus(id), { status: 'UNKNOWN', attempts: 1 })
  await assert.rejects(reader.respond(id), code('DISPATCH_REFUSED'))
  assert.equal(sends.length, 1)
})

test('late reply after explicit abort has no output and cannot be retried', async t => {
  const cancel = new AbortController()
  const { world, sends } = lab(t, async () => {
    cancel.abort()
    return '不应可见'
  })
  const id = world.say('测试中止')
  await assert.rejects(world.respond(id, { signal: cancel.signal }), code('ABORTED'))
  assert.deepEqual(world.recall('不应可见'), [])
  assert.equal(world.dispatchStatus(id).status, 'UNKNOWN')
  assert.equal(sends.length, 1)
})

test('stream without a finish is not success or retry authority', async t => {
  const { world, llm } = lab(t)
  llm.stream = async function* () { yield { type: 'text-delta', text: '不完整回复' } }
  const id = world.say('演示')
  await assert.rejects(world.respond(id), code('MODEL_FAILED'))
  assert.deepEqual(world.recall('不完整回复'), [])
  assert.equal(world.dispatchStatus(id).status, 'UNKNOWN')
})

test('no-cloud synthetic profile prevents even the readiness handoff', async t => {
  const { world, sends, llm } = lab(t)
  let probes = 0
  llm.listProviders = () => { probes++; return [] }
  world.forbidCloud(1)
  await assert.rejects(world.respond(world.say('请求')), code('CLOUD_DENIED'))
  assert.equal(sends.length + probes, 0)
})

test('mixed history excludes whole service turns, holds prior and untrusted rows', async t => {
  const { world, open, sends } = lab(t)
  const entries = [
    entry(1, '山下有一家书店。', { noCloud: true }),
    entry(2, '山脚的书店。', { speaker: 'ROLE', turn: 1 }),
    entry(3, '这是一条需要复核的先验', { type: 'PREEXISTING_PROFILE' }),
    entry(4, '已排除的轮次'),
    entry(5, '系统通知', { turn: 4, speaker: 'SERVICE', type: 'SERVICE' }),
  ]
  const preview = world.previewHistory(entries)
  entries[0].text = '篡改'
  assert.deepEqual([preview.publishable, preview.reviewOnly, preview.rejected], [2,1,2])
  const ids = world.publishHistory(preview.ticket)
  const reader = open()
  assert.equal(reader.get(ids[0]).text, '山下有一家书店。')
  assert.equal(reader.get(ids[1]).noCloud, true)
  assert.deepEqual(reader.recall('排除'), [])
  assert.throws(() => reader.previewHistory([entry(4, '再次提交')]), code('REPLAY'))
  assert.throws(() => reader.previewHistory([entry(6, '拆分回放', { turn: 4 })]), code('REPLAY'))
  await assert.rejects(reader.respond(reader.say('明天'), { context: [ids[1]] }), code('CLOUD_DENIED'))
  assert.equal(sends.length, 0)
})

test('B1 independently gates persona, notes and their revisions', t => {
  const { world, cognition } = lab(t)
  const source = world.say('合成')
  const bad = '我的本体由神经网络组成。'
  cognition.push('看星图',bad,bad)
  const first = world.remember({ inputs: [source], kind: 'view' })
  assert.throws(() => world.remember({ inputs: [source] }), code('IDENTITY_BLOCKED'))
  assert.throws(() => world.revise(first), code('IDENTITY_BLOCKED'))
  assert.equal(world.get(first).current, true)
  assert.throws(() => world.say('Bearer abcdefghij-01234'), code('RESTRICTED_INPUT'))
})

test('a foreign witness with a valid SQLite schema cannot authorize this world', t => {
  const { root, directory, world, open } = lab(t)
  const second = join(root, 'second')
  const another = openPhase2({ directory: second, synthetic: true, create: true })
  another.createPersona('山谷')
  another.close()
  world.close()
  copyFileSync(join(second, 'w.sqlite'), join(directory, 'w.sqlite'))
  assert.throws(() => open(), code('ISOLATE'))
})

test('failed import is never partially visible, no preview survives a restart', t => {
  const { world, directory, open } = lab(t)
  const batch = [entry(21,'甲记录'), entry(22,'乙记录')]
  const ticket = world.previewHistory(batch).ticket
  world.close()
  const again = open()
  assert.throws(() => again.publishHistory(ticket), code('NO_PREVIEW'))
  const second = again.previewHistory(batch)
  dbEdit(directory, 'main.sqlite', db => db.exec(`CREATE TRIGGER stop_import BEFORE INSERT ON p2_items
    WHEN NEW.origin='22:22' BEGIN SELECT RAISE(ABORT, 'interrupt'); END`))
  assert.throws(() => again.publishHistory(second.ticket))
  assert.deepEqual(again.recall('记录'), [])
  again.close()
  const fresh = open()
  assert.deepEqual(fresh.recall('记录'), [])
  dbEdit(directory, 'main.sqlite', db => db.exec('DROP TRIGGER stop_import'))
  const ids = fresh.publishHistory(fresh.previewHistory(batch).ticket)
  assert.equal(ids.length, 2)
  assert.equal(fresh.get(ids[0]).version, fresh.get(ids[1]).version)
})

test('automatic cloud recall excludes ineligible hits before ranking and keeps local recall', async t => {
  const { world, sends, cognition } = lab(t)
  cognition.push(...Array(9).fill('天气'), '天气晴朗')
  const source = world.say('原始天气记录')
  const privateId = world.say('私人活动', { noCloud: true })
  for (let i = 0; i < 9; i++) {
    world.remember({ inputs: [privateId] })
  }
  const permitted = world.remember({ inputs: [source] })
  assert.equal(world.recall('天气').some(r => r.noCloud), true)
  const input = world.say('天气怎么样？')
  const reply = await world.respond(input, { recall: '天气' })
  const packet = JSON.parse(sends[0].messages[0].content[0].text)
  assert.deepEqual(packet.memories, [{ source: 'memory', text: '天气晴朗' }])
  world.forbidCloud(permitted)
  assert.equal(world.get(reply.id).noCloud, true)
  await assert.rejects(world.respond(world.say('天气呢？'), { recall: '天气' }), code('CONTEXT_UNAVAILABLE'))
  assert.equal(sends.length, 1)
})

test('unknown permissions, substituted scope and missing dependencies are not defaults', async t => {
  const { world, sends } = lab(t)
  assert.throws(() => world.say('不能错用', { no_cloud: true }), code('OPTIONS'))
  assert.throws(() => world.say('不能错用', { noCloud: 'true' }), code('INVALID_FLAG'))
  const user = world.say('样本')
  assert.throws(() => world.remember({ inputs: [871] }), code('DENIED'))
  await assert.rejects(world.respond(user, { audience: 'other' }), code('OPTIONS'))
  await assert.rejects(world.respond(user, { recall: '另一项' }), code('CONTEXT_UNAVAILABLE'))
  assert.equal(sends.length, 0)
})

test('profile prior remains a control finding with no auto-fill', t => {
  const { world } = lab(t)
  const original = world.get(1)
  const p = world.previewHistory([entry(12, '没有确证的先验', { type: 'PREEXISTING_PROFILE' })])
  assert.equal(p.publishable, 0)
  assert.equal(p.prior[0].status, 'AMBIGUOUS')
  assert.throws(() => world.publishHistory(p.ticket), code('NO_PREVIEW'))
  assert.deepEqual(world.get(1), original)
})

test('same-turn control-only influence cannot lose its noCloud bar across import', t => {
  const { world } = lab(t)
  const preview = world.previewHistory([entry(21, '可见'), entry(22, '不确定的来源',
    { type: 'LEGACY', noCloud: true, turn: 21 })])
  const [id] = world.publishHistory(preview.ticket)
  assert.equal(world.get(id).noCloud, true)
})

test('stale side ledger alone cannot clear a local cloud prohibition', t => {
  const { root, directory, world, open } = lab(t)
  const id = world.say('合成测试')
  world.close()
  const f = join(directory, 'f.sqlite')
  copyFileSync(f, join(root, 'old-f'))
  const newer = open()
  newer.forbidCloud(id)
  newer.close()
  copyFileSync(join(root, 'old-f'), f)
  assert.throws(() => open(), code('ISOLATE'))
})

test('the first complete provider candidate is assembled before identity review', async t => {
  const { world, llm } = lab(t)
  llm.stream = async function* () {
    yield { type: 'text-delta', text: '我的本体由' }
    yield { type: 'text-delta', text: '神经网络组成。' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  await assert.rejects(world.respond(world.say('来聊天')), code('IDENTITY_BLOCKED'))
  assert.deepEqual(world.recall('本体'), [])
})

test('two OS processes serialize publication and keep distinct item identifiers', async t => {
  const { world, directory } = lab(t)
  const worker = fileURLToPath(new URL('./fixtures/p2-writer.mjs', import.meta.url))
  const write = prefix => new Promise((resolve, reject) => {
    execFile(process.execPath, [worker, directory, prefix], { windowsHide: true, timeout: 20000 },
      error => error ? reject(error) : resolve())
  })
  const results = await Promise.allSettled([write('并发甲'), write('并发乙')])
  for (const r of results) if (r.status === 'rejected') throw r.reason
  const records = world.recall('并发')
  assert.equal(records.length, 12)
  assert.equal(new Set(records.map(r => r.text)).size, 12)
  assert.equal(new Set(records.map(r => r.version)).size, 12)
  assert.equal(new Set(records.map(r => r.id)).size, 12)
})

test('interrupted stream after a deadline stays unresolved and cannot write', async t => {
  const { open, config, sends } = lab(t, () => new Promise(() => {}))
  const api = open(false, { connection: { ...config.connection, timeout: 350 } })
  const input = api.say('不会再发')
  const timer = setTimeout(() => {}, 5000)
  try {
    await assert.rejects(api.respond(input), code('ABORTED'))
    assert.equal(api.dispatchStatus(input).status, 'UNKNOWN')
    assert.equal(sends.length, 1)
  } finally { clearTimeout(timer) }
})

test('rewinding S alone cannot authorize a second release for an input already sent', async t => {
  const { directory, root, world, open, sends } = lab(t)
  const id = world.say('一份回复')
  world.close()
  const file = join(directory, 's.sqlite')
  const old = join(root, 'before-s.sqlite')
  copyFileSync(file, old)
  const writer = open()
  await writer.respond(id)
  writer.close()
  copyFileSync(old, file)
  const restored = open()
  await assert.rejects(restored.respond(id), code('DISPATCH_REFUSED'))
  assert.equal(sends.length, 1)
})

test('a lost dispatch record never clears uncertainty by itself', async t => {
  const { directory, root, world, open, sends } = lab(t, () => { throw Error('transport stopped') })
  const id = world.say('未知返回')
  world.close()
  const file = join(directory, 's.sqlite')
  const old = join(root, 'pending-s.sqlite')
  copyFileSync(file, old)
  const writer = open()
  await assert.rejects(writer.respond(id), code('MODEL_FAILED'))
  writer.close()
  copyFileSync(old, file)
  const restored = open()
  assert.equal(restored.dispatchStatus(id).status, 'UNRESOLVED')
  await assert.rejects(restored.respond(id), code('DISPATCH_REFUSED'))
  assert.equal(sends.length, 1)
})

test('a live handle rechecks external SQLite changes before dispatch', async t => {
  const { world, directory, sends } = lab(t)
  const input = world.say('合成受限请求', { noCloud: true })
  assert.equal(world.get(input).noCloud, true)
  dbEdit(directory, 'main.sqlite', db => db.exec('UPDATE p2_items SET no_cloud=0 WHERE id=2'))
  assert.equal(world.status().state, 'ISOLATE')
  await assert.rejects(world.respond(input), code('ISOLATE'))
  assert.equal(sends.length, 0)
})
