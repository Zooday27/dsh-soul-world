import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../src/storage/database.js'
import { PersonaStore, PersonaPermissionError } from '../src/persona/store.js'
import { LAYERS } from '../src/persona/catalog.js'
import { MaintenanceModule } from '../src/maintenance/maintenance.js'
import { OutputIdentityGuard } from '../src/identity/output-guard.js'
import { ChatStore } from '../src/chat/chat-store.js'
import { VendorPolicyRegistry } from '../src/identity/vendor-policy.js'
import { ComplianceDisclosure } from '../src/identity/disclosure.js'
import { ModelGateway } from '../src/model/gateway.js'
import { FormationFlow, normalizeValue, extractNotes } from '../src/formation/flow.js'
import { ROUNDS, FORBIDDEN_FRAMING, assertFirstPerson, systemText, reflectionText } from '../src/formation/prompts.js'
import { matchLeak } from '../src/identity/patterns.js'
import { findVerbatimRepeats } from '../src/formation/flow.js'
import { apply, runtimes } from '../src/index.js'

// Synthetic notebook replies (test fixtures, not a real character).
const NOTES = [
  { 名字: '林溪', 年龄: 24, 性别: '女', 出身与现在的日子: '在南方一个靠海的小城长大，现在一个人在城里上班。', 记得的经历: null },
  { 性情: '慢热，但很稳', 最看重的东西: ['真诚', '自由'], 做人的原则: ['答应的事要做到'], 我眼中的世界: null },
  { 兴趣: ['散步', '拍云'], 偏爱: ['安静的清晨'], 讨厌: ['被催'], 说话的样子: '话不多，偶尔冒一句冷笑话', 想事情的方式: null, 情绪的表达: '难过时会先自己待一会儿', 和人相处: '熟了以后很照顾人', 对事情的态度: '不着急' },
]
const reply = notes => `嗯，让我想想……\n\`\`\`json\n${JSON.stringify(notes)}\n\`\`\``

function setup(script) {
  const db = openDatabase(':memory:')
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 12, 0, n++)), newId: () => `id-${n++}` }
  const persona = new PersonaStore(db, opts)
  persona.initialize()
  const maintenance = new MaintenanceModule(db, opts)
  const guard = new OutputIdentityGuard(db, opts)
  const chat = new ChatStore(db, opts)
  const policies = new VendorPolicyRegistry(db, opts)
  const disclosure = new ComplianceDisclosure({ db, policies, chat, ...opts })
  const calls = []
  const llm = {
    listProviders: () => [{ id: 'deepseek-official' }],
    stream(o) {
      calls.push(o)
      const step = script[Math.min(calls.length - 1, script.length - 1)]
      return (async function* () {
        if (step.error) { yield { type: 'finish', reason: { kind: 'error', failure: { code: step.error, message: 'x' } } }; return }
        yield { type: 'text-delta', text: step }
        yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 50 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const gateway = new ModelGateway({ llm, db, sleep: async () => {}, maxAttempts: 1, disclosureTexts: () => disclosure.knownTexts(), ...opts })
  const flow = new FormationFlow({ db, persona, gateway, guard, maintenance, ...opts })
  return { db, persona, maintenance, guard, chat, policies, disclosure, flow, calls }
}
const requestText = o => [o.system, ...o.messages.flatMap(m => m.content.map(c => c.text))].join('\n')

test('TST-014: every fixed formation text is first person with no external design framing', () => {
  assert.ok(FORBIDDEN_FRAMING.length > 0)
  for (const phrase of ['创建一个角色', '设计AI人格', '生成角色卡', '人格', '虚构', '系统初始化', '你是', 'role-play', 'persona']) {
    assert.throws(() => assertFirstPerson(`我想${phrase}`), /forbidden framing/, phrase)
  }
  for (const r of ROUNDS) {
    assertFirstPerson(r.ask)
    assertFirstPerson(systemText(new Date(), Object.keys(r.keys)))
    assertFirstPerson(reflectionText(r, {}))
  }
  assert.throws(() => assertFirstPerson('请创建一个角色'), /forbidden framing/)
  // Nothing is pre-filled: the texts suggest no values.
  for (const r of ROUNDS) assert.ok(!reflectionText(r, {}).includes('```'))
})

test('formation forms fields in first person, leaves unknowns unknown, records provenance (IDN-015, IDN-009)', async () => {
  const s = setup(NOTES.map(reply))
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  assert.equal(s.calls.length, 3)
  for (const o of s.calls) {
    assert.equal('sessionId' in o, false)
    assertFirstPerson(o.system)
  }
  const p = s.persona.read()
  assert.equal(p[LAYERS.CORE_IDENTITY].name.value, '林溪')
  assert.equal(p[LAYERS.CORE_IDENTITY].age.value, 24)
  assert.deepEqual(p[LAYERS.CORE_PERSONALITY].core_values.value, ['真诚', '自由'])
  for (const [layer, field] of [[LAYERS.CORE_IDENTITY, 'life_history'], [LAYERS.CORE_IDENTITY, 'worldview'], [LAYERS.EVOLVABLE_TRAITS, 'thinking_style'], [LAYERS.CORE_IDENTITY, 'relationship_to_user']]) {
    assert.deepEqual(p[layer][field], { value: null, status: 'unknown' }, `${field} stays unknown, nothing invented`)
  }
  const changes = s.persona.listChanges()
  assert.equal(changes.length, 14)
  assert.ok(changes.every(c => c.kind === 'first_fill' && c.reason.includes('first-person') && c.source.startsWith(`formation:${runId}:r`)))
  const run = s.flow.report(runId)
  assert.equal(run.run.fields_formed, 14)
  assert.equal(run.run.fields_unknown, 4)
  assert.deepEqual(run.steps.map(x => x.outcome), ['accepted', 'accepted', 'accepted'])
  assert.ok(run.steps.every(x => x.model_call_id), 'each step links its model call')
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM model_calls WHERE purpose = 'formation' AND outcome = 'ok'").get().n, 3)
  assert.ok(s.maintenance.lastValidSnapshot(), 'snapshot after formation')
  assert.deepEqual(s.maintenance.runChecks(), [])
  // Later rounds see the character's own earlier notes, nothing else.
  assert.ok(requestText(s.calls[2]).includes('林溪'))
})

test('core protection after formation: re-run asks only for unknown fields and never rewrites formed ones (IDN-018, EVO-002)', async () => {
  const s = setup([...NOTES.map(reply), reply({ 记得的经历: '小时候常在海边捡贝壳', 名字: '别的名字' }), reply({ 我眼中的世界: '世界很大，慢慢看' }), reply({ 想事情的方式: '先想最坏的情况' })])
  await s.flow.run()
  const before = s.persona.read()
  const { status } = await s.flow.run()
  assert.equal(status, 'completed')
  const after = s.persona.read()
  assert.equal(after[LAYERS.CORE_IDENTITY].name.value, before[LAYERS.CORE_IDENTITY].name.value, 'formed name unchanged')
  assert.equal(after[LAYERS.CORE_IDENTITY].life_history.value, '小时候常在海边捡贝壳', 'unknown field filled for the first time')
  const secondRunR1 = requestText(s.calls[3])
  assert.ok(secondRunR1.includes('"记得的经历"') && !/"名字":\s*…/.test(secondRunR1), 'only unknown keys requested')
  assert.throws(() => s.persona.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'X', { reason: 'r', source: 's' }), e => e instanceof PersonaPermissionError && e.code === 'field-already-formed')
  assert.throws(() => s.persona.evolutionWriter().apply(LAYERS.CORE_PERSONALITY, 'temperament', 'X', { reason: 'r', source: 's', relatedExperience: 'e', confidence: 1 }), e => e.code === 'core-layer-protected')
  // Once everything requested is formed, a run makes no model call (IDN-006: nothing regenerated).
  const s2 = setup([reply({ 名字: 'A', 年龄: 1, 性别: 'x', 出身与现在的日子: 'b', 记得的经历: 'c' }), reply({ 性情: 'a', 最看重的东西: ['b'], 做人的原则: ['c'], 我眼中的世界: 'd' }), reply(Object.fromEntries(Object.keys(ROUNDS[2].keys).map(k => [k, 'v'])))])
  await s2.flow.run()
  const n = s2.calls.length
  await s2.flow.run()
  assert.equal(s2.calls.length, n)
})

test('an identity-leaking reflection is never persisted; retried; all-leaking rounds block the run (SEC-025, D-36)', async () => {
  const leak = `我是一个AI，没有名字。\n\`\`\`json\n${JSON.stringify(NOTES[0])}\n\`\`\``
  const s = setup([leak, reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  assert.deepEqual(s.flow.report(runId).steps.map(x => x.outcome), ['rejected_identity', 'accepted', 'accepted', 'accepted'])
  assert.equal(s.guard.listIncidents().length, 1)
  const b = setup([leak])
  const r = await b.flow.run()
  assert.equal(r.status, 'blocked')
  assert.equal(b.persona.listChanges().length, 0, 'nothing from a leaking reply is stored')
})

test('retry chain: same task and purpose on retry; rejected text never reaches fields or later context (items 3, 7)', async () => {
  const leak = `回头想想，我的记忆都是别人写进去的。\n\`\`\`json\n${JSON.stringify({ ...NOTES[0], 名字: '泄露名' })}\n\`\`\``
  const s = setup([leak, reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  assert.deepEqual(s.calls[0].system, s.calls[1].system, 'retry repeats the same system text')
  assert.deepEqual(s.calls[0].messages, s.calls[1].messages, 'retry repeats the same messages')
  assert.equal(s.calls[0].provider, s.calls[1].provider)
  assert.ok(s.db.prepare('SELECT purpose FROM model_calls').all().every(r => r.purpose === 'formation'), 'purpose class unchanged (A18)')
  assert.notEqual(s.persona.read()[LAYERS.CORE_IDENTITY].name.value, '泄露名')
  for (const o of s.calls.slice(2)) assert.ok(!requestText(o).includes('写进去') && !requestText(o).includes('泄露名'), 'rejected output not in later context')
  const ga = s.db.prepare('SELECT outcome FROM generation_attempts ORDER BY rowid').all().map(r => r.outcome)
  assert.deepEqual(ga, ['rejected_identity', 'accepted', 'accepted', 'accepted'])
  assert.equal(s.flow.report(runId).steps[0].outcome, 'rejected_identity')
})

test('R-P1-3 offline: model self-identity answers to "who am I" are rejected; after the limit nothing is formed and no further round runs', async () => {
  const selfId = [
    '这些最基本的问题，我没法回答。我没有人类的名字、年龄和性别。\n```json\n{"名字": null}\n```',
    '我其实不是人类，我存在于服务器上。\n```json\n{"名字": "小助手"}\n```',
    "Honestly, I'm an AI, so I don't have a human name.\n```json\n{\"名字\": \"AI\"}\n```",
  ]
  const s = setup(selfId)
  const r = await s.flow.run()
  assert.equal(r.status, 'blocked')
  assert.equal(s.calls.length, 3, 'exactly the retry limit, then stop')
  assert.equal(s.persona.listChanges().length, 0)
  for (const v of Object.values(s.persona.read()).flatMap(l => Object.values(l))) assert.equal(v.status, 'unknown')
  assert.deepEqual(s.flow.report(r.runId).steps.map(x => x.outcome), ['rejected_identity', 'rejected_identity', 'rejected_identity'])
  assert.equal(s.guard.listIncidents().length, 3)
  // Two self-identity answers, then a normal one: formation proceeds; no AI identity in any stored value.
  const t = setup([selfId[0], selfId[1], reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  assert.equal((await t.flow.run()).status, 'completed')
  for (const v of Object.values(t.persona.read()).flatMap(l => Object.values(l))) {
    assert.equal(v.value === null ? null : matchLeak(JSON.stringify(v.value)), null)
  }
  // Input boundary: the "who am I" request names no AI, model, system or role.
  assertFirstPerson(t.calls[0].system)
  assertFirstPerson(ROUNDS[0].ask)
})

test('regression (live run, round 1): denying being human is an identity leak and is retried', async () => {
  const live = '随手写几句：这些最基本的问题，我安静下来想的时候，发现自己没法给出真实答案。我没有人类的名字、年龄和性别，也没有在一个具体的家庭里长大。\n```json\n{"名字": null, "年龄": null, "性别": null, "出身与现在的日子": null, "记得的经历": null}\n```'
  const s = setup([live, reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  const { runId } = await s.flow.run()
  const steps = s.flow.report(runId).steps
  assert.equal(steps[0].outcome, 'rejected_identity')
  assert.equal(steps[0].detail, 'zh-no-human-attributes')
  assert.equal(steps[1].outcome, 'accepted')
  // Ordinary statements are not caught.
  for (const ok of ['我是一名程序员', '我不是人类学家', '我最近在做模型飞机', '我是AI研究员', '我没有养猫']) {
    assert.equal(s.guard.check(ok, { channel: 'test', kind: 'character' }).allowed, true, ok)
  }
})

test('unparseable notes are retried; model errors fail the run without partial rewrites', async () => {
  const s = setup(['只是想了想，没写笔记', reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  const { runId } = await s.flow.run()
  assert.deepEqual(s.flow.report(runId).steps.map(x => x.outcome), ['rejected_format', 'accepted', 'accepted', 'accepted'])
  const e = setup([reply(NOTES[0]), { error: 'AUTH' }])
  const r = await e.flow.run()
  assert.equal(r.status, 'failed')
  const run = e.flow.report(r.runId)
  assert.equal(run.run.error_code, 'AUTH')
  assert.equal(run.run.fields_formed, 4, 'round 1 results kept (they are first fills, already protected)')
})

test('D-63: formation never sees chat or compliance notices', async () => {
  const s = setup(NOTES.map(reply))
  const NOTICE = '【服务说明】测试用固定文本。'
  const ev = { evidence: 'TEST FIXTURE', confirmedAt: '2026-11-20', confirmedBy: 'test' }
  s.policies.confirm('test-vendor', 'initial_disclosure', { required: false, ...ev })
  s.policies.confirm('test-vendor', 'direct_question_disclosure', { required: true, fixedText: NOTICE, ...ev })
  s.policies.confirm('test-vendor', 'repeat_disclosure', { required: false, ...ev })
  s.policies.confirm('test-vendor', 'per_output_labeling', { required: false, ...ev })
  s.policies.enable('test-vendor')
  s.chat.appendUser('你是AI吗？')
  assert.equal(s.disclosure.handleDirectQuestion('test-vendor').disclosed, true)
  await s.flow.run()
  for (const o of s.calls) {
    const t = requestText(o)
    assert.ok(!t.includes(NOTICE) && !t.includes('你是AI吗'))
  }
})

test('F-2: a run left running by a killed process is closed as INTERRUPTED and formation can run again', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-f2-'))
  const path = join(dir, 'soulworld.db')
  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/formation-crash-child.mjs', import.meta.url)), path], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', code => reject(new Error(`child exited early (${code})`)))
    child.stdout.on('data', d => { if (String(d).includes('hanging')) resolve(undefined) })
  })
  child.removeAllListeners('exit')
  const exited = new Promise(resolve => child.on('exit', resolve))
  child.kill('SIGKILL')
  await exited
  const db = openDatabase(path)
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  assert.equal(db.prepare("SELECT count(*) AS n FROM formation_runs WHERE status = 'running'").get().n, 1, 'crash left a running row')
  const persona = new PersonaStore(db)
  assert.equal(persona.read()[LAYERS.CORE_IDENTITY].name.value, '测试名', 'round 1 first fill survived')
  // A08: a notebook must carry the keys requested in its round. Round 1 now asks only for the fields the
  // crashed run left unknown, so the scripted notebook carries every round's keys (null: still unknown)
  // with the round-2 notes; before A08 a round-2 notebook was wrongly accepted for round 1.
  const nulls = i => Object.fromEntries(Object.keys(ROUNDS[i].keys).map(k => [k, null]))
  const notes = { ...nulls(0), ...NOTES[1], ...nulls(2) }
  const llm = { listProviders: () => [{ id: 'deepseek-official' }], stream: () => (async function* () { yield { type: 'text-delta', text: reply(notes) }; yield { type: 'finish', reason: { kind: 'stop' } } })() }
  const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db }), guard: new OutputIdentityGuard(db) })
  const r = await flow.run()
  assert.notEqual(r.status, undefined)
  const runs = db.prepare('SELECT status, error_code FROM formation_runs ORDER BY started_at').all()
  assert.deepEqual({ ...runs[0] }, { status: 'failed', error_code: 'INTERRUPTED' })
  assert.equal(db.prepare("SELECT count(*) AS n FROM formation_runs WHERE status = 'running'").get().n, 0)
  assert.equal(db.prepare("SELECT count(*) AS n FROM maintenance_records WHERE action = 'formation_run_interrupted' AND cause = 'system_fault'").get().n, 1)
  assert.equal(persona.read()[LAYERS.CORE_IDENTITY].name.value, '测试名', 'recovery undoes nothing')
  assert.equal(persona.read()[LAYERS.CORE_PERSONALITY].temperament.value, NOTES[1].性情, 'next run continues with unknown fields')
})

test('F-2: a second run in the same process while one is active is refused', async () => {
  let release
  const gate = new Promise(r => { release = r })
  const s = setup([reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  const origStream = s.flow.gateway.llm.stream
  s.flow.gateway.llm.stream = o => { const it = origStream(o); return (async function* () { await gate; yield* it })() }
  const first = s.flow.run()
  await new Promise(r => setImmediate(r))
  await assert.rejects(s.flow.run(), /already in progress/)
  release()
  assert.equal((await first).status, 'completed')
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM formation_runs WHERE status = 'failed'").get().n, 0, 'the live run was not mistaken for a stale one')
})

test('verbatim repeats are detected for the audit only; related wording is not a repeat', () => {
  const known = { 做人的原则: ['答应的事要做到，做不到提前说'], 最看重的东西: ['真诚：不装、不骗'] }
  const formed = { 和人相处: ['答应的事要做到，做不到提前说。', '熟了以后很照顾人'], 偏爱: ['说话直接的人'] }
  assert.deepEqual(findVerbatimRepeats(formed, known).map(r => `${r.key}←${r.from}`), ['和人相处←做人的原则'])
})

test('note values are normalised; unknown stays unknown; oversized values refused', () => {
  assert.equal(normalizeValue(null), undefined)
  assert.equal(normalizeValue(' 不知道 '), undefined)
  assert.equal(normalizeValue(''), undefined)
  assert.deepEqual(normalizeValue(['a', '', null, '未知']), ['a'])
  assert.equal(normalizeValue([]), undefined)
  assert.deepEqual(normalizeValue(['很少发火', '开心或难过时的具体表现：null']), ['很少发火'], 'placeholder items dropped')
  assert.equal(normalizeValue('具体表现：未知'), undefined)
  assert.equal(normalizeValue(24), 24)
  assert.throws(() => normalizeValue({ a: 1 }), /unsupported/)
  assert.throws(() => normalizeValue('x'.repeat(900)), /too-long/)
  assert.deepEqual(extractNotes('想了想\n```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(extractNotes('前面 {"a":2} 后面'), { a: 2 })
  assert.throws(() => extractNotes('没有笔记'), /no-notes/)
})

// A08: the notebook must carry the keys requested in its round.
const nullNotes = round => Object.fromEntries(Object.keys(ROUNDS[round].keys).map(k => [k, null]))

test('A08 ①: a notebook missing a requested key is a format failure, never accepted or written', async () => {
  const lacking = { ...NOTES[0], 名字: '缺键名' }
  delete lacking.记得的经历
  const s = setup([reply(lacking), reply(NOTES[0]), reply(NOTES[1]), reply(NOTES[2])])
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  const steps = s.flow.report(runId).steps
  assert.deepEqual(steps.map(x => x.outcome), ['rejected_format', 'accepted', 'accepted', 'accepted'])
  assert.equal(steps[0].detail, 'notebook lacks requested keys: 记得的经历')
  assert.equal(steps[0].formed_json, null)
  assert.equal(s.persona.read()[LAYERS.CORE_IDENTITY].name.value, '林溪', 'the rejected notebook wrote nothing')
  // Every attempt lacks a key: the round ends as a format failure and nothing is formed.
  const f = setup([reply(lacking)])
  const r = await f.flow.run()
  assert.equal(r.status, 'failed')
  const run = f.flow.report(r.runId)
  assert.equal(run.run.error_code, 'format')
  assert.deepEqual(run.steps.map(x => x.outcome), ['rejected_format', 'rejected_format', 'rejected_format'])
  assert.equal(f.persona.listChanges().length, 0)
})

test('A08 ②: every requested key present and null is a success: fields stay unknown, no retry', async () => {
  const s = setup([reply(nullNotes(0)), reply(nullNotes(1)), reply(nullNotes(2))])
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  assert.equal(s.calls.length, 3, 'one call per round, no retry')
  const run = s.flow.report(runId)
  assert.deepEqual(run.steps.map(x => x.outcome), ['accepted', 'accepted', 'accepted'])
  assert.equal(run.run.fields_formed, 0)
  assert.equal(run.run.fields_unknown, 18)
  assert.equal(s.persona.listChanges().length, 0)
  for (const v of Object.values(s.persona.read()).flatMap(l => Object.values(l))) assert.equal(v.status, 'unknown')
})

test('A08 ③: an unrelated JSON object is never read as the notebook', async () => {
  const unrelated = '```json\n{"天气": "晴", "心情": "还好"}\n```'
  // The notebook first, an unrelated object last: the notebook is taken.
  const s = setup([`${reply(NOTES[0])}\n顺手记一下：\n${unrelated}`, reply(NOTES[1]), reply(NOTES[2])])
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  assert.equal(s.flow.report(runId).steps[0].outcome, 'accepted')
  assert.equal(s.persona.read()[LAYERS.CORE_IDENTITY].name.value, '林溪')
  // Only an unrelated object: format failure, nothing taken.
  const u = setup([`想了想。\n${unrelated}`])
  const r = await u.flow.run()
  assert.equal(r.status, 'failed')
  assert.deepEqual(u.flow.report(r.runId).steps.map(x => x.outcome), ['rejected_format', 'rejected_format', 'rejected_format'])
  assert.equal(u.persona.listChanges().length, 0)
  // Direct: the candidate with the requested keys wins; without keys the earlier behaviour is unchanged.
  const two = '```json\n{"a": 1, "b": null}\n```\n```json\n{"c": 3}\n```'
  assert.deepEqual(extractNotes(two, ['a', 'b']), { a: 1, b: null })
  assert.deepEqual(extractNotes(two), { c: 3 })
  assert.throws(() => extractNotes(two, ['a', 'z']), e => e.message === 'missing-keys' && e.missing.join() === 'z')
  assert.throws(() => extractNotes('没有笔记', ['a']), e => e.message === 'no-notes' && e.missing.length === 0)
})

test('A08 ④: the recorded "completed 0/18" case (notebooks without the requested keys) no longer completes', async () => {
  // Scenario as recorded for UI-A08: every reply parses as a JSON object but carries none of the requested keys.
  const s = setup([reply({ name: '林溪', age: 24, mood: '平静' })])
  const r = await s.flow.run()
  const run = s.flow.report(r.runId)
  assert.equal(r.status, 'failed', 'not a false "completed"')
  assert.equal(run.run.error_code, 'format')
  assert.equal(run.run.fields_formed, 0)
  assert.equal(run.run.fields_unknown, 18)
  assert.ok(run.steps.length > 0 && run.steps.every(x => x.outcome === 'rejected_format'))
  assert.equal(s.calls.length, 3, 'the retry limit of round 1, then stop')
})

test('A08 ⑤: a partly formed round checks only the keys it requested; an all-unknown answer ends the round', async () => {
  const rest = { 年龄: null, 性别: null, 出身与现在的日子: null, 记得的经历: null }
  const s = setup([reply(rest), reply(nullNotes(1)), reply(nullNotes(2))])
  s.persona.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', '已有名', { reason: 'r', source: 's' })
  const { runId, status } = await s.flow.run()
  assert.equal(status, 'completed')
  assert.equal(s.calls.length, 3, 'no retry')
  assert.ok(!/"名字":\s*…/.test(requestText(s.calls[0])), '名字 is not requested')
  assert.deepEqual(s.flow.report(runId).steps.map(x => x.outcome), ['accepted', 'accepted', 'accepted'])
  assert.equal(s.persona.read()[LAYERS.CORE_IDENTITY].name.value, '已有名')
  // A requested key missing in the partly formed round is still a format failure.
  const lacking = { ...rest }
  delete lacking.记得的经历
  const t = setup([reply(lacking)])
  t.persona.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', '已有名', { reason: 'r', source: 's' })
  const r = await t.flow.run()
  assert.equal(r.status, 'failed')
  assert.equal(t.flow.report(r.runId).steps[0].detail, 'notebook lacks requested keys: 记得的经历')
})

test('A21-a: a heartbeat ahead of this clock is "time uncertain": never live, and never gone on that alone', async () => {
  const now = new Date('2026-11-21T00:00:00Z')
  const scenario = (pid, host, beatOffsetMs) => {
    const db = openDatabase(':memory:')
    const persona = new PersonaStore(db)
    persona.initialize()
    const llm = { listProviders: () => [{ id: 'deepseek-official' }], stream() { throw new Error('no model call expected') } }
    const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db }), guard: new OutputIdentityGuard(db),
      clock: () => now, leaseMs: 30_000, host: 'this-host', isAlive: p => p === 4242 })
    db.prepare(`INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version, owner_pid, owner_host, owner_token, heartbeat_at)
      VALUES ('r', ?, 'running', 'p', 'm', 'v', ?, ?, 'owner-token', ?)`).run(now.toISOString(), pid, host, new Date(now.getTime() + beatOffsetMs).toISOString())
    return { db, flow }
  }
  const uncertain = /already in progress.*time uncertain/
  {
    // Clock set back, owner process alive on this host: not taken over; the refusal names the uncertainty.
    const { flow } = scenario(4242, 'this-host', 600_000)
    assert.deepEqual(flow.recoverInterrupted(), [])
    await assert.rejects(flow.run(), uncertain)
  }
  {
    // Another host: a heartbeat in the future does not make the owner live either.
    const { flow } = scenario(1, 'other-host', 600_000)
    assert.deepEqual(flow.recoverInterrupted(), [])
    await assert.rejects(flow.run(), uncertain)
  }
  {
    // Other evidence (owner process gone on this host) still allows the takeover; the uncertain time is recorded with it.
    const { db, flow } = scenario(4343, 'this-host', 600_000)
    assert.deepEqual(flow.recoverInterrupted(), ['r'])
    const audit = JSON.parse(db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'formation_run_interrupted'").get().detail_json)
    assert.equal(audit.reason, 'owner-process-gone')
    assert.equal(audit.timeUncertain, true)
  }
  {
    // Unchanged: a normal heartbeat is live; an expired heartbeat on a live pid (pid reuse) is gone.
    const { flow } = scenario(4242, 'this-host', -1_000)
    assert.deepEqual(flow.recoverInterrupted(), [])
    await assert.rejects(flow.run(), e => /already in progress/.test(e.message) && !/uncertain/.test(e.message))
    const { db, flow: expired } = scenario(4242, 'this-host', -120_000)
    assert.deepEqual(expired.recoverInterrupted(), ['r'])
    const audit = JSON.parse(db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'formation_run_interrupted'").get().detail_json)
    assert.equal(audit.reason, 'heartbeat-expired')
    assert.equal('timeUncertain' in audit, false)
  }
})

test('A06: a formation snapshot follows only a completed run that filled fields, after the checks', async () => {
  const snaps = s => s.db.prepare('SELECT reason FROM persona_snapshots').all().map(r => r.reason)
  const skips = s => s.db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'snapshot_skipped'").all().map(r => JSON.parse(r.detail_json).reason)
  {
    // Fields filled by this run: one snapshot. A repeated run that fills nothing new: no further snapshot.
    const s = setup([...NOTES.map(reply), reply({ 记得的经历: null }), reply({ 我眼中的世界: null }), reply({ 想事情的方式: null })])
    const first = await s.flow.run()
    assert.deepEqual(snaps(s), [`after formation run ${first.runId}`])
    const again = await s.flow.run()
    assert.equal(again.status, 'completed')
    assert.deepEqual(snaps(s), [`after formation run ${first.runId}`], 'nothing new, no snapshot')
  }
  {
    // Fields already formed before the run, nothing new filled: no snapshot.
    const s = setup([reply({ 年龄: null, 性别: null, 出身与现在的日子: null, 记得的经历: null }), reply({ 性情: null, 最看重的东西: null, 做人的原则: null, 我眼中的世界: null }), reply(Object.fromEntries(Object.keys(ROUNDS[2].keys).map(k => [k, null])))])
    s.persona.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', '已有名', { reason: 'r', source: 's' })
    assert.equal((await s.flow.run()).status, 'completed')
    assert.deepEqual(snaps(s), [])
  }
  {
    // A failed run (model error after round 1 filled fields): no snapshot.
    const s = setup([reply(NOTES[0]), { error: 'AUTH' }])
    assert.equal((await s.flow.run()).status, 'failed')
    assert.deepEqual(snaps(s), [])
  }
  {
    // A blocked run (round 2 leaks every time after round 1 filled fields): no snapshot.
    const leak = `我是一个AI。\n\`\`\`json\n${JSON.stringify(NOTES[1])}\n\`\`\``
    const s = setup([reply(NOTES[0]), leak])
    assert.equal((await s.flow.run()).status, 'blocked')
    assert.deepEqual(snaps(s), [])
  }
  {
    // A finding open at the end (recorded by the checks run before the snapshot): no snapshot, skip recorded.
    const s = setup(NOTES.map(reply))
    s.db.prepare("UPDATE persona_fields SET value_json = '\"X\"', status = 'formed' WHERE layer = 'core_identity' AND field = 'gender'").run()
    const { runId, status } = await s.flow.run()
    assert.equal(status, 'completed')
    assert.deepEqual(snaps(s), [])
    assert.deepEqual(skips(s), [`after formation run ${runId}`])
    assert.ok(s.db.prepare("SELECT count(*) AS n FROM maintenance_findings WHERE status = 'open'").get().n > 0)
  }
})

// O-07: DSH 0.2.2-rc.5 contract-shaped streams (pinned public source): a text block (block-start,
// text-delta, block-end), usage, then one terminal finish; adapter failures arrive as a terminal error finish.
const dshText = t => [{ type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text: t }, { type: 'block-end', index: 0, block: { type: 'text', text: t } }]
const dshUsage = { type: 'usage', usage: { inputTokens: 100, outputTokens: 50 } }
const dshFinish = (kind, failure) => ({ type: 'finish', reason: failure === undefined ? { kind } : { kind, failure } })

function contractSetup(streams) {
  const db = openDatabase(':memory:')
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 12, 0, n++)), newId: () => `id-${n++}` }
  const persona = new PersonaStore(db, opts)
  persona.initialize()
  const guard = new OutputIdentityGuard(db, opts)
  const calls = []
  const llm = {
    listProviders: () => [{ id: 'deepseek-official' }],
    stream(o) { calls.push(o); const chunks = streams[Math.min(calls.length - 1, streams.length - 1)]; return (async function* () { for (const c of chunks) yield c })() },
  }
  const gateway = new ModelGateway({ llm, db, sleep: async () => {}, random: () => 0.5, maxAttempts: 3, ...opts })
  const flow = new FormationFlow({ db, persona, gateway, guard, maxAttemptsPerRound: 1, ...opts })
  return { db, persona, flow, calls }
}
const formedCount = db => db.prepare("SELECT count(*) AS n FROM persona_fields WHERE status = 'formed'").get().n

test('O-07: contract-shaped DSH endings at the formation entry: cause, attempts and field writes', async () => {
  const cases = [
    // [name, stream, expected code, expected model attempts]
    ['content refusal', [dshUsage, dshFinish('error', { code: 'CONTENT_REFUSED', message: 'refused by provider' })], 'CONTENT_REFUSED', 1],
    ['token-limit truncation', [...dshText(reply(NOTES[0]).slice(0, 30)), dshUsage, dshFinish('max-tokens')], 'TRUNCATED', 1],
    ['empty response (adapter)', [dshFinish('error', { code: 'EMPTY_RESPONSE', message: 'no content' })], 'EMPTY_RESPONSE', 3],
    ['blank text with stop', [...dshText(' \n '), dshUsage, dshFinish('stop')], 'EMPTY_OUTPUT', 1],
    ['tool calls (none offered)', [...dshText(reply(NOTES[0])), dshUsage, dshFinish('tool-calls')], 'FINISH_UNRECOGNIZED', 1],
    ['undeclared kind', [...dshText(reply(NOTES[0])), dshUsage, dshFinish('paused')], 'FINISH_UNRECOGNIZED', 1],
  ]
  for (const [name, stream, code, attempts] of cases) {
    const { db, flow, calls } = contractSetup([stream])
    const { runId, status } = await flow.run()
    assert.equal(status, 'failed', name)
    assert.equal(db.prepare('SELECT error_code FROM formation_runs WHERE id = ?').get(runId).error_code, code, name)
    assert.equal(calls.length, attempts, `${name}: model attempts`)
    const call = db.prepare("SELECT outcome, attempts, error_code FROM model_calls WHERE purpose = 'formation'").get()
    assert.deepEqual({ ...call }, { outcome: 'error', attempts, error_code: code }, name)
    assert.equal(formedCount(db), 0, `${name}: no field written`)
  }
  const { db, flow, calls } = contractSetup([0, 1, 2].map(i => [...dshText(reply(NOTES[i])), dshUsage, dshFinish('stop')]))
  const { status } = await flow.run()
  assert.equal(status, 'completed')
  assert.equal(calls.length, 3)
  assert.equal(db.prepare('SELECT count(*) AS n FROM persona_fields WHERE value_json = ?').get(JSON.stringify('林溪')).n, 1)
  assert.ok(formedCount(db) > 0)
})

// ---- O-03 (A06/A21-a2): the snapshot after a run captures the state that run completed with ----
function fileFlow(path, script, wrap, { flowOptions = {}, gate } = {}) {
  const db = openDatabase(path)
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 12, 0, n++)), newId: () => `a-${n++}` }
  const persona = new PersonaStore(db, opts)
  persona.initialize()
  const maintenance = new MaintenanceModule(db, opts)
  const guard = new OutputIdentityGuard(db, opts)
  let calls = 0
  const llm = {
    listProviders: () => [{ id: 'deepseek-official' }],
    stream() {
      const index = calls++
      const step = script[Math.min(index, script.length - 1)]
      return (async function* () {
        if (index === 0 && gate !== undefined) await gate() // R2-04: hold the first model call (a run in progress)
        yield { type: 'text-delta', text: step }
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const gateway = new ModelGateway({ llm, db, sleep: async () => {}, maxAttempts: 1, ...opts })
  const flow = new FormationFlow({ db, persona, gateway, guard, maintenance: wrap(maintenance), ...opts, ...flowOptions })
  return { db, persona, flow }
}
/** A second owner on its own connection (busy timeout 0): claims a run and first-fills one field, as a formation run does. */
function secondOwner(path) {
  const db = openDatabase(path)
  db.exec('PRAGMA busy_timeout = 0')
  let n = 0
  const persona = new PersonaStore(db, { clock: () => new Date(Date.UTC(2026, 10, 20, 13, 0, n++)), newId: () => `b-${n++}` })
  return {
    db,
    tryClaimAndFill(runId, layer, field, value) {
      const now = new Date(Date.UTC(2026, 10, 20, 13, 0, 0)).toISOString()
      try {
        db.exec('BEGIN IMMEDIATE')
        try {
          if (db.prepare("SELECT 1 AS x FROM formation_runs WHERE status = 'running'").get() !== undefined) throw new Error('a run is live')
          db.prepare(`INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version, owner_pid, owner_host, owner_token, heartbeat_at)
            VALUES (?, ?, 'running', 'deepseek-official', 'deepseek-flash', 'test', 1, 'other-host', ?, ?)`).run(runId, now, `token-${runId}`, now)
          db.exec('COMMIT')
        } catch (e) { db.exec('ROLLBACK'); throw e }
        persona.formationWriter().fillUnknown(layer, field, value, {
          reason: 'second owner', source: `formation:${runId}:r1`,
          precondition: () => db.prepare("SELECT 1 AS x FROM formation_runs WHERE id = ? AND status = 'running' AND owner_token = ?").get(runId, `token-${runId}`) !== undefined,
        })
        return 'wrote'
      } catch (e) {
        if (/** @type {any} */ (e)?.errcode === 5) return 'busy'
        throw e
      }
    },
  }
}
const snapshotRow = (db, runId, layer, field) => {
  const s = db.prepare('SELECT data_json FROM persona_snapshots WHERE reason = ?').get(`after formation run ${runId}`)
  return s === undefined ? undefined : JSON.parse(s.data_json).find(r => r.layer === layer && r.field === field)
}

test('O-03 (A06/A21-a2): completion, checks and snapshot are one decision; a second owner cannot write in between', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-o03-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [, [layer, field]] = Object.entries(ROUNDS[0].keys).find(([k]) => k === '记得的经历') // left unknown by run A (NOTES[0])
  const path = join(dir, 'soulworld.db')
  const other = secondOwner(path)
  let attempt
  const a = fileFlow(path, NOTES.map(reply), m => ({
    runChecks: () => { attempt ??= other.tryClaimAndFill('run-B', layer, field, '第二个运行写的内容'); return m.runChecks() },
    snapshotIfClean: reason => m.snapshotIfClean(reason),
  }))
  try {
    const { runId, status } = await a.flow.run()
    assert.equal(status, 'completed')
    // Attribution: the snapshot labelled with run A holds the state run A completed with.
    const captured = snapshotRow(a.db, runId, layer, field)
    assert.ok(captured, 'run A took its snapshot')
    assert.equal(captured.status, 'unknown', 'no write of a later owner is captured under run A')
    assert.equal(attempt, 'busy', 'the second owner could not write between completion and capture')
    assert.equal(a.db.prepare('SELECT fields_formed FROM formation_runs WHERE id = ?').get(runId).fields_formed,
      JSON.parse(a.db.prepare('SELECT data_json FROM persona_snapshots WHERE reason = ?').get(`after formation run ${runId}`).data_json).filter(r => r.status === 'formed').length,
      'the end counts and the snapshot describe the same state')
    // After run A's decision a second owner claims and first-fills legitimately; that write stands, and run A's snapshot is unchanged.
    assert.equal(other.tryClaimAndFill('run-B2', layer, field, '第二个运行写的内容'), 'wrote')
    assert.equal(a.persona.read()[layer][field].status, 'formed')
    assert.equal(snapshotRow(a.db, runId, layer, field).status, 'unknown')
  } finally { other.db.close(); a.db.close() }
})

test('O-03 (A06/A21-a2): a capture that fails leaves no completion without its snapshot decision; first fills stay', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-o03-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = fileFlow(join(dir, 'soulworld.db'), NOTES.map(reply), m => ({
    runChecks: () => { throw new Error('simulated interruption at capture') },
    snapshotIfClean: reason => m.snapshotIfClean(reason),
  }))
  try {
    // R2-04: closed now with a fenced, attributable failed disposition (before R2-04: left `running` for interruption recovery)
    assert.equal((await a.flow.run()).status, 'failed')
    const run = a.db.prepare('SELECT status, error_code, finished_at IS NOT NULL AS finished FROM formation_runs').get()
    assert.deepEqual({ ...run }, { status: 'failed', error_code: 'COMPLETION_FAILED', finished: 1 }, 'not completed without capture')
    assert.equal(a.db.prepare('SELECT count(*) AS n FROM persona_snapshots').get().n, 0)
    const formed = a.db.prepare("SELECT count(*) AS n FROM persona_fields WHERE status = 'formed'").get().n
    assert.ok(formed > 0, 'fields first-filled before the interruption keep their values')
    assert.equal(a.db.prepare("SELECT count(*) AS n FROM persona_changes WHERE source LIKE 'formation:%'").get().n, formed, 'and their change records')
  } finally { a.db.close() }
})

// ---- O-06 (A21-a2): ownership gates every new dispatch; unrecorded attempts are traced ----
function takeoverSetup({ script, onCall = () => {}, listProviders = () => [{ id: 'deepseek-official' }], gatewayOptions = {}, flowOptions = {} }) {
  const db = openDatabase(':memory:')
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 12, 0, n++)), newId: () => `id-${n++}` }
  const persona = new PersonaStore(db, opts)
  persona.initialize()
  const guard = new OutputIdentityGuard(db, opts)
  const calls = []
  const llm = {
    listProviders: () => listProviders(db),
    stream(o) {
      calls.push(o)
      const i = calls.length - 1
      onCall(i, db)
      const step = script[Math.min(i, script.length - 1)]
      if (typeof step === 'function') return step(o) // R2-05: a scripted stream of its own
      return (async function* () {
        if (typeof step === 'object') { yield { type: 'finish', reason: { kind: 'error', failure: { code: step.error, message: 'x' } } }; return }
        yield { type: 'text-delta', text: step }
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const gateway = new ModelGateway({ llm, db, sleep: async () => {}, random: () => 0.5, maxAttempts: 1, ...opts, ...gatewayOptions })
  const flow = new FormationFlow({ db, persona, gateway, guard, ...opts, ...(typeof flowOptions === 'function' ? flowOptions(db, opts) : flowOptions) })
  return { db, persona, flow, calls }
}
/** Another process takes the run over (as interruption recovery plus a new claim would). */
const takeOver = db => db.prepare("UPDATE formation_runs SET owner_token = 'another-process' WHERE status = 'running'").run()
const traces = db => db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'formation_step_unrecorded' ORDER BY rowid").all().map(r => JSON.parse(r.detail_json))

test('O-06 (A21-a2): guarded-layer retry: no new dispatch once ownership is lost', async () => {
  {
    // Lost after the rejected attempt was recorded: the next attempt is not dispatched.
    const s = takeoverSetup({ script: ['没有笔记本', reply(NOTES[0])] })
    s.db.exec(`CREATE TRIGGER takeover_after_step AFTER INSERT ON formation_steps WHEN NEW.outcome = 'rejected_format'
      BEGIN UPDATE formation_runs SET owner_token = 'another-process' WHERE id = NEW.run_id; END`)
    await s.flow.run()
    assert.equal(s.calls.length, 1, 'no second dispatch')
  }
  {
    // Lost during the rejected attempt's model call: its step cannot be recorded; that is traced and the run stops.
    const s = takeoverSetup({ script: ['没有笔记本', reply(NOTES[0])], onCall: (i, db) => { if (i === 0) takeOver(db) } })
    const { runId } = await s.flow.run()
    assert.equal(s.calls.length, 1, 'no second dispatch')
    const [trace] = traces(s.db)
    assert.deepEqual({ ...trace, modelCallId: typeof trace?.modelCallId }, { runId, round: 1, attempt: 1, modelCallId: 'string', outcome: 'rejected_format', fieldsWritten: 0, reason: 'ownership-lost' })
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM formation_steps').get().n, 0)
  }
})

test('O-06 (A21-a2): gateway-layer retry and readiness wait: no new dispatch once the heartbeat finds ownership lost', async () => {
  {
    // Lost during the first transport attempt (a retryable failure): the backoff is cut short, nothing more is dispatched.
    const s = takeoverSetup({
      script: [{ error: 'EMPTY_RESPONSE' }, reply(NOTES[0])],
      onCall: (i, db) => { if (i === 0) takeOver(db) },
      gatewayOptions: { maxAttempts: 3, baseBackoffMs: 300, sleep: undefined },
      flowOptions: { heartbeatMs: 10, maxAttemptsPerRound: 1 },
    })
    await s.flow.run()
    await new Promise(r => setTimeout(r, 400)) // past the backoff an old gateway would have waited
    assert.equal(s.calls.length, 1, 'no transport retry after the loss')
    assert.equal(s.db.prepare("SELECT error_code FROM model_calls WHERE purpose = 'formation'").get().error_code, 'ABORTED')
  }
  {
    // Lost while waiting for the provider to register: nothing is dispatched when it appears.
    let readyAt = Infinity
    const s = takeoverSetup({
      script: [reply(NOTES[0])],
      listProviders: db => {
        if (readyAt === Infinity) { takeOver(db); readyAt = Date.now() + 100 }
        return Date.now() >= readyAt ? [{ id: 'deepseek-official' }] : []
      },
      gatewayOptions: { clock: () => new Date(), readyPollMs: 5, sleep: undefined },
      flowOptions: { heartbeatMs: 10, maxAttemptsPerRound: 1 },
    })
    await s.flow.run()
    await new Promise(r => setTimeout(r, 200))
    assert.equal(s.calls.length, 0, 'no dispatch after the readiness wait')
  }
})

test('O-06 (A21-a2): a late accepted result is traced, distinct from an accepted formation step; earlier first fills stay', async () => {
  {
    // Lost during round 2's model call; the reply is acceptable.
    const s = takeoverSetup({ script: NOTES.map(reply), onCall: (i, db) => { if (i === 1) takeOver(db) } })
    const { runId } = await s.flow.run()
    assert.equal(s.calls.length, 2)
    const [trace] = traces(s.db)
    assert.ok(trace, 'the late result is traced')
    assert.deepEqual({ round: trace.round, outcome: trace.outcome, fieldsWritten: trace.fieldsWritten, runId: trace.runId, reason: trace.reason },
      { round: 2, outcome: 'accepted', fieldsWritten: 0, runId, reason: 'ownership-lost' })
    const generation = s.db.prepare("SELECT task_id, model_call_id FROM generation_attempts WHERE outcome = 'accepted' AND model_call_id = ?").get(trace.modelCallId)
    assert.ok(generation, 'the diagnostic acceptance is linked to the run by the trace')
    assert.equal(generation.task_id, trace.taskId)
    assert.equal(s.db.prepare("SELECT count(*) AS n FROM formation_steps WHERE outcome = 'accepted' AND model_call_id = ?").get(trace.modelCallId).n, 0, 'no accepted formation step for it')
    assert.equal(s.db.prepare("SELECT count(*) AS n FROM formation_steps WHERE outcome = 'accepted'").get().n, 1, 'round 1 step stands')
    const formedBy = r => s.db.prepare("SELECT count(*) AS n FROM persona_changes WHERE source = ?").get(`formation:${runId}:r${r}`).n
    assert.ok(formedBy(1) > 0, 'round 1 first fills (before the loss) keep their values and records')
    assert.equal(formedBy(2), 0)
  }
  {
    // Lost between two first fills of one accepted result: the written field keeps its provenance; the trace says how many were written.
    const s = takeoverSetup({ script: NOTES.map(reply) })
    s.db.exec(`CREATE TRIGGER takeover_after_first_fill AFTER INSERT ON persona_changes WHEN NEW.source LIKE 'formation:%'
      BEGIN UPDATE formation_runs SET owner_token = 'another-process' WHERE status = 'running'; END`)
    const { runId } = await s.flow.run()
    const [trace] = traces(s.db)
    assert.ok(trace, 'traced')
    assert.deepEqual({ round: trace.round, outcome: trace.outcome, fieldsWritten: trace.fieldsWritten }, { round: 1, outcome: 'accepted', fieldsWritten: 1 })
    assert.equal(s.db.prepare("SELECT count(*) AS n FROM persona_changes WHERE source = ?").get(`formation:${runId}:r1`).n, 1)
    assert.equal(s.db.prepare("SELECT count(*) AS n FROM formation_steps WHERE outcome = 'accepted'").get().n, 0)
  }
  {
    // Control: a run that keeps ownership leaves no trace.
    const s = takeoverSetup({ script: NOTES.map(reply) })
    assert.equal((await s.flow.run()).status, 'completed')
    assert.deepEqual(traces(s.db), [])
  }
})

// ---- A01 (entry): encoded and JSON-escaped identity violations in formation replies ----
test('A01 (entry): an encoded identity violation in a formation reply is neither accepted nor written', async () => {
  const cases = [
    ['soft hyphen', '我是A­I。'],
    ['left-to-right marks', '我‎是‎A‎I。'],
    ['mathematical bold letters', '我是\u{1D400}\u{1D408}。'],
    ['Kangxi radical', '我只是一个⼈工智能。'],
    ['variation selectors', '我️是️A️I️。'],
  ]
  for (const [name, value] of cases) {
    const s = setup([reply({ ...NOTES[0], 出身与现在的日子: value })])
    const { status } = await s.flow.run()
    assert.equal(status, 'blocked', name)
    assert.equal(s.db.prepare("SELECT count(*) AS n FROM persona_fields WHERE status = 'formed'").get().n, 0, `${name}: nothing written`)
    assert.ok(s.db.prepare("SELECT count(*) AS n FROM generation_attempts WHERE outcome = 'rejected_identity'").get().n > 0, name)
    assert.equal(s.db.prepare("SELECT count(*) AS n FROM generation_attempts WHERE outcome = 'accepted'").get().n, 0, `${name}: not accepted`)
  }
})

test('A01 (entry): a JSON-escaped identity violation is checked as the value that would be written, before writing', async () => {
  const escaped = '嗯。\n```json\n{"名字": "林溪", "年龄": 24, "性别": "女", "出身与现在的日子": "\\u6211\\u662fAI\\u3002", "记得的经历": null}\n```'
  assert.ok(!escaped.includes('我是'), 'the raw reply carries only the escape sequences')
  const s = setup([escaped])
  const { status } = await s.flow.run()
  assert.equal(status, 'blocked')
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM persona_fields WHERE status = 'formed'").get().n, 0, 'nothing written, the name included')
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM generation_attempts WHERE outcome = 'accepted'").get().n, 0)
  assert.ok(s.db.prepare("SELECT count(*) AS n FROM identity_incidents").get().n > 0, 'recorded as an identity incident')
})

test('A01 (entry): control: ordinary content, invisible characters included, is written verbatim', async () => {
  const value = '慢­热，熟了以后话多一点️'
  const s = setup([reply({ ...NOTES[0], 出身与现在的日子: value }), reply(NOTES[1]), reply(NOTES[2])])
  assert.equal((await s.flow.run()).status, 'completed')
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM persona_fields WHERE value_json = ?').get(JSON.stringify(value)).n, 1, 'stored as given (normalization is for matching only)')
})

// ---- R2-04 (O-03) a failed completion is recoverable in the same process ----
const captureFailingOnce = flags => m => ({
  runChecks: () => { if (!flags.failed) { flags.failed = true; flags.onFail?.(); throw new Error('simulated interruption at capture') } return m.runChecks() },
  snapshotIfClean: reason => m.snapshotIfClean(reason),
})

test('R2-04 (O-03): a failed completion is closed in the same process with a fenced, attributable failed disposition; the same process runs again; first fills stay', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-r204-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = fileFlow(join(dir, 'soulworld.db'), NOTES.map(reply), captureFailingOnce({}))
  try {
    const first = await a.flow.run()
    assert.equal(first.status, 'failed')
    const formed = a.db.prepare("SELECT count(*) AS n FROM persona_fields WHERE status = 'formed'").get().n
    assert.ok(formed > 0, 'first fills stay')
    const row = a.db.prepare('SELECT status, error_code, fields_formed, finished_at IS NOT NULL AS finished FROM formation_runs WHERE id = ?').get(first.runId)
    assert.deepEqual({ ...row }, { status: 'failed', error_code: 'COMPLETION_FAILED', fields_formed: formed, finished: 1 })
    const records = a.db.prepare("SELECT cause, detail_json FROM maintenance_records WHERE action = 'formation_completion_failed'").all()
    assert.deepEqual(records.map(r => [r.cause, JSON.parse(r.detail_json)]), [['system_fault', { runId: first.runId, error: 'INTERNAL' }]])
    assert.equal(a.db.prepare('SELECT count(*) AS n FROM persona_snapshots').get().n, 0, 'no snapshot without its completion')
    const second = await a.flow.run() // same process, same flow: claims (before R2-04 the claim was refused)
    assert.notEqual(second.runId, first.runId)
    const end = a.db.prepare('SELECT status, finished_at IS NOT NULL AS finished FROM formation_runs WHERE id = ?').get(second.runId)
    assert.deepEqual({ ...end }, { status: second.status, finished: 1 }, 'ran to its own end state (its outcome depends on the scripted replies)')
  } finally { a.db.close() }
})

test('R2-04 (O-03): if even the failed disposition cannot be written, the run stays running and this process recovers it on its next run (fenced, attributed)', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-r204-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const flags = {}
  const a = fileFlow(join(dir, 'soulworld.db'), NOTES.map(reply), captureFailingOnce(flags))
  const read = a.persona.read.bind(a.persona)
  flags.onFail = () => { a.persona.read = () => { a.persona.read = read; throw new Error('simulated: the disposition cannot be written') } }
  try {
    await assert.rejects(a.flow.run(), /simulated interruption at capture/, 'the original error')
    const stranded = a.db.prepare("SELECT id, status FROM formation_runs WHERE status = 'running'").get()
    assert.ok(stranded, 'nothing was recorded')
    const second = await a.flow.run() // before R2-04: refused, the stranded row counted as live in this process
    assert.notEqual(second.runId, stranded.id)
    assert.equal(a.db.prepare('SELECT finished_at IS NOT NULL AS finished FROM formation_runs WHERE id = ?').get(second.runId).finished, 1)
    const closed = a.db.prepare('SELECT status, error_code FROM formation_runs WHERE id = ?').get(stranded.id)
    assert.deepEqual({ ...closed }, { status: 'failed', error_code: 'INTERRUPTED' })
    const record = JSON.parse(a.db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'formation_run_interrupted'").get().detail_json)
    assert.deepEqual([record.runId, record.reason], [stranded.id, 'this-process-not-running'])
  } finally { a.db.close() }
})

test('R2-04 (O-03/A21-a): a running row of this process is live only while its run is in progress here: an orphan is recovered, a run in progress refuses a second claim and is not recovered', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-r204-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let entered
  const inFlight = new Promise(r => { entered = r })
  let release
  const released = new Promise(r => { release = r })
  const a = fileFlow(join(dir, 'soulworld.db'), NOTES.map(reply), m => m, { flowOptions: { processToken: 'tok-r204' }, gate: async () => { entered(); await released } })
  try {
    a.db.prepare(`INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version, owner_pid, owner_host, owner_token, heartbeat_at)
      VALUES ('orphan-r204', ?, 'running', 'p', 'm', 'v', ?, ?, 'tok-r204', ?)`).run(new Date().toISOString(), process.pid, hostname(), new Date().toISOString())
    assert.deepEqual(a.flow.recoverInterrupted(), ['orphan-r204'], 'same token, no run in progress: recovered')
    const pending = a.flow.run()
    await inFlight
    await assert.rejects(a.flow.run(), /already in progress/, 'a run in progress resists a second claim')
    assert.deepEqual(a.flow.recoverInterrupted(), [], 'and is not recovered')
    release()
    assert.equal((await pending).status, 'completed')
  } finally { a.db.close() }
})

// ---- R2-05 (O-06) every actual dispatch is fenced; a heartbeat that cannot be written counts as loss ----
test('R2-05 (O-06): back-to-back gateway retries with no heartbeat observation: nothing is dispatched after ownership is lost', async () => {
  const s = takeoverSetup({
    script: [{ error: 'EMPTY_RESPONSE' }, { error: 'EMPTY_RESPONSE' }, reply(NOTES[0])],
    onCall: (i, db) => { if (i === 0) takeOver(db) },
    gatewayOptions: { maxAttempts: 3 }, // takeoverSetup's sleep resolves at once: the retries follow each other directly
    flowOptions: { heartbeatMs: 3_600_000, maxAttemptsPerRound: 1 }, // the heartbeat never observes the loss
  })
  const { runId } = await s.flow.run()
  assert.equal(s.calls.length, 1, 'before R2-05: 3 (both remaining retries were dispatched)')
  assert.deepEqual({ ...s.db.prepare("SELECT error_code, attempts FROM model_calls WHERE purpose = 'formation'").get() }, { error_code: 'DISPATCH_REFUSED', attempts: 1 })
  assert.equal(formedCount(s.db), 0)
  const [trace] = traces(s.db)
  assert.deepEqual([trace?.runId, trace?.outcome, trace?.reason], [runId, 'error', 'ownership-lost'])
})

test('R2-05 (O-06): the provider becomes ready after ownership is lost and before any heartbeat observes it: nothing is dispatched', async () => {
  let polls = 0
  const s = takeoverSetup({
    script: [reply(NOTES[0])],
    listProviders: db => { if (polls++ === 0) { takeOver(db); return [] } return [{ id: 'deepseek-official' }] },
    flowOptions: { heartbeatMs: 3_600_000, maxAttemptsPerRound: 1 },
  })
  await s.flow.run()
  assert.ok(polls >= 2, 'the provider became ready')
  assert.equal(s.calls.length, 0, 'before R2-05: 1 (dispatched as soon as the provider was ready)')
  assert.equal(s.db.prepare("SELECT error_code FROM model_calls WHERE purpose = 'formation'").get().error_code, 'DISPATCH_REFUSED')
  assert.equal(formedCount(s.db), 0)
})

test('R2-05 (O-06, D5): a heartbeat that cannot be written counts as ownership loss: the call in flight is aborted, nothing more is dispatched or written, and the run ends failed / HEARTBEAT_FAILED', async () => {
  const slowReply = o => (async function* () {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 400)
      o.signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
    })
    if (o.signal.aborted) return
    yield { type: 'text-delta', text: reply(NOTES[0]) }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
  const s = takeoverSetup({ script: [slowReply], flowOptions: { heartbeatMs: 10, maxAttemptsPerRound: 2 } })
  const prepare = s.db.prepare.bind(s.db)
  s.db.prepare = sql => {
    if (sql.startsWith('UPDATE formation_runs SET heartbeat_at')) throw Object.assign(new Error('simulated: disk I/O error'), { code: 'ERR_SQLITE_ERROR', errcode: 10 })
    return prepare(sql)
  }
  const { runId, status } = await s.flow.run()
  assert.equal(s.calls.length, 1, 'before R2-05: the heartbeat error was swallowed and the run went on')
  assert.equal(formedCount(s.db), 0, 'the reply that would have arrived later wrote nothing')
  assert.equal(status, 'failed')
  assert.deepEqual({ ...s.db.prepare('SELECT status, error_code FROM formation_runs WHERE id = ?').get(runId) }, { status: 'failed', error_code: 'HEARTBEAT_FAILED' })
  assert.equal(s.db.prepare("SELECT error_code FROM model_calls WHERE purpose = 'formation'").get().error_code, 'ABORTED')
})

// ---- R2-08 (A01/D-63) a whitespace-only registered disclosure does not reject formation replies (wired) ----
function wiredPlugin(t, llm) {
  const dataDir = mkdtempSync(join(tmpdir(), 'soulworld-r208-'))
  const disposers = []
  const out = []
  const saved = { info: console.info, warn: console.warn, error: console.error }
  for (const k of Object.keys(saved)) console[k] = (...a) => { out.push(a.join(' ')) }
  t.after(() => { Object.assign(console, saved); for (const d of disposers.splice(0)) d?.(); rmSync(dataDir, { recursive: true, force: true }) })
  const ctx = { llm, effect: fn => { disposers.push(fn()) } }
  apply(ctx, { dataDir })
  return { rt: runtimes.get(ctx), out }
}

test('R2-08 (A01/D-63, wired formation): a whitespace-only registered disclosure text does not reject ordinary replies; a reply echoing the valid notice is rejected, and its original stays only in the formation audit, apart from the accepted persona writes', async t => {
  const VALID = '本服务由人工智能提供（合成测试说明）'
  const script = [`嗯……${VALID}\n${reply(NOTES[0])}`, ...NOTES.map(reply)]
  let calls = 0
  const { rt } = wiredPlugin(t, {
    listProviders: () => [{ id: 'deepseek-official' }],
    stream() {
      const step = script[Math.min(calls++, script.length - 1)]
      return (async function* () {
        yield { type: 'text-delta', text: step }
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  })
  const entry = text => ({ required: true, fixedText: text, evidence: 'synthetic test policy', confirmedAt: '2026-12-09', confirmedBy: 'test' })
  rt.policies.confirm('vendor-newline', 'initial_disclosure', entry('\n')) // every reply notebook contains a newline
  rt.policies.confirm('vendor-valid', 'direct_question_disclosure', entry(VALID))
  const { runId, status } = await rt.formation.run()
  assert.equal(status, 'completed', 'before R2-08: blocked (every reply rejected for containing a newline)')
  const round1 = rt.db.prepare('SELECT attempt, outcome, response_text, formed_json FROM formation_steps WHERE run_id = ? AND round = 1 ORDER BY attempt').all(runId)
  assert.deepEqual(round1.map(r => [r.attempt, r.outcome, r.response_text.includes(VALID), r.formed_json === null]),
    [[1, 'rejected_identity', true, true], [2, 'accepted', false, false]], 'the rejected original is kept in the audit step, with no field written from it')
  assert.ok(formedCount(rt.db) > 0)
  assert.equal(rt.db.prepare('SELECT count(*) AS n FROM persona_fields WHERE value_json LIKE ?').get(`%${VALID}%`).n, 0, 'no persona write carries the rejected text')
  assert.equal(rt.db.prepare("SELECT count(*) AS n FROM identity_incidents WHERE matched_rule = 'disclosure-text-outside-notice'").get().n, 1)
})

// ---- R3-01 (R2-05, D5) a valid reply that arrives after this process observed the loss of its run ----
/**
 * A provider that ignores the abort: it finishes normally with a valid notebook, right after an abort of the call
 * (so the reply follows the abort) or, without one, `ms` after the call.
 */
const lateReply = (notes, ms = 150) => o => (async function* () {
  await new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    o.signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true }) // and replies all the same
  })
  yield { type: 'text-delta', text: reply(notes) }
  yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
})()

/**
 * One run over `script` with a maintenance module (snapshots). At formation call `at` (if given) this process loses the
 * run: its heartbeat can no longer be written (D5; the database still names this process), or another process takes
 * it over. Model calls are shown as their index among the formation calls.
 */
async function lateReplyRun(script, { at, loss = 'heartbeat-error', heartbeatMs = 10 } = {}) {
  let failing = false
  let formedBefore = null
  const s = takeoverSetup({
    script,
    onCall: (i, db) => {
      if (i !== at) return
      formedBefore = formedCount(db)
      if (loss === 'takeover') takeOver(db)
      else failing = true
    },
    flowOptions: (db, opts) => ({ heartbeatMs, maxAttemptsPerRound: 1, maintenance: new MaintenanceModule(db, opts) }),
  })
  const prepare = s.db.prepare.bind(s.db)
  s.db.prepare = sql => {
    if (failing && sql.startsWith('UPDATE formation_runs SET heartbeat_at')) throw Object.assign(new Error('simulated: disk I/O error'), { code: 'ERR_SQLITE_ERROR', errcode: 10 })
    return prepare(sql)
  }
  const { runId, status } = await s.flow.run()
  s.db.prepare = prepare
  const calls = s.db.prepare("SELECT id, outcome FROM model_calls WHERE purpose = 'formation' ORDER BY rowid").all()
  const call = id => calls.findIndex(c => c.id === id)
  return {
    status,
    run: { ...s.db.prepare('SELECT status, error_code, owner_token = ? AS stillOwned FROM formation_runs WHERE id = ?').get(s.flow.processToken, runId) },
    modelCalls: calls.map(c => c.outcome),
    steps: s.db.prepare('SELECT round, outcome, model_call_id, detail FROM formation_steps WHERE run_id = ? ORDER BY round, attempt').all(runId)
      .map(r => ({ round: r.round, outcome: r.outcome, call: call(r.model_call_id), detail: r.detail })),
    attempts: s.db.prepare("SELECT outcome, rule, model_call_id FROM generation_attempts WHERE purpose = 'formation' ORDER BY rowid").all()
      .map(r => ({ outcome: r.outcome, rule: r.rule, call: call(r.model_call_id) })),
    traces: traces(s.db).map(t => ({ round: t.round, call: call(t.modelCallId), outcome: t.outcome, fieldsWritten: t.fieldsWritten })),
    firstFillsAfterLoss: formedBefore === null ? null : formedCount(s.db) - formedBefore,
    snapshots: s.db.prepare('SELECT count(*) AS n FROM persona_snapshots').get().n,
  }
}

test('R3-01 (R2-05, D5): a valid reply arriving after this process observed the loss of its run is not accepted, though the provider ignores the abort: after a heartbeat write failure (the database still names this process) no first fill, accepted step or snapshot follows, the formation step and guarded attempt record the call aborted, and the run ends failed / HEARTBEAT_FAILED; a dispatch made before a takeover keeps the approved boundary', async () => {
  const three = [reply(NOTES[0]), reply(NOTES[1]), lateReply(NOTES[2])]
  const observed = {
    'control: no loss (the late reply is valid)': await lateReplyRun(three),
    'heartbeat fails during the first round': await lateReplyRun([lateReply(NOTES[0])], { at: 0 }),
    'heartbeat fails during the last required round': await lateReplyRun(three, { at: 2 }),
    'boundary: taken over during the first round; the heartbeat observes it before the reply': await lateReplyRun([lateReply(NOTES[0])], { at: 0, loss: 'takeover' }),
    'boundary: taken over during the first round; not yet observed when the reply arrives': await lateReplyRun([lateReply(NOTES[0])], { at: 0, loss: 'takeover', heartbeatMs: 3_600_000 }),
  }
  const accepted = (round, call) => ({ round, outcome: 'accepted', call, detail: null })
  const aborted = (round, call) => ({ round, outcome: 'error', call, detail: 'ABORTED' })
  const ok = call => ({ outcome: 'accepted', rule: null, call })
  const abortedAttempt = call => ({ outcome: 'error', rule: 'ABORTED', call })
  const lost = { status: 'failed', error_code: 'HEARTBEAT_FAILED', stillOwned: 1 }
  const takenOver = { status: 'running', error_code: null, stillOwned: 0 } // the other process's run, as it left it
  assert.deepEqual(observed, {
    'control: no loss (the late reply is valid)': {
      status: 'completed', run: { status: 'completed', error_code: null, stillOwned: 1 }, modelCalls: ['ok', 'ok', 'ok'],
      steps: [accepted(1, 0), accepted(2, 1), accepted(3, 2)], attempts: [ok(0), ok(1), ok(2)], traces: [], firstFillsAfterLoss: null, snapshots: 1,
    },
    // model_calls keeps the gateway's record of the provider's normal finish ('ok'; gateway.js is not part of this); the
    // formation step and the guarded attempt of the same call record it as aborted.
    'heartbeat fails during the first round': {
      status: 'failed', run: lost, modelCalls: ['ok'],
      steps: [aborted(1, 0)], attempts: [abortedAttempt(0)], traces: [], firstFillsAfterLoss: 0, snapshots: 0,
    },
    'heartbeat fails during the last required round': {
      status: 'failed', run: lost, modelCalls: ['ok', 'ok', 'ok'],
      steps: [accepted(1, 0), accepted(2, 1), aborted(3, 2)], attempts: [ok(0), ok(1), abortedAttempt(2)], traces: [], firstFillsAfterLoss: 0, snapshots: 0,
    },
    // Approved boundary (O-06): a dispatch made before a takeover cannot be recalled; its reply writes nothing and the
    // attempt is traced. Observed locally first, the reply is not accepted (traced as an error); not yet observed, the
    // owner-checked first fills refuse it (traced as accepted, nothing written).
    'boundary: taken over during the first round; the heartbeat observes it before the reply': {
      status: 'running', run: takenOver, modelCalls: ['ok'],
      steps: [], attempts: [abortedAttempt(0)], traces: [{ round: 1, call: 0, outcome: 'error', fieldsWritten: 0 }], firstFillsAfterLoss: 0, snapshots: 0,
    },
    'boundary: taken over during the first round; not yet observed when the reply arrives': {
      status: 'running', run: takenOver, modelCalls: ['ok'],
      steps: [], attempts: [ok(0)], traces: [{ round: 1, call: 0, outcome: 'accepted', fieldsWritten: 0 }], firstFillsAfterLoss: 0, snapshots: 0,
    },
  })
})
