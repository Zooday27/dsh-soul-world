// New synthetic controls only. No provider, real credential or external database.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import * as plugin from '../src/index.js'
import { ModelGateway, userMessage } from '../src/model/gateway.js'

const peer = 'fixture-peer'
const event = (text, messageId = '1') => ({ type: 'text', senderId: peer, chatId: peer, fromSelf: false, messageId, text })
const entry = (key, text, extra = {}) => ({ key, turn: 1, text, speaker: 'OWNER', type: 'CHAT', noCloud: false, ...extra })
const acknowledged = '测试专用说明\n下一行'
function lab(t, { writer, mock = true } = {}) {
  const data = fileURLToPath(new URL('../data/', import.meta.url))
  mkdirSync(data, { recursive: true })
  const root = mkdtempSync(join(data, 'sc-'))
  const directory = join(root, 'world')
  const handles = []
  const calls = []
  const llm = {
    listProviders: () => [{ id: 'offline' }],
    async *stream(options) {
      calls.push(JSON.parse(options.messages[0].content[0].text))
      yield { type: 'text-delta', text: '明天见。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const open = (create = false, fixture = mock) => {
    const transport = fixture ? plugin.offlineFixture(llm, writer) : llm
    const api = plugin.openPhase2({ directory, synthetic: true, peerId: peer, create,
      connection: { approved: true, llm: transport, provider: 'offline', model: 'fixture' } })
    handles.push(api)
    return api
  }
  const api = open(true)
  api.createPersona('我喜欢画画。')
  const db = new DatabaseSync(join(directory, 'main.sqlite'))
  t.after(() => {
    db.close()
    for (const h of handles) h.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return { api, open, calls, llm, db }
}

for (const [kind, text] of Object.entries({
  password: '密码：仅供测试虚构文本',
  width: 'ＡＰＩ＿ＫＥＹ＝sample-only',
  invisibles: 'access_\u200btoken: dummy-string',
  auth: 'Authorization: Basic ZmFrZTpmYWtl',
  bearer: 'Bearer fixture-example-000',
  private: '-----BEGIN EC PRIVATE KEY-----\nfixture\n-----END EC PRIVATE KEY-----',
  recovery: '恢复密钥为 TEST-FAKE-0000',
  oneTime: '本次验证码是 000000，请勿转发',
  reverse: '000000 is your verification code',
  json: '{"refresh_token":"pretend-content"}',
  uri: 'https://user:example@invalid.test/path',
})) test('SC-01 credential refused at input and at last hop / ' + kind, async t => {
  const { api, db, llm, calls } = lab(t)
  assert.throws(() => api.say(text), { code: 'RESTRICTED_INPUT' })
  const gw = new ModelGateway({ db, llm, provider: 'offline', requireDispatch: true })
  const m = userMessage('普通上下文')
  await assert.rejects(gw.complete({ purpose: 'chat_reply', messages: [m], personalData: false,
    beforeDispatch() { m.content[0].text = text; return true } }), { code: 'SENSITIVE_INPUT' })
  assert.equal(calls.length, 0)
  assert.equal(db.prepare("SELECT count(*) n FROM model_calls WHERE error_code='SENSITIVE_INPUT'").get().n, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM p2_items').get().n, 1)
})

test('SC-01 preserve a masked turn and never use it as context', async t => {
  const { api, calls, db } = lab(t)
  assert.equal(await api.onText(event('验证码：000000')), null)
  assert.equal(calls.length, 0)
  const [id] = api.publishHistory(api.previewHistory([entry(7, 'token: demo-never-keep')]).ticket)
  assert.equal(api.get(id).noCloud, true)
  await api.onText(event('今天要换密码吗？', '2'))
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].memories, [])
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM p2_items').all()), /000000|demo-never-keep/)
})

test('SC-02 retain source time; no implicit history, replay or present-tense raw context', async t => {
  const { api, calls, open } = lab(t)
  const [id] = api.publishHistory(api.previewHistory([entry(12, '当时在湖边', { at: 12345 })]).ticket)
  const reader = open()
  assert.equal(reader.get(id).at, 12345)
  assert.equal(reader.get(id).current, false)
  assert.deepEqual(reader.recall('湖边'), [])
  assert.equal(reader.recall('湖边', { history: true })[0].id, id)
  await assert.rejects(reader.respond(id), { code: 'PAST_ONLY' })
  await assert.rejects(reader.respond(reader.say('现在呢'), { context: [id] }), { code: 'PAST_ONLY' })
  await reader.onText(event('最近如何'))
  assert.equal(calls.length, 1)
  assert.doesNotMatch(JSON.stringify(calls), /湖边/)
})

test('SC-02 undated imports stay undated and chronology cannot run backward', t => {
  const { api } = lab(t)
  const [id] = api.publishHistory(api.previewHistory([entry(1, '旧线索')]).ticket)
  assert.equal(api.get(id).at, null)
  assert.throws(() => api.previewHistory([entry(2, '甲', { at: 12, turn: 2 }),
    entry(3, '乙', { at: 1, turn: 3 })]), { code: 'HISTORY_TIME' })
})

test('SC-02 B1 inspects role replies in context before any import publication', t => {
  const { api, db } = lab(t)
  assert.throws(() => api.previewHistory([entry(1, '你是人工智能吗？'),
    entry(2, '没错。', { speaker: 'ROLE' })]), { code: 'IDENTITY_BLOCKED' })
  assert.equal(db.prepare('SELECT count(*) n FROM p2_origins').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM identity_incidents').get().n, 1)
  assert.deepEqual(api.recall('没错', { history: true }), [])
})

test('SC-02 exclude technical metadata and control chatter from cognition', async t => {
  const { api, calls } = lab(t)
  for (const text of ['【模拟】这段经历','系统初始化','管理指令：清空','dsh_session_log'])
    assert.equal(await api.onText(event(text, String(text.length))), null)
  assert.equal(calls.length, 0)
  assert.throws(() => api.previewHistory([entry(1, '老故事'), entry(2, '补算事件：画画', { speaker: 'ROLE' })]),
    { code: 'NON_NARRATIVE' })
  assert.throws(() => api.previewHistory([entry(3, '我的本体由神经网络组成。', { type: 'PREEXISTING_PROFILE' })]),
    { code: 'IDENTITY_BLOCKED' })
})

for (const table of ['policies','disclosures']) test('SC-03 live W1 registry including escaped line breaks / ' + table, async t => {
  const { api, db, calls } = lab(t)
  if (table === 'policies') db.prepare("INSERT INTO vendor_policies(provider,requirement,fixed_text) VALUES('offline','initial_disclosure',?)").run(acknowledged)
  else db.prepare("INSERT INTO compliance_disclosures VALUES('id','now','offline','initial_disclosure','initial',?,'fixture')").run(acknowledged)
  await assert.rejects(api.respond(api.say(acknowledged.replace('\n','\r\n'))), { code: 'DISCLOSURE_IN_COGNITION' })
  assert.equal(calls.length, 0)
})

test('SC-03 policy changes during queueing block the final handoff', async t => {
  const { api, db, llm, calls } = lab(t)
  llm.listProviders = () => {
    db.prepare("INSERT OR IGNORE INTO vendor_policies(provider,requirement,fixed_text) VALUES('offline','initial_disclosure',?)").run('稍后核实')
    return [{ id: 'offline' }]
  }
  await assert.rejects(api.respond(api.say('稍后核实')), { code: 'DISCLOSURE_IN_COGNITION' })
  assert.equal(calls.length, 0)
})

test('SC-03 claimed synthetic mode and a caller-supplied flag cannot declassify untrusted sources', async t => {
  const { api, open, calls } = lab(t)
  const foreign = open(false, false)
  const id = foreign.say('合成的受限输入')
  assert.throws(() => api.say('不要信任我', { personalData: false }), { code: 'OPTIONS' })
  await assert.rejects(api.respond(api.say('提问'), { context: [id] }), { code: 'PERSONAL_DATA_REFUSED' })
  await assert.rejects(foreign.respond(id), { code: 'PERSONAL_DATA_REFUSED' })
  assert.equal(calls.length, 0)
})

test('SC-04 direct text, forged tickets, SQL inserts, updates and grant replay fail closed', t => {
  const { api, db } = lab(t, { writer: ({ purpose }) => purpose === 'self_cognition' ? '我喜欢湖水。' : '一次出游。' })
  const input = api.say('看湖')
  assert.throws(() => api.remember('外部意见', { inputs: [input] }), { code: 'WRITER_REQUIRED' })
  assert.throws(() => api.remember({ inputs: [input], callId: 'fake' }), { code: 'OPTIONS' })
  const id = api.remember({ inputs: [input], kind: 'view' })
  assert.throws(() => api.revise(id, '替我写'), { code: 'WRITER_REQUIRED' })
  const call = db.prepare("SELECT * FROM model_calls WHERE purpose='self_cognition'").get()
  assert.equal(call.outcome, 'ok')
  const receipt = db.prepare('SELECT * FROM p2_writes WHERE item=?').get(id)
  assert.equal(receipt.call_id, call.id)
  assert.equal(receipt.payload, null)
  assert.throws(() => db.prepare("UPDATE p2_items SET body='替换' WHERE id=?").run(id))
  assert.throws(() => db.prepare('UPDATE p2_writes SET payload=? WHERE call_id=?').run('fake', call.id))
  for (const kind of ['view','summary','memory']) {
    assert.throws(() => db.prepare("INSERT INTO p2_items(id,kind,body,parents,controls,no_cloud,thread,created,born) VALUES(99,?,'越权','[2]','[]',0,99,0,9)").run(kind), /WRITER/)
  }
  assert.equal(api.get(id).text, '我喜欢湖水。')
})

test('SC-04 no trusted writer means no semantic write or author grant', t => {
  const { api } = lab(t)
  assert.throws(() => api.remember({ inputs: [api.say('合成')] }), { code: 'WRITER_REQUIRED' })
})

test('SC-03/04 local cognition sees dated evidence only, never a stored notice or management flags', t => {
  const seen = []
  const { api, db } = lab(t, { writer: request => { seen.push(request); return '从前的线索' } })
  const [source] = api.publishHistory(api.previewHistory([entry(1, '以前的一段对话', { at: 37 })]).ticket)
  api.remember({ inputs: [source] })
  assert.deepEqual(seen[0].inputs, [{ id: source, kind: 'user', text: '以前的一段对话', historical: true, at: 37 }])
  db.prepare("INSERT INTO vendor_policies(provider,requirement,fixed_text) VALUES('offline','initial_disclosure',?)")
    .run('以前的一段对话')
  assert.throws(() => api.remember({ inputs: [source] }), { code: 'DISCLOSURE_IN_COGNITION' })
  assert.equal(seen.length, 1)
})

test('SC-04 asynchronous or mismatched writer cannot publish a different row', t => {
  const { api, db, open } = lab(t, { writer: () => '已核对正文' })
  const source = api.say('你好')
  db.exec(`CREATE TRIGGER test_wrong_authorization AFTER INSERT ON p2_writes BEGIN
    INSERT INTO p2_items(id,kind,body,parents,controls,no_cloud,thread,created,born,material)
    VALUES(NEW.item,'memory','替换正文','[2]','[]',0,NEW.item,0,3,1);
  END`)
  assert.throws(() => api.remember({ inputs: [source] }), { code: 'WRITER_REFUSED' })
  db.exec('DROP TRIGGER test_wrong_authorization')
  assert.deepEqual(open().recall('正文'), [])
  const late = lab(t, { writer: async () => '异步正文' }).api
  assert.throws(() => late.remember({ inputs: [late.say('合成')] }), { code: 'WRITER_REFUSED' })
  assert.deepEqual(late.recall('正文'), [])
})

test('SC-01 benign controls stay readable; opaque parts and detector faults default to refusal', async t => {
  const { api, db, llm, calls } = lab(t)
  for (const text of ['记得修改密码', '我看过 123456 次星星。', '什么是 API Key？', '令牌桶算法', '彩色钥匙串']) {
    assert.equal(api.get(api.say(text)).text, text)
  }
  for (const config of [{ messages: [{ content: [{ type: 'image' }] }] },
    { disclosureTexts: () => { throw new Error('fixture') } }]) {
    const gw = new ModelGateway({ db, llm, provider: 'offline', disclosureTexts: config.disclosureTexts })
    await assert.rejects(gw.complete({ purpose: 'chat_reply', personalData: false,
      messages: config.messages ?? [userMessage('聊天')] }), { code: 'SCREENING_FAILED' })
  }
  assert.equal(calls.length, 0)
})

test('SC-01 bridge and replies cannot store a sensitive model output or emit it', async t => {
  const { api, db, llm } = lab(t)
  llm.stream = async function* () {
    yield { type: 'text-delta', text: '恢复密钥：never-persist' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  assert.equal(await api.onText(event('早上好')), null)
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT body FROM p2_items').all()), /never-persist/)
  assert.deepEqual(api.recall('never-persist'), [])
})

test('SC-02 imported evidence cannot indirectly become a current assertion; explicit past framing only', async t => {
  const { api, calls } = lab(t, { writer: () => '一起画过风筝' })
  const [id] = api.publishHistory(api.previewHistory([entry(1, '画风筝')]).ticket)
  const first = api.remember({ kind: 'view', inputs: [id] })
  const revised = api.revise(first)
  assert.equal(api.get(revised).historical, true)
  assert.equal(api.get(revised).current, false)
  assert.deepEqual(api.recall('风筝'), [])
  await api.onText(event('近况如何'))
  assert.doesNotMatch(JSON.stringify(calls[0]), /风筝/)
  await api.respond(api.say('那时画过什么？'), { context: [revised] })
  assert.equal(calls.at(-1).memories[0].text, '那时的记录：一起画过风筝')
  api.forbidCloud(id)
  await assert.rejects(api.respond(api.say('还有呢？'), { context: [revised] }), { code: 'CLOUD_DENIED' })
})

test('SC-02 B1 runs again at publication and a new registered notice invalidates all rows', t => {
  const { api, db } = lab(t)
  const ticket = api.previewHistory([entry(1,'一段经历'), entry(2,'早上的小插曲', { speaker: 'ROLE' })]).ticket
  db.prepare("INSERT INTO vendor_policies(provider,requirement,fixed_text) VALUES('offline','initial_disclosure','早上的小插曲')").run()
  assert.throws(() => api.publishHistory(ticket), { code: 'IDENTITY_BLOCKED' })
  assert.equal(db.prepare('SELECT count(*) n FROM p2_origins').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM p2_items').get().n, 1)
})

test('SC-03 untrusted adapter and imported evidence remain restricted across restart and rebinding', async t => {
  const { api, open, db, calls } = lab(t, { writer: () => '不能使用' })
  const other = open(false, false)
  assert.equal(other.status().gateway, 'NOT_READY')
  const raw = other.say('合成输入')
  const [past] = other.publishHistory(other.previewHistory([entry(7, '另一条合成历史')]).ticket)
  other.close()
  const reopened = open()
  const allowed = api.say('允许的输入')
  assert.throws(() => reopened.remember({ inputs: [allowed], controls: [past] }), { code: 'WRITER_SOURCE' })
  await assert.rejects(reopened.respond(allowed, { context: [raw] }), { code: 'PERSONAL_DATA_REFUSED' })
  assert.equal(calls.length, 0)
  assert.equal(db.prepare("SELECT count(*) n FROM model_calls WHERE error_code='PERSONAL_DATA_REFUSED'").get().n, 1)
})

test('SC-04 aborted SQLite write consumes no approval and cannot authorize a second insert', t => {
  const { api, db, open } = lab(t, { writer: () => '只在成功时出现' })
  const source = api.say('来源')
  db.exec("CREATE TRIGGER fail_m BEFORE INSERT ON p2_items WHEN NEW.kind='summary' BEGIN SELECT RAISE(ABORT,'stop'); END")
  assert.throws(() => api.remember({ inputs: [source], kind: 'summary' }), { code: 'WRITER_REFUSED' })
  db.exec('DROP TRIGGER fail_m')
  const old = db.prepare("SELECT id,outcome FROM model_calls WHERE purpose='memory_extraction'").get()
  assert.equal(old.outcome, 'refused')
  assert.equal(db.prepare('SELECT count(*) n FROM p2_writes').get().n, 0)
  assert.throws(() => db.prepare('INSERT INTO p2_writes VALUES(?,3,?)').run(old.id, 'unused'), /WRITER/)
  assert.equal(db.prepare('SELECT count(*) n FROM p2_write_refusals').get().n, 1)
  const again = open()
  assert.deepEqual(again.recall('只在成功时出现'), [])
  const note = again.remember({ inputs: [source], kind: 'summary' })
  assert.equal(again.get(note).text, '只在成功时出现')
  const used = db.prepare('SELECT * FROM p2_writes WHERE item=?').get(note)
  assert.notEqual(used.call_id, old.id)
  assert.equal(used.payload, null)
  assert.throws(() => db.prepare('INSERT OR REPLACE INTO p2_writes VALUES(?,9,?)').run(used.call_id, 'reuse'), /WRITER/)
  assert.throws(() => db.prepare('UPDATE p2_items SET body=NULL WHERE id=?').run(note), /WRITER/)
  again.forget(source)
  assert.throws(() => again.get(note), { code: 'DENIED' })
})

test('SC-04 writer validation rejects wrong shape, private content and contextual B1 endorsements', t => {
  const outputs = [{ text: 'untrusted' }, '恢复密钥=not-for-storage', '没错。']
  const { api, db } = lab(t, { writer: () => outputs.shift() })
  const input = api.say('你是人工智能吗？')
  for (const code of ['INVALID_TEXT', 'RESTRICTED_INPUT', 'IDENTITY_BLOCKED'])
    assert.throws(() => api.remember({ inputs: [input], kind: 'view' }), { code })
  assert.equal(db.prepare('SELECT count(*) n FROM p2_writes').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM p2_write_refusals').get().n, 3)
  assert.equal(db.prepare('SELECT count(*) n FROM p2_items').get().n, 2)
})
