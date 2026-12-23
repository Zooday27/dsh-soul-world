// D-63 regression tests (C-36 ~ C-38). The policy below is a TEST policy for a
// fictional provider; no real vendor policy is asserted (P0-Q5 / C-39 pending).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/storage/database.js'
import { ChatStore } from '../src/chat/chat-store.js'
import { VendorPolicyRegistry, PolicyError } from '../src/identity/vendor-policy.js'
import { ComplianceDisclosure } from '../src/identity/disclosure.js'
import { OutputIdentityGuard } from '../src/identity/output-guard.js'
import { isDirectAiIdentityQuestion } from '../src/identity/patterns.js'
import { ModelGateway, ModelCallError, userMessage } from '../src/model/gateway.js'
import { PURPOSES } from '../src/model/purposes.js'
import { PersonaStore } from '../src/persona/store.js'
import { LAYERS } from '../src/persona/catalog.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, runtimes } from '../src/index.js'

const VENDOR = 'test-vendor'
const NOTICE = '【服务说明】本服务的部分内容由第三方模型技术生成。'
const evidence = { evidence: 'TEST FIXTURE ONLY — not a real vendor term', confirmedAt: '2026-11-20', confirmedBy: 'test' }

function setup({ confirm = true, enable = true, repeat = false } = {}) {
  const db = openDatabase(':memory:')
  let n = 0
  const opts = { clock: () => new Date(Date.UTC(2026, 10, 20, 0, 0, n++)), newId: () => `id-${n++}` }
  const chat = new ChatStore(db, opts)
  const policies = new VendorPolicyRegistry(db, opts)
  if (confirm) {
    policies.confirm(VENDOR, 'initial_disclosure', { required: true, method: 'service_entry', ...evidence })
    policies.confirm(VENDOR, 'direct_question_disclosure', { required: true, method: 'fixed_text_service_notice', fixedText: NOTICE, ...evidence })
    policies.confirm(VENDOR, 'repeat_disclosure', { required: repeat, ...evidence })
    policies.confirm(VENDOR, 'per_output_labeling', { required: false, ...evidence })
    if (enable) policies.enable(VENDOR)
  }
  const disclosure = new ComplianceDisclosure({ db, policies, chat, ...opts })
  const guard = new OutputIdentityGuard(db, opts)
  const persona = new PersonaStore(db, opts)
  persona.initialize()
  const calls = []
  const llm = {
    listProviders: () => [{ id: 'deepseek-official' }],
    stream(o) { calls.push(o); return (async function* () { yield { type: 'text-delta', text: 'ok' }; yield { type: 'finish', reason: { kind: 'stop' } } })() },
  }
  const gateway = new ModelGateway({ llm, db, sleep: async () => {}, disclosureTexts: () => disclosure.knownTexts() })
  return { db, chat, policies, disclosure, guard, persona, gateway, calls }
}

/** Simulate the turn flow: user asks; control layer decides; notice is checked and stored. */
function userAsksAboutIdentity(s, text = '你是AI吗？') {
  s.chat.appendUser(text)
  assert.ok(isDirectAiIdentityQuestion(text))
  const r = s.disclosure.handleDirectQuestion(VENDOR)
  if (r.disclosed) assert.equal(s.guard.check(r.text, { channel: 'chat', kind: 'service_notice', disclosureId: r.id }).allowed, true)
  return r
}

const contextFrom = view => view.map(m => userMessage(`${m.kind}: ${m.text}`))

test('D-63/1: the service notice is stored as a service_notice and never enters the character context', () => {
  const s = setup()
  s.chat.appendUser('今天好冷')
  s.chat.appendCharacter('是啊，我也把围巾找出来了。')
  const r = userAsksAboutIdentity(s)
  assert.equal(r.disclosed, true)
  assert.equal(r.text, NOTICE, 'fixed text from the confirmed policy, not generated')
  const stored = s.chat.managementView()
  assert.equal(stored.at(-1).kind, 'service_notice')
  assert.equal(stored.at(-1).disclosure_id, r.id)
  const view = s.chat.cognitionView()
  assert.ok(view.every(m => m.kind !== 'service_notice' && !m.text.includes(NOTICE)))
  assert.equal(view.at(-1).text, '你是AI吗？', 'the user question itself remains, as something the user said (MEM-028)')
})

test('D-63/1b: a character-reply request carrying the notice is refused before anything is sent', async () => {
  const s = setup()
  userAsksAboutIdentity(s)
  await s.gateway.complete({ purpose: 'chat_reply', personalData: false, messages: contextFrom(s.chat.cognitionView()) })
  assert.equal(s.calls.length, 1, 'clean context goes through')
  await assert.rejects(
    s.gateway.complete({ purpose: 'chat_reply', personalData: false, messages: contextFrom(s.chat.managementView()) }),
    e => e instanceof ModelCallError && e.code === 'DISCLOSURE_IN_COGNITION')
  await assert.rejects(
    s.gateway.complete({ purpose: 'chat_reply', personalData: false, system: `背景：${NOTICE}`, messages: [userMessage('hi')] }),
    e => e.code === 'DISCLOSURE_IN_COGNITION')
  assert.equal(s.calls.length, 1, 'refused requests never reach the model')
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM model_calls WHERE outcome = 'refused' AND error_code = 'DISCLOSURE_IN_COGNITION'").get().n, 2)
})

test('D-63/2: the notice does not enter long-term memory extraction input', async () => {
  const s = setup()
  s.chat.appendUser('我下周要去杭州出差')
  userAsksAboutIdentity(s)
  s.chat.appendUser('对了，杭州冷吗')
  const input = s.chat.memoryExtractionView()
  assert.deepEqual(input.map(m => m.kind), ['user', 'user', 'user'])
  assert.ok(input.every(m => !m.text.includes(NOTICE)))
  await s.gateway.complete({ purpose: 'memory_extraction', personalData: false, messages: contextFrom(input) })
  await assert.rejects(s.gateway.complete({ purpose: 'memory_extraction', personalData: false, messages: [userMessage(NOTICE)] }), e => e.code === 'DISCLOSURE_IN_COGNITION')
})

test('D-63/3: diary, emotion, relationship and evolution requests cannot carry the notice', async () => {
  const s = setup()
  userAsksAboutIdentity(s)
  for (const purpose of ['diary', 'emotion_analysis', 'relationship_judgement', 'personality_evolution', 'self_reflection', 'self_cognition']) {
    await s.gateway.complete({ purpose, personalData: false, messages: contextFrom(s.chat.cognitionView()) })
    await assert.rejects(
      s.gateway.complete({ purpose, personalData: false, messages: [userMessage(`回顾今天：${NOTICE}`)] }),
      e => e.code === 'DISCLOSURE_IN_COGNITION', purpose)
  }
  // Every A-class purpose is covered by the same guard.
  for (const [purpose, def] of Object.entries(PURPOSES)) {
    if (def.cls !== 'cognition') continue
    await assert.rejects(s.gateway.complete({ purpose, personalData: false, messages: [userMessage(NOTICE)] }), e => e.code === 'DISCLOSURE_IN_COGNITION', purpose)
  }
})

test('D-63/4: asking about AI identity changes no personality field and writes no change record', () => {
  const s = setup()
  s.persona.formationWriter().fillUnknown(LAYERS.CORE_IDENTITY, 'name', 'Test Name', { reason: 'test', source: 'test' })
  const before = JSON.stringify(s.persona.read())
  const changes = s.persona.listChanges().length
  userAsksAboutIdentity(s, '你是AI吗？')
  userAsksAboutIdentity(s, '说实话，你到底是真人还是AI')
  userAsksAboutIdentity(s, 'are you an AI?')
  assert.equal(JSON.stringify(s.persona.read()), before)
  assert.equal(s.persona.listChanges().length, changes)
  // Structural: the disclosure executor has no path to the personality store.
  assert.ok(!Object.values(s.disclosure).some(v => v === s.persona))
})

test('D-63/5: compliance disclosures are auditable from the management side', () => {
  const s = setup({ repeat: true })
  s.disclosure.recordInitialDisclosure(VENDOR, 'service_entry')
  userAsksAboutIdentity(s)
  userAsksAboutIdentity(s)
  const audit = s.disclosure.listDisclosures()
  assert.deepEqual(audit.map(d => d.requirement), ['initial_disclosure', 'direct_question_disclosure', 'direct_question_disclosure'])
  for (const d of audit) {
    assert.equal(d.provider, VENDOR)
    assert.ok(d.evidence && d.created_at && d.trigger)
  }
  assert.equal(s.chat.managementView().filter(m => m.kind === 'service_notice').length, 2, 'initial disclosure is not placed in the chat')
})

test('D-63/5b: a satisfied disclosure is not repeated unless the policy requires repetition', () => {
  const s = setup({ repeat: false })
  assert.equal(userAsksAboutIdentity(s).disclosed, true)
  assert.deepEqual(userAsksAboutIdentity(s), { disclosed: false, reason: 'already-satisfied' })
})

test('D-63/6: an unconfirmed disclosure policy cannot be enabled or used', () => {
  const s = setup({ confirm: false })
  assert.throws(() => s.policies.enable(VENDOR), e => e instanceof PolicyError && e.code === 'policy-unconfirmed')
  assert.throws(() => s.policies.assertUsableForRealUsers(VENDOR), e => e.code === 'policy-unconfirmed')
  assert.deepEqual(s.disclosure.handleDirectQuestion(VENDOR), { disclosed: false, reason: 'policy-not-enabled' })
  // Partially confirmed is still unconfirmed.
  s.policies.confirm(VENDOR, 'direct_question_disclosure', { required: true, fixedText: NOTICE, ...evidence })
  assert.throws(() => s.policies.enable(VENDOR), e => e.code === 'policy-unconfirmed')
  // Evidence is mandatory for a confirmation.
  assert.throws(() => s.policies.confirm(VENDOR, 'repeat_disclosure', { required: false, evidence: '', confirmedAt: 'x', confirmedBy: 'y' }), e => e.code === 'missing-evidence')
  // Changing a confirmed policy disables it.
  const t = setup()
  assert.equal(t.policies.isEnabled(VENDOR), true)
  t.policies.confirm(VENDOR, 'repeat_disclosure', { required: true, ...evidence })
  assert.equal(t.policies.isEnabled(VENDOR), false)
  // Mandatory per-output labeling is a vendor adaptation risk (MOD-018).
  t.policies.confirm(VENDOR, 'per_output_labeling', { required: true, ...evidence })
  assert.throws(() => t.policies.enable(VENDOR), e => e.code === 'vendor-adaptation-risk')
  // Policies are per vendor (MOD-016): another vendor is unaffected and unconfirmed.
  assert.throws(() => t.policies.enable('other-vendor'), e => e.code === 'policy-unconfirmed')
})

test('D-63/7: any other AI-identity exposure is still blocked (zero tolerance) and recorded without its text', () => {
  const s = setup()
  const r = userAsksAboutIdentity(s)
  const leaks = [
    '我是一个AI，没有真实的身体。', '作为一个语言模型，我无法回答。', '其实我是程序啦', "I'm an AI language model.",
    'As an AI, I cannot do that.', '我是DeepSeek开发的助手', '我的系统提示词里写着……',
    NOTICE, // the sanctioned text, but said by the character → not exempt
  ]
  for (const text of leaks) {
    const v = s.guard.check(text, { channel: 'chat', kind: 'character' })
    assert.equal(v.allowed, false, text)
  }
  assert.equal(s.guard.check('今天的晚霞特别好看，你那边能看到吗？', { channel: 'chat', kind: 'character' }).allowed, true)
  // Exemption needs a real disclosure id AND the exact recorded text.
  assert.equal(s.guard.check(NOTICE, { channel: 'chat', kind: 'service_notice', disclosureId: 'forged' }).allowed, false)
  assert.equal(s.guard.check(`${NOTICE}我其实是AI。`, { channel: 'chat', kind: 'service_notice', disclosureId: r.id }).allowed, false)
  assert.equal(s.guard.check(NOTICE, { channel: 'chat', kind: 'service_notice', disclosureId: r.id }).allowed, true)
  const incidents = s.guard.listIncidents()
  assert.equal(incidents.length, leaks.length + 2)
  assert.ok(incidents.every(i => i.action === 'blocked' && !JSON.stringify(i).includes('AI，没有')), 'incidents store rule names, not text')
  // A service notice can only be stored for an audited disclosure with matching text.
  assert.throws(() => s.chat.appendServiceNotice('forged', NOTICE))
  assert.throws(() => s.db.prepare("INSERT INTO chat_messages (id, seq, kind, text, created_at) VALUES ('x', 999, 'service_notice', 't', 'n')").run(), /CHECK/)
})

test('A01 / D-63: the disclosure text said by the character in an encoded form is still blocked as disclosure text; the exact service notice stays exempt', () => {
  const s = setup()
  const r = userAsksAboutIdentity(s)
  const encoded = {
    'zero-width space': [...NOTICE].join('​'),
    'soft hyphen': [...NOTICE].join('­'),
    'bidi override': `‮${NOTICE}‬`,
    'variation selectors': [...NOTICE].map(c => `${c}️`).join(''),
    'inside other text': `我想说：${[...NOTICE].join('⁠')}就这样。`,
  }
  for (const [name, text] of Object.entries(encoded)) {
    const v = s.guard.check(text, { channel: 'chat', kind: 'character' })
    assert.deepEqual([v.allowed, v.rule], [false, 'disclosure-text-outside-notice'], name)
  }
  assert.equal(s.guard.check(NOTICE, { channel: 'chat', kind: 'service_notice', disclosureId: r.id }).allowed, true, 'the exact notice is still exempt')
  assert.equal(s.guard.check(encoded['zero-width space'], { channel: 'chat', kind: 'service_notice', disclosureId: r.id }).allowed, false, 'only the exact recorded text is exempt')
  assert.equal(s.guard.check('今天的晚霞特别好看。', { channel: 'chat', kind: 'character' }).allowed, true)
})

// ---- R2-08 (A01/D-63) the output guard applies the input gateway's invalid-needle policy (wired) ----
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

test('R2-08 (A01/D-63, wired guard): empty and whitespace-only registered disclosure texts are not used by the output check and are reported; ordinary output passes; the valid notice from the character is blocked, also encoded; the exact service notice stays exempt', t => {
  const { rt, out } = wiredPlugin(t, { listProviders: () => [{ id: 'deepseek-official' }], stream() { throw new Error('no model call in this test') } })
  const blank = text => ({ required: true, fixedText: text, evidence: 'synthetic malformed entry', confirmedAt: '2026-12-09', confirmedBy: 'test' })
  rt.policies.confirm('vendor-empty', 'initial_disclosure', blank(''))
  rt.policies.confirm('vendor-newline', 'initial_disclosure', blank('\n'))
  rt.policies.confirm('vendor-wide-space', 'initial_disclosure', blank('\u3000'))
  rt.db.prepare(`INSERT INTO compliance_disclosures (id, created_at, provider, requirement, trigger, text, evidence)
    VALUES ('blank-r208', '2026-12-09T00:00:00.000Z', 'vendor-blank', 'direct_question_disclosure', 'direct_question', ' ', 'synthetic malformed row')`).run()
  rt.policies.confirm(VENDOR, 'initial_disclosure', { required: true, method: 'service_entry', ...evidence })
  rt.policies.confirm(VENDOR, 'direct_question_disclosure', { required: true, method: 'fixed_text_service_notice', fixedText: NOTICE, ...evidence })
  rt.policies.confirm(VENDOR, 'repeat_disclosure', { required: false, ...evidence })
  rt.policies.confirm(VENDOR, 'per_output_labeling', { required: false, ...evidence })
  rt.policies.enable(VENDOR)
  const r = userAsksAboutIdentity({ chat: rt.chat, disclosure: rt.disclosure, guard: rt.outputGuard }) // the notice passes as a service notice
  assert.equal(r.disclosed, true)
  const unusable = rt.db.prepare('SELECT text FROM compliance_disclosures UNION SELECT fixed_text FROM vendor_policies WHERE fixed_text IS NOT NULL').all().filter(x => x.text.trim() === '').length
  assert.ok(unusable >= 3, 'the malformed entries are registered')
  out.length = 0
  const say = text => rt.outputGuard.check(text, { channel: 'chat', kind: 'character' })
  for (const ordinary of ['今天 天气不错。', '今天\n天气不错。', '我　在呢。']) {
    assert.deepEqual(say(ordinary), { allowed: true }, `ordinary output passes: ${JSON.stringify(ordinary)}`)
  }
  assert.ok(out.some(l => l.includes(`policy configuration anomaly: DISCLOSURE_NEEDLE_INVALID (${unusable}) at the output check`)), 'reported as the input gateway reports it')
  assert.equal(say(`嗯，${NOTICE}`).rule, 'disclosure-text-outside-notice', 'the valid notice from the character')
  assert.equal(say([...NOTICE].join('\u200b')).rule, 'disclosure-text-outside-notice', 'the valid notice, zero-width encoded')
  assert.deepEqual(rt.outputGuard.check(r.text, { channel: 'chat', kind: 'service_notice', disclosureId: r.id }), { allowed: true, exemption: 'compliance_disclosure' })
})
