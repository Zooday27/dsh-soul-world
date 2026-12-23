import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { lab, archive, message } from './fixtures/phase3-lab.mjs'
import { openPhase2, openPhase3, offlineFixture } from '../src/index.js'

function sqlLab(t) {
  // Node runs after hooks in registration order. Close the inspection
  // handle before the shared lab tears down its directory on Windows.
  let db
  t.after(() => db?.close())
  const f = lab(t)
  db = new DatabaseSync(join(f.directory, 'main.sqlite'))
  return { f, db }
}
const count = (db, table) => db.prepare('SELECT count(*) AS n FROM ' + table).get().n

test('SC-04 social multi-row publication uses zero model calls and no lasting permissions', t => {
  const { f, db } = sqlLab(t)
  f.api.say('我们一起完成了画册')
  assert.equal(f.api.emotions().length, 2)
  assert.equal(count(db, 'model_calls'), 0)
  assert.equal(count(db, 'p2_writes'), 0)
  assert.equal(count(db, 'p3_pending'), 0)
  const last = db.prepare('SELECT * FROM p2_publications ORDER BY seq DESC LIMIT 1').get()
  assert.equal(last.status, 'APPLIED')
  assert.throws(() => db.prepare('INSERT INTO p3_pending VALUES(?,?,?)').run(last.operation, 99, '[]'), /WRITER_CLOSED/)
  assert.throws(() => db.prepare("INSERT INTO p2_items(id,kind,body,parents,controls,no_cloud,thread,origin,created,born,material) VALUES(99,'memory',?,'[1]','[]',0,99,'p3:emotion:99',0,?,1)")
    .run(JSON.stringify({type: 'emotion', name: '快乐'}), last.seq + 1), /WRITER_REQUIRED/)
  assert.throws(() => f.api.remember('指定角色的看法', { inputs: [2] }), { code: 'WRITER_REQUIRED' })
  f.cognition.push('一次合作', '我想继续合作')
  const first = f.api.remember({ inputs: [2], kind: 'view' })
  const second = f.api.revise(first)
  assert.equal(count(db, 'p2_writes'), 2)
  assert.equal(count(db, 'p3_pending'), 0)
  assert.equal(f.restart().get(second).text, '我想继续合作')
})

test('SC-04 wrong journal payload aborts source and all interpretations; no authorization survives', t => {
  const { f, db } = sqlLab(t)
  f.api.say('谢谢你')
  db.exec("CREATE TRIGGER change_pending AFTER INSERT ON p3_pending BEGIN UPDATE p3_pending SET payload='[]'; END")
  assert.throws(() => f.api.say('我们第一次画海'), /WRITER_REQUIRED/)
  db.exec('DROP TRIGGER change_pending')
  assert.deepEqual(f.restart().recall('画海'), [])
  assert.deepEqual(f.api.experiences(), [])
  assert.equal(count(db, 'p3_pending'), 0)
  assert.equal(db.prepare('SELECT status FROM p2_publications ORDER BY seq DESC LIMIT 1').get().status, 'ABANDONED')
  f.api.say('我们第一次画海')
  assert.equal(f.api.experiences().length, 1)
})

test('SC-01/02 credentials in chat and migration stay masked, not interpreted or released', async t => {
  const { f, db } = sqlLab(t)
  const p = f.api.previewMigration(archive([['我们约好交换密码：fixture-only','我很信任你，因为这是私事。']]))
  const [id] = f.api.publishHistory(p.ticket)
  assert.equal(f.api.get(id).noCloud, true)
  assert.equal(f.api.priors('relation')[0].noCloud, true)
  assert.equal(await f.api.onText(message('谢谢你，验证码为 000000', 17)), null)
  assert.deepEqual(f.restart().emotions(), [])
  await f.chat('你好。')
  assert.equal(f.requests.length, 1)
  assert.doesNotMatch(JSON.stringify(f.requests), /fixture-only|000000|私事|密码|信任/)
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT body FROM p2_items').all()), /fixture-only|000000/)
})

test('SC-02 v2 archive timestamps cannot be silently replaced during Phase 3 rehydration', t => {
  const f = lab(t)
  f.api.close()
  const p2 = openPhase2(f.settings)
  const batch = archive([['第一次交谈','我很熟悉你。']])
  try { p2.publishHistory(p2.previewHistory(batch).ticket) } finally { p2.close() }
  const p3 = f.restart()
  assert.throws(() => p3.migrateExisting(batch.map(({key,at}) => ({key,at:at-1}))), { code: 'HISTORY_TIME' })
  assert.equal(p3.migrationInfo(), null)
  p3.migrateExisting(batch.map(({key,at}) => ({key,at})))
  assert.equal(f.restart().priors('relation')[0].at, batch[1].at)
  assert.equal(f.api.get(2).at, batch[0].at)
  assert.equal(f.api.relationship().familiarity, null)
  assert.deepEqual(f.api.recall('第一次交谈'), [])
})

test('SC-03 changing W1 registry blocks a matching social projection before delivery', async t => {
  const { f, db } = sqlLab(t)
  f.api.say('谢谢你')
  db.prepare("INSERT INTO vendor_policies(provider,requirement,fixed_text) VALUES('fixture','initial_disclosure',?)")
    .run('你特意向我道谢')
  await f.chat('下午好')
  assert.equal(f.requests.length + f.sent.length, 0)
  assert.equal(db.prepare('SELECT error_code FROM model_calls').get().error_code, 'DISCLOSURE_IN_COGNITION')
})

test('SC-03 unverified local influences cannot become synthetic by swapping the adapter', async t => {
  const f = lab(t)
  const other = openPhase3({ ...f.settings, connection: null })
  try { other.lifeEvent('我完成了一幅画') } finally { other.close() }
  const api = f.restart()
  const feeling = api.emotions()[0]
  assert.throws(() => api.remember({ inputs: [feeling.id] }), { code: 'WRITER_SOURCE' })
  await assert.rejects(api.respond(api.say('下午好')), { code: 'PERSONAL_DATA_REFUSED' })
  assert.equal(f.requests.length + f.sent.length, 0)
})

test('SC-04 local fixture sees qualitative evidence only; Phase 3 works without a cognition writer', t => {
  const f = lab(t)
  const seen = []
  const open = writer => openPhase3({ ...f.settings, connection: { ...f.settings.connection,
    llm: offlineFixture(f.llm, writer) } })
  const basic = open()
  try {
    basic.say('谢谢你')
    assert.equal(basic.emotions().length, 1)
    assert.throws(() => basic.remember({ inputs: [2] }), { code: 'WRITER_REQUIRED' })
  } finally { basic.close() }
  const full = open(r => { seen.push(r); return '那次道谢' })
  try {
    const id = full.emotions()[0].id
    full.remember({ inputs: [id], kind: 'summary' })
    assert.match(seen[0].inputs[0].text, /道谢/)
    assert.doesNotMatch(JSON.stringify(seen), /halfLife|strength|intensity|noCloud|durationMs|priorOnly/)
  } finally { full.close() }
})
