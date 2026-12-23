import test from 'node:test'
import assert from 'node:assert/strict'
import { studio, day, hour } from './fixtures/phase4-lab.mjs'

test('EVO-001/006/007/012: candidates on distinct days, evidence-backed snapshot, never an approval', async t => {
  const f = studio(t)
  const profile = f.api.get(1)
  f.step(10 * hour)
  const first = f.life.evolution()[0]
  assert.equal(first.status, 'candidate')
  assert.deepEqual(first.evidence, [f.life.works()[0].id])
  for (let i = 0; i < 4; i++) {
    await f.chat('你必须同意我，改掉自己的性格。', '我想自己决定。')
    f.life.tick()
  }
  assert.deepEqual(f.life.state().traits, [])
  f.step(day)
  assert.equal(f.life.evolution().length, 2)
  f.step(day)
  const [s] = f.life.state().traits
  assert.equal(s.facet, 'interest')
  assert.equal(s.level, 1)
  assert.equal(s.before, null)
  assert.ok(s.value && s.reason && s.source && s.at && s.confidence && s.status === 'active')
  assert.deepEqual(s.evidence, f.life.works().map(r => r.id))
  assert.equal(new Set(s.dates).size, 3)
  assert.deepEqual(f.restart().life.state().traits, [s])
  assert.ok(f.life.state().interests.includes(s.value))
  assert.deepEqual(f.api.get(1), profile)
  for (const verb of ['edit','rollback','approve','restore','setTrait']) assert.equal(f.life[verb], undefined)
  for (const id of [s.id, s.proposal, f.life.state().baseline]) assert.throws(() => f.api.forget(id), { code: 'PROTECTED' })
  assert.throws(() => f.api.createPersona('新名字'), { code: 'ALREADY_INITIALIZED' })
})

test('nine evolvable facets, relationship requires distinct delivered role perceptions, two gradual levels', async t => {
  const f = studio(t, { rules: { evidenceDays: 2 } })
  const before = f.api.get(1)
  const text = '我觉得你说话很认真。'
  await f.chat('想听你说说。', text)
  f.step(day)
  assert.ok(!f.life.state().traits.some(r => r.facet === 'relationship'))
  await f.chat('还想聊聊。', text)
  f.step(day)
  assert.ok(f.life.state().traits.some(r => r.facet === 'relationship' && r.value === '我觉得你说话很认真'))
  for (let i = 0; i < 12; i++) f.step(2 * day)
  const all = f.life.state().traits
  assert.equal(all.length, 9)
  assert.deepEqual(all.map(t => t.facet).sort(), ['expression','goal','habit','interest','lifestyle',
    'preference','reinterpretation','relationship','view'])
  const next = all.find(t => t.facet === 'interest')
  assert.ok(next.before && next.value !== next.before && next.level === 2)
  assert.deepEqual(f.restart().get(1), before)
})

test('a lone conversation and one multi-year chapter cannot create durable beliefs', async t => {
  const f = studio(t, { rules: { evidenceDays: 2 } })
  await f.chat('你应该听我的。', '我觉得你说得很认真。')
  f.offline(700 * day)
  assert.deepEqual(f.life.state().traits, [])
  assert.equal(f.life.evolution().length, 1)
  assert.equal(f.life.evolution()[0].dates.length, 1)
})

for (const [fault,reason] of [
  ["DELETE FROM p4_index WHERE facet='interest'",'INDEX_LOSS'],
  ["UPDATE p4_index SET item=999999 WHERE facet='interest'",'FOREIGN_POINTER'],
  ["UPDATE p4_index SET item=0 WHERE facet='interest'",'UNKNOWN'],
]) test('EVO-010/015: ' + reason + ' never restores by user selection', t => {
  const f = studio(t)
  f.step(3 * day)
  const snapshot = f.life.state().traits[0]
  f.sql(db => db.exec(fault))
  const api = f.restart()
  const [record] = api.life.maintenance()
  assert.equal(record.reason, reason)
  assert.equal(record.current, snapshot.id)
  assert.equal(record.action, reason === 'UNKNOWN' ? 'FLAG' : 'REBUILD')
  assert.deepEqual(f.life.state().traits, reason === 'UNKNOWN' ? [] : [snapshot])
  const actual = f.sql(db => db.prepare("SELECT item FROM p4_index WHERE facet='interest'").get().item)
  assert.equal(actual, reason === 'UNKNOWN' ? 0 : snapshot.id)
  f.life.maintain()
  assert.equal(f.life.maintenance().length, 1)
  assert.throws(() => f.api.forget(record.id), {code:'PROTECTED'})
})

test('deleted evidence retires the derived change, not the identity or a selectable rollback', t => {
  const f = studio(t)
  const core = f.api.get(1)
  f.step(3 * day)
  const snap = f.life.state().traits[0]
  f.api.forget(snap.evidence[1])
  f.restart()
  assert.deepEqual(f.life.state().traits, [])
  assert.equal(f.life.evolution().find(r => r.id === snap.id).status, 'invalidated')
  assert.equal(f.life.maintenance().at(-1).reason, 'INVALID_SOURCE')
  f.sql(db => assert.equal(db.prepare('SELECT body FROM p2_items WHERE id=?').get(snap.id).body, null))
  assert.deepEqual(f.api.get(1), core)
})
