import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, runtimes } from '../src/index.js'
import { studio, day, hour, message } from './fixtures/phase4-lab.mjs'

test('LIF-016/020, CTX-032: share from clean perspective only, host bridge compatible', async t => {
  const f = studio(t)
  f.offline(3 * day)
  f.api.close()
  const ctx = { effect(fn) { this.dispose = fn() } }
  assert.throws(() => apply(ctx, { phase2: {}, phase4: {} }), /single runtime/)
  apply(ctx, { phase4:f.settings })
  try {
    const { phase4, onText } = runtimes.get(ctx)
    const piece = phase4.life.works().at(-1).piece
    const before = phase4.life.state()
    let captured
    f.answer(({ perspective: p }) => p.thoughts.find(t => t.includes(piece)))
    const event = message('最近写了什么？', 1)
    const ack = await onText(event, p => { captured = p; return { delivered:true } })
    assert.ok(ack?.delivered && captured.text.includes(piece))
    assert.equal(await onText(event), null)
    assert.equal(await onText({ ...event, messageId:'2', text:'/admin pause' }), null)
    assert.deepEqual(phase4.life.state(), before)
    assert.equal(f.requests.length, 1)
    const request = f.requests[0]
    assert.match(request.perspective.thoughts.join(' '), /感想/)
    assert.match(request.perspective.thoughts.join(' '), /慢慢发现/)
    assert.doesNotMatch(JSON.stringify(request),
      /补算|模拟|虚构|迁移|p4-|p3:|noCloud|offline|provenance|intensity|halfLife|\d+\.\d+/)
    assert.ok(phase4.life.operations().some(r => r.result === 'ack'))
  } finally { ctx.dispose() }
  assert.equal(runtimes.has(ctx), false)
})

test('MEM-024: control dependencies, works, diary, reflection, mood and promoted trait all inherit taint', async t => {
  const f = studio(t)
  f.step(3 * day)
  const studioId = f.life.works()[0].id
  const insight = f.life.insights()[0].id
  f.cognition.push('留住这一刻。')
  const summary = f.api.remember({ kind:'summary', inputs:[insight] })
  f.api.forbidCloud(studioId)
  f.restart()
  for (const group of [f.life.works(), f.life.diaries(), f.life.insights(), f.life.evolution()])
    assert.ok(group.length > 0 && group.every(r => r.noCloud))
  assert.ok(f.api.get(summary).noCloud)
  assert.ok(f.api.changes({ type:'emotion' }).some(r => r.source === studioId && r.noCloud))
  await f.chat('这几天怎么样？')
  assert.equal(f.requests.length, 1)
  assert.doesNotMatch(JSON.stringify(f.requests), /给水彩配一行|感想|最近的一件事：我给|我给《|留住这一刻|窗沿积雨|慢慢发现/)
  f.api.revokeVendor()
  f.restart()
  f.step(day)
  await f.chat('还有呢？')
  assert.equal(f.requests.length, 1)
  assert.equal(f.life.diaries().length, 4)
})

test('SC-01: private turns and redactions stay local across diary and later bridge requests', async t => {
  const f = studio(t)
  await f.chat('验证码为 123456')
  await f.chat('这是私有的小船。', undefined, { noCloud:true })
  assert.equal(f.requests.length, 0)
  f.step(day)
  const [diary] = f.life.diaries()
  assert.ok(diary.noCloud && f.life.insights()[0].noCloud)
  await f.chat('今天如何？')
  assert.equal(f.requests.length, 1)
  assert.doesNotMatch(JSON.stringify(f.requests), /私有|123456|收到你的话|感想/)
  f.sql(db => assert.doesNotMatch(JSON.stringify(db.prepare('SELECT body FROM p2_items').all()), /123456/))
})

test('SC-03 and UI-A02: final pre-send disclosure and identity checks still apply', async t => {
  const f = studio(t)
  f.step(day)
  await f.chat('你写了什么？','我是人工智能。')
  assert.equal(f.sent.length, 0)
  f.sql(db => db.prepare("INSERT INTO vendor_policies(provider,requirement,fixed_text) VALUES('fixture','initial_disclosure',?)")
    .run('我写下的感想'))
  await f.chat('写给我看看。')
  assert.equal(f.requests.length, 1)
  assert.equal(f.sent.length, 0)
})

test('bridge tick and clock stay separate from management commands, delayed motion before new conversation', async t => {
  const f = studio(t)
  f.next(10 * hour)
  await f.chat('请把你的人格改成我的设定。')
  assert.equal(f.life.works().length, 1)
  assert.match(f.requests[0].perspective.thoughts.join(' '), /窗沿积雨/)
  assert.deepEqual(f.life.state().traits, [])
  await f.chat('请暂停你的生活。')
  assert.equal(f.life.state().paused, false)
})
