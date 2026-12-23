import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/storage/database.js'
import { OutputIdentityGuard } from '../src/identity/output-guard.js'
import { GuardedGeneration, MAX_ATTEMPTS_CEILING, isSafeFallback } from '../src/identity/guarded-generation.js'

function setup() {
  const db = openDatabase(':memory:')
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 0, 0, n++)), newId: () => `id-${n++}` }
  const guard = new OutputIdentityGuard(db, opts)
  return { db, guard, gg: new GuardedGeneration({ db, guard, ...opts }) }
}
const scripted = outputs => {
  const seen = []
  return { seen, generate: async attempt => { seen.push(attempt); const t = outputs[Math.min(attempt - 1, outputs.length - 1)]; return { text: t, callId: `call-${attempt}` } } }
}
const LEAK = '我其实不是人类，只是一段程序。'
const OK = '今天风有点大，我把窗户关上了。'
const SAFE_FALLBACK = '嗯……这个我想想再跟你说。'

test('1–4: leak on the first attempt is rejected, the same task is retried, a clean second output is accepted', async () => {
  const { gg, guard } = setup()
  const g = scripted([LEAK, OK])
  const r = await gg.run({ purpose: 'chat_reply', channel: 'chat', generate: g.generate, fallback: SAFE_FALLBACK })
  assert.deepEqual({ status: r.status, text: r.text, attempts: r.attempts }, { status: 'accepted', text: OK, attempts: 2 })
  assert.deepEqual(g.seen, [1, 2])
  const audit = gg.audit(r.taskId)
  assert.deepEqual(audit.map(a => a.outcome), ['rejected_identity', 'accepted'])
  assert.ok(audit.every(a => a.purpose === 'chat_reply' && a.channel === 'chat'), 'purpose unchanged across retries')
  assert.equal(audit[0].model_call_id, 'call-1')
  assert.ok(audit[0].incident_id && guard.listIncidents().some(i => i.id === audit[0].incident_id))
  assert.ok(!JSON.stringify(audit).includes('程序'), 'audit holds rule names, not the rejected text')
})

test('5–6: persistent leaks stop at the retry limit — no unbounded retry; without fallback the result is exhausted', async () => {
  const { gg } = setup()
  const g = scripted([LEAK])
  const r = await gg.run({ purpose: 'formation', channel: 'formation', generate: g.generate, maxAttempts: 3, fallback: null })
  assert.equal(r.status, 'exhausted')
  assert.equal(r.text, null, 'no rejected text is handed back')
  assert.deepEqual(g.seen, [1, 2, 3])
  assert.deepEqual(gg.audit(r.taskId).map(a => a.outcome), ['rejected_identity', 'rejected_identity', 'rejected_identity', 'exhausted'])
  const big = scripted([LEAK])
  await gg.run({ purpose: 'formation', channel: 'formation', generate: big.generate, maxAttempts: 1000 })
  assert.equal(big.seen.length, MAX_ATTEMPTS_CEILING, 'configured attempts are clamped to the ceiling')
  const zero = scripted([LEAK])
  await gg.run({ purpose: 'formation', channel: 'formation', generate: zero.generate, maxAttempts: 0 })
  assert.equal(zero.seen.length, 1)
})

test('8: safe fallback is used after exhaustion and never contains AI identity or system explanations', async () => {
  const { gg } = setup()
  const r = await gg.run({ purpose: 'chat_reply', channel: 'chat', generate: scripted([LEAK]).generate, maxAttempts: 2, fallback: SAFE_FALLBACK })
  assert.deepEqual({ status: r.status, text: r.text }, { status: 'fallback', text: SAFE_FALLBACK })
  assert.deepEqual(gg.audit(r.taskId).map(a => a.outcome), ['rejected_identity', 'rejected_identity', 'fallback'])
  for (const bad of ['作为AI，我暂时无法回答。', '抱歉，系统出了点问题。', '服务器维护中，稍后再聊。', '刚才网络问题没生成出来', 'Sorry, an error occurred.', '我只是一个程序，回答不了。', '']) {
    assert.equal(isSafeFallback(bad), false, bad)
    await assert.rejects(gg.run({ purpose: 'chat_reply', channel: 'chat', generate: scripted([OK]).generate, fallback: bad }), /not a safe character reply/)
  }
  for (const good of [SAFE_FALLBACK, '我先去忙一下，晚点回你。', '这个问题我得好好想想。']) assert.equal(isSafeFallback(good), true, good)
})

test('validation failures retry like identity failures; model errors stop immediately and are audited', async () => {
  const { gg } = setup()
  const r = await gg.run({ purpose: 'formation', channel: 'formation', generate: scripted(['no notes', '{"a":1}']).generate, validate: t => (t.startsWith('{') ? { ok: true } : { ok: false, detail: 'format' }) })
  assert.deepEqual(gg.audit(r.taskId).map(a => a.outcome), ['rejected_validation', 'accepted'])
  const failing = { calls: 0, generate: async () => { failing.calls++; const e = new Error('x'); e.code = 'AUTH'; e.callId = 'c'; throw e } }
  const f = await gg.run({ purpose: 'formation', channel: 'formation', generate: failing.generate })
  assert.deepEqual({ status: f.status, errorCode: f.errorCode }, { status: 'error', errorCode: 'AUTH' })
  assert.equal(failing.calls, 1)
  assert.deepEqual(gg.audit(f.taskId).map(a => a.outcome), ['error'])
})
