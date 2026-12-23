import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/storage/database.js'
import { ModelGateway, ModelCallError, userMessage } from '../src/model/gateway.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, runtimes } from '../src/index.js'

/** Fake `ctx.llm`: scripted outcomes per call; records every options object. */
function fakeLlm(script, { readyAfter = 0 } = {}) {
  const calls = []
  let polls = 0
  return {
    calls,
    listProviders: () => (polls++ >= readyAfter ? [{ id: 'deepseek-official' }] : []),
    stream(options) {
      calls.push(options)
      const step = script[Math.min(calls.length - 1, script.length - 1)]
      return (async function* () {
        if (step === 'hang') {
          await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
          return
        }
        if (step.ok) {
          yield { type: 'block-start', index: 0 }
          yield { type: 'text-delta', text: step.text }
          yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 3 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } else {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: step.code, message: `${step.code} failure` } } }
        }
      })()
    },
  }
}

function setup(script, options = {}) {
  const db = openDatabase(':memory:')
  const llm = fakeLlm(script, options)
  const sleeps = []
  const gateway = new ModelGateway({
    llm, db, sleep: async ms => { sleeps.push(ms) }, random: () => 0.5, readyPollMs: 1, attemptTimeoutMs: options.attemptTimeoutMs ?? 5_000,
    ...(options.gateway ?? {}),
  })
  return { db, llm, gateway, sleeps }
}

const req = (extra = {}) => ({ purpose: 'diagnostic', personalData: false, system: 'S', messages: [userMessage('U')], ...extra })

test('official legacy spelling cannot reach the host transport', async () => {
  const { gateway, llm, db } = setup([{ ok:true, text:'ok' }], { gateway:{model:'deepseek-chat'} })
  try {
    await gateway.complete(req())
    assert.equal(llm.calls[0].model,'deepseek-flash')
    assert.equal(db.prepare('SELECT model FROM model_calls').get().model,'deepseek-flash')
  } finally {db.close()}
})

test('waits for the provider route before calling (MOD-015, R-P0-1)', async () => {
  const { gateway, llm } = setup([{ ok: true, text: 'hi' }], { readyAfter: 3 })
  const out = await gateway.complete(req())
  assert.equal(out.text, 'hi')
  assert.equal(llm.calls.length, 1)
})

test('fails with NOT_READY when the provider never registers', async () => {
  let t = 0
  const { gateway } = setup([{ ok: true, text: 'x' }], { readyAfter: Infinity, gateway: { readyTimeoutMs: 10, clock: () => new Date(t += 5) } })
  await assert.rejects(gateway.complete(req()), e => e instanceof ModelCallError && e.code === 'NOT_READY')
})

test('request carries no sessionId, no tools, and exactly the assembled system and messages (D-54)', async () => {
  const { gateway, llm } = setup([{ ok: true, text: 'hi' }])
  await gateway.complete(req({ maxTokens: 64, reasoningEffort: 'off' }))
  const o = llm.calls[0]
  assert.equal('sessionId' in o, false)
  assert.equal('tools' in o, false)
  assert.equal(o.system, 'S')
  assert.equal(o.provider, 'deepseek-official')
  assert.equal(o.model, 'deepseek-flash')
  assert.equal(o.messages[0].content[0].text, 'U')
  assert.deepEqual(Object.keys(o).sort(), ['maxTokens', 'messages', 'model', 'provider', 'reasoningEffort', 'signal', 'system'])
})

test('retries retryable failures with exponential backoff, then succeeds', async () => {
  const { gateway, llm, sleeps } = setup([{ code: 'RATE_LIMIT' }, { code: 'SERVER' }, { ok: true, text: 'ok' }])
  const out = await gateway.complete(req())
  assert.equal(out.attempts, 3)
  assert.equal(llm.calls.length, 3)
  assert.deepEqual(sleeps, [1_000, 2_000])
})

test('does not retry non-retryable failures', async () => {
  const { gateway, llm } = setup([{ code: 'AUTH' }])
  await assert.rejects(gateway.complete(req()), e => e.code === 'AUTH' && e.attempts === 1)
  assert.equal(llm.calls.length, 1)
})

test('gives up after maxAttempts', async () => {
  const { gateway, llm } = setup([{ code: 'TRANSPORT' }])
  await assert.rejects(gateway.complete(req()), e => e.code === 'TRANSPORT' && e.attempts === 3)
  assert.equal(llm.calls.length, 3)
})

test('per-attempt timeout aborts a hung stream and counts as TIMEOUT', async () => {
  const { gateway } = setup(['hang'], { attemptTimeoutMs: 20, gateway: { maxAttempts: 2 } })
  await assert.rejects(gateway.complete(req()), e => e.code === 'TIMEOUT' && e.attempts === 2)
})

test('refuses personal data until P0-Q5 is resolved and makes no call (D-58, SEC-031)', async () => {
  const { gateway, llm, db } = setup([{ ok: true, text: 'x' }])
  await assert.rejects(gateway.complete(req({ personalData: true })), e => e.code === 'PERSONAL_DATA_REFUSED')
  assert.equal(llm.calls.length, 0)
  assert.equal(db.prepare("SELECT outcome FROM model_calls").get().outcome, 'refused')
})

test('personalData must be declared', async () => {
  const { gateway } = setup([{ ok: true, text: 'x' }])
  await assert.rejects(gateway.complete({ purpose: 'diagnostic', messages: [] }), TypeError)
})

test('call log records purpose, outcome, attempts and tokens but no content (OPS-003)', async () => {
  const { gateway, db } = setup([{ code: 'RATE_LIMIT' }, { ok: true, text: 'secret reply' }])
  await gateway.complete(req({ system: 'secret system', messages: [userMessage('secret user')] }))
  const row = db.prepare('SELECT * FROM model_calls').get()
  assert.equal(row.purpose, 'diagnostic')
  assert.equal(row.outcome, 'ok')
  assert.equal(row.attempts, 2)
  assert.equal(row.input_tokens, 12)
  assert.equal(row.output_tokens, 3)
  assert.ok(!JSON.stringify(row).includes('secret'))
})

// --- A04-b/c/d (synthetic primitives; no network, no real model) ---

/** Fake `ctx.llm` whose attempts are scripted as chunk lists. */
function chunkLlm(attempts) {
  const calls = []
  return {
    calls,
    listProviders: () => [{ id: 'deepseek-official' }],
    stream(options) {
      calls.push(options)
      const chunks = attempts[Math.min(calls.length - 1, attempts.length - 1)]
      return (async function* () { for (const c of chunks) yield c })()
    },
  }
}
const finish = kind => ({ type: 'finish', reason: { kind } })
const textChunk = text => ({ type: 'text-delta', text })
const usageChunk = (i, o) => ({ type: 'usage', usage: { inputTokens: i, outputTokens: o } })

function gw(attempts, extra = {}) {
  const db = openDatabase(':memory:')
  const llm = chunkLlm(attempts)
  const gateway = new ModelGateway({ llm, db, sleep: async () => {}, random: () => 0.5, readyPollMs: 1, attemptTimeoutMs: 5_000, ...extra })
  return { db, llm, gateway }
}
const lastCall = db => db.prepare('SELECT * FROM model_calls ORDER BY rowid DESC LIMIT 1').get()

test('A04-b: D-63 matching is newline-normalised on both sides; CRLF and LF variants are both refused', async () => {
  const notice = '服务说明第一行\n服务说明第二行'
  for (const registered of [notice, notice.replace(/\n/g, '\r\n')]) {
    for (const sent of [notice, notice.replace(/\n/g, '\r\n'), `前文${notice.replace(/\n/g, '\r')}后文`]) {
      const { gateway, llm } = gw([[textChunk('x'), finish('stop')]], { disclosureTexts: () => [registered] })
      await assert.rejects(gateway.complete({ purpose: 'chat_reply', personalData: false, system: 'S', messages: [userMessage(sent)] }),
        e => e instanceof ModelCallError && e.code === 'DISCLOSURE_IN_COGNITION')
      assert.equal(llm.calls.length, 0)
    }
  }
})

test('A04-b: text without the notice passes and reaches the model byte-for-byte (no whitespace folding)', async () => {
  const sent = '今天\r\n  天气  不错\t。'
  const { gateway, llm } = gw([[textChunk('好'), finish('stop')]], { disclosureTexts: () => ['服务说明第一行\n服务说明第二行'] })
  const out = await gateway.complete({ purpose: 'chat_reply', personalData: false, system: 'S\r\n', messages: [userMessage(sent)] })
  assert.equal(out.text, '好')
  assert.equal(llm.calls[0].messages[0].content[0].text, sent)
  assert.equal(llm.calls[0].system, 'S\r\n')
})

test('A04-b: an empty or whitespace-only known text is not used as a needle and is reported, without refusing everything', async () => {
  const anomalies = []
  const { gateway } = gw([[textChunk('好'), finish('stop')]], {
    disclosureTexts: () => ['', ' \r\n\t', '真正的说明'], onPolicyAnomaly: a => anomalies.push(a),
  })
  const out = await gateway.complete({ purpose: 'chat_reply', personalData: false, system: 'S', messages: [userMessage('普通的话')] })
  assert.equal(out.text, '好')
  assert.deepEqual(anomalies, [{ code: 'DISCLOSURE_NEEDLE_INVALID', count: 2 }])
  await assert.rejects(gateway.complete({ purpose: 'chat_reply', personalData: false, system: 'S', messages: [userMessage('真正的说明')] }),
    e => e.code === 'DISCLOSURE_IN_COGNITION', 'valid needles still apply')
})

test('A04-c: truncated, empty and unrecognised endings are distinct failures; a normal stop still succeeds', async () => {
  // O-07: only the finish kinds declared by DSH 0.2.2-rc.5 are mapped (stop, tool-calls, max-tokens,
  // aborted, error); names that are not part of that contract fail closed as FINISH_UNRECOGNIZED.
  const cases = [
    [[textChunk('半句'), finish('max-tokens')], 'TRUNCATED'],
    [[textChunk('x'), finish('tool-calls')], 'FINISH_UNRECOGNIZED'],
    [[textChunk('半句'), finish('length')], 'FINISH_UNRECOGNIZED'],
    [[textChunk('x'), finish('content-filter')], 'FINISH_UNRECOGNIZED'],
    [[textChunk('x'), finish('content_filter')], 'FINISH_UNRECOGNIZED'],
    [[finish('stop')], 'EMPTY_OUTPUT'],
    [[textChunk(' \n\t'), finish('stop')], 'EMPTY_OUTPUT'],
    [[textChunk('x'), finish('something-new')], 'FINISH_UNRECOGNIZED'],
  ]
  for (const [chunks, code] of cases) {
    const { gateway, llm, db } = gw([chunks])
    await assert.rejects(gateway.complete(req()), e => e instanceof ModelCallError && e.code === code, code)
    assert.equal(llm.calls.length, 1, `${code} is not retried`)
    const row = lastCall(db)
    assert.equal(row.outcome, 'error')
    assert.equal(row.error_code, code)
  }
  const { gateway } = gw([[textChunk('完整'), finish('stop')]])
  assert.equal((await gateway.complete(req())).text, '完整')
})

test('A04-d: usage is the sum over all attempts, on success and on final failure', async () => {
  const fail = code => [usageChunk(100, 0), { type: 'finish', reason: { kind: 'error', failure: { code, message: 'x' } } }]
  {
    const { gateway, db } = gw([fail('RATE_LIMIT'), fail('SERVER'), [textChunk('ok'), usageChunk(50, 7), finish('stop')]])
    const out = await gateway.complete(req())
    assert.equal(out.attempts, 3)
    assert.deepEqual(out.usage, { inputTokens: 250, outputTokens: 7 })
    const row = lastCall(db)
    assert.equal(row.input_tokens, 250)
    assert.equal(row.output_tokens, 7)
  }
  {
    const { gateway, db } = gw([fail('RATE_LIMIT'), fail('SERVER'), fail('SERVER')])
    await assert.rejects(gateway.complete(req()), e => e.code === 'SERVER' && e.attempts === 3)
    const row = lastCall(db)
    assert.equal(row.input_tokens, 300)
    assert.equal(row.output_tokens, 0)
  }
  {
    const { gateway, db } = gw([[{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'x' } } }]])
    await assert.rejects(gateway.complete(req()))
    const row = lastCall(db)
    assert.equal(row.input_tokens, null)
    assert.equal(row.output_tokens, null)
  }
})

test('O-05 (A04-b, entry): registered empty, whitespace-only and valid disclosure texts reach the wired gateway', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'soulworld-o05-'))
  const disposers = []
  const out = []
  const sent = []
  const llm = {
    listProviders: () => [{ id: 'deepseek-official' }],
    stream(o) { sent.push(o); return (async function* () { yield textChunk('好'); yield finish('stop') })() },
  }
  const saved = { info: console.info, warn: console.warn, error: console.error }
  for (const k of Object.keys(saved)) console[k] = (...a) => { out.push(a.join(' ')) }
  t.after(() => { Object.assign(console, saved); for (const d of disposers.splice(0)) d?.(); rmSync(dataDir, { recursive: true, force: true }) })
  const ctx = { llm, effect: fn => { disposers.push(fn()) } }
  apply(ctx, { dataDir })
  const rt = runtimes.get(ctx)
  const entry = text => ({ required: true, fixedText: text, evidence: 'synthetic test policy', confirmedAt: '2026-12-09', confirmedBy: 'test' })
  const VALID = '本服务由人工智能提供（合成测试说明）'
  rt.policies.confirm('vendor-empty', 'initial_disclosure', entry(''))
  rt.policies.confirm('vendor-blank', 'initial_disclosure', entry(' \r\n\t'))
  rt.policies.confirm('vendor-valid', 'direct_question_disclosure', entry(VALID))
  out.length = 0
  const ordinary = '今天\r\n  天气不错。'
  const res = await rt.gateway.complete({ purpose: 'chat_reply', personalData: false, system: 'S', messages: [userMessage(ordinary)] })
  assert.equal(res.text, '好')
  assert.equal(sent.at(-1).messages[0].content[0].text, ordinary, 'ordinary text reaches the model unchanged')
  const anomaly = out.filter(l => l.includes('DISCLOSURE_NEEDLE_INVALID'))
  assert.equal(anomaly.length, 1)
  assert.match(anomaly[0], /\(2\)/, 'both the empty and the whitespace-only registered text are reported')
  assert.ok(!out.some(l => l.includes(VALID)), 'no registered text appears in the report')
  await assert.rejects(rt.gateway.complete({ purpose: 'chat_reply', personalData: false, system: 'S', messages: [userMessage(`前文${VALID}`)] }),
    e => e.code === 'DISCLOSURE_IN_COGNITION', 'the valid registered text is still refused')
})

// ---- R2-05 (O-06) every actual dispatch is gated by the caller's check and signal ----
test('R2-05 (O-06): beforeDispatch runs after the readiness wait and immediately before every actual dispatch; anything but true, or a throw, refuses: nothing more is dispatched, DISPATCH_REFUSED with the attempts made', async () => {
  {
    // Allowed every time: unchanged outcome; one check right before each of the three dispatches, after readiness.
    const log = []
    const { gateway, llm } = setup([{ code: 'EMPTY_RESPONSE' }, { code: 'EMPTY_RESPONSE' }, { ok: true, text: 'hi' }], { readyAfter: 2 })
    const { listProviders, stream } = llm
    llm.listProviders = () => { log.push('poll'); return listProviders() }
    llm.stream = o => { log.push('dispatch'); return stream(o) }
    const out = await gateway.complete(req({ beforeDispatch: () => { log.push('check'); return true } }))
    assert.equal(out.text, 'hi')
    assert.deepEqual(log.filter(e => e !== 'poll'), ['check', 'dispatch', 'check', 'dispatch', 'check', 'dispatch'])
    assert.ok(log.lastIndexOf('poll') < log.indexOf('check'), 'checked only once the provider is ready')
  }
  {
    // Refused before the second dispatch (a retry): one dispatch only.
    let checks = 0
    const { gateway, llm, db } = setup([{ code: 'EMPTY_RESPONSE' }, { ok: true, text: 'hi' }])
    await assert.rejects(gateway.complete(req({ beforeDispatch: () => ++checks === 1 })), e => e instanceof ModelCallError && e.code === 'DISPATCH_REFUSED' && e.attempts === 1)
    assert.equal(llm.calls.length, 1)
    assert.deepEqual({ ...db.prepare('SELECT outcome, error_code, attempts FROM model_calls').get() }, { outcome: 'aborted', error_code: 'DISPATCH_REFUSED', attempts: 1 })
  }
  // Fail-closed: a check that throws, or returns anything but true, refuses the first dispatch.
  for (const beforeDispatch of [() => { throw new Error('simulated: the ownership query failed') }, () => undefined, () => 1]) {
    const { gateway, llm, db } = setup([{ ok: true, text: 'hi' }])
    await assert.rejects(gateway.complete(req({ beforeDispatch })), e => e instanceof ModelCallError && e.code === 'DISPATCH_REFUSED' && e.attempts === 0)
    assert.equal(llm.calls.length, 0)
    assert.deepEqual({ ...db.prepare('SELECT outcome, error_code, attempts FROM model_calls').get() }, { outcome: 'aborted', error_code: 'DISPATCH_REFUSED', attempts: 0 })
  }
})

test('R2-05 (O-06): nothing is dispatched once the caller signal is aborted, even when the backoff did not observe it', async () => {
  const controller = new AbortController()
  const { gateway, llm } = setup([{ code: 'EMPTY_RESPONSE' }, { ok: true, text: 'hi' }], { gateway: { sleep: async () => { controller.abort() } } })
  await assert.rejects(gateway.complete(req({ signal: controller.signal })), e => e instanceof ModelCallError && e.code === 'ABORTED' && e.attempts === 1)
  assert.equal(llm.calls.length, 1, 'before R2-05: the retry was dispatched with the aborted signal')
})
