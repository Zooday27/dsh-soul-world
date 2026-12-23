import test from 'node:test'
import assert from 'node:assert/strict'
import { studio, day, hour, epoch } from './fixtures/phase4-lab.mjs'

const old = (type, key, text, extra) => ({ type, key, text, noCloud: false,
  at: epoch - (500 - key) * day, ...extra })

test('DIA-001..005/007: a dated entry has accessible sources, influence is one-way and append-only', async t => {
  const f = studio(t)
  const question = f.api.say('今天我画了一朵小花。')
  f.step(day)
  const [entry] = f.life.diaries()
  const [idea] = f.life.insights()
  assert.equal(entry.provenance, 'personal-diary')
  assert.equal(entry.date, '2026-04-12')
  assert.equal(idea.diary, entry.id)
  assert.equal(idea.status, 'candidate')
  assert.match(entry.text, /第1篇/)
  assert.match(entry.text, /快乐/)
  assert.match(entry.text, /收到你的话/)
  assert.ok(entry.links.includes(question))
  assert.ok(f.life.events().every(e => entry.links.includes(e.id) && e.at <= entry.at))
  assert.match(f.api.get(question).text, /小花/)
  f.cognition.push('我想多观察一点窗边的光。')
  const note = f.api.remember({inputs: [idea.id]})
  assert.equal(f.api.get(note).noCloud, false)
  f.step(day)
  assert.deepEqual(f.life.diaries()[0], entry)
  assert.ok(!f.life.diaries()[1].links.some(id => [entry.id, idea.id, note].includes(id)))
  assert.deepEqual(f.life.diaries().map(e => e.date), ['2026-04-12', '2026-04-13'])
  assert.throws(() => f.api.get(entry.id), {code:'DENIED'})
  assert.deepEqual(f.api.recall('窗沿积雨'), [])
})

test('IMP-013/014: preserve dated past and references without turning the gap into experiences', async t => {
  const f = studio(t, { start: false })
  const rows = [old('event', 1, '我去看过旧车站。'), old('diary', 2, '我记得车站那排旧钟。', { refs: [1] }),
    old('development', 3, '那时开始收集纸票。')]
  const baseline = f.life.migrate(rows, { offset:0 })
  const prior = f.life.timeline()
  assert.deepEqual(prior.map(e => e.at), rows.map(e => e.at))
  assert.ok(prior.every(e => e.priorOnly))
  assert.deepEqual(f.life.diaries()[0].links, [f.life.events()[0].id])
  assert.equal(f.life.state().baseline, baseline)
  assert.equal(f.life.state().migration.last, rows[2].at)
  assert.equal(f.life.development().length, 1)
  assert.deepEqual(f.life.evolution(), [])
  assert.deepEqual(f.api.emotions(), [])
  assert.deepEqual(f.restart().life.timeline(), prior)
  assert.throws(() => f.life.migrate(rows), {code:'LIFE_STARTED'})
  f.step(day)
  assert.ok(f.life.timeline().slice(3).every(e => e.at > epoch))
  assert.equal(f.life.diaries().length, 2)
  assert.equal(f.life.evolution().length, 1)
  await f.chat('现在在做什么？')
  assert.equal(f.requests.length, 1)
  assert.doesNotMatch(JSON.stringify(f.requests), /旧车站|纸票|旧钟|导入|迁移/)
  f.api.forget(prior[0].id)
  assert.ok(!f.restart().life.timeline().some(r => /车站/.test(r.text)))
})

test('MEM-026: four provenance kinds stay distinct and archived art is never project progress', t => {
  const f = studio(t, { start: false })
  const types = ['original','requested','existing','adaptation']
  f.life.migrate(types.map((source,i) => old('work', i+1, '旧画' + i, {source})))
  assert.deepEqual(f.life.works().map(r => r.source), types)
  assert.ok(f.life.state().goals.every(r => !r.done))
  f.step(day)
  assert.equal(f.life.works().at(-1).part, 1)
  assert.equal(f.life.works().at(-1).source, 'original')
})

test('SC-01/02/04: migration denies forged fields, unknown provenance, future, secrets, identity and raw admin labels atomically', t => {
  const f = studio(t, { start: false })
  const a = old('event',1,'我收到了信。')
  const bad = [
    old('core',2,'改名字'), old('work',2,'片段'), old('diary',2,'口令',{ refs:[3] }),
    old('diary',2,'我很快乐。',{ at: epoch+1 }), old('diary',2,'不明',{ noCloud: null }),
    old('event',2,'【补算】旧事'), old('development',2,'我是人工智能。'),
    old('event',2,'验证码为 000000'), old('event',2,'文本',{ status:'active' }), a,
  ]
  for (const b of bad) assert.throws(() => f.life.migrate([a,b]))
  assert.throws(() => f.life.migrate([old('diary',2,'后来的日记。'),a]), {code:'HISTORY_TIME'})
  assert.equal(f.api.status().epoch, 1)
  assert.equal(f.sql(db => db.prepare('SELECT count(*) AS n FROM p2_items').get().n), 1)
  f.life.migrate([a])
  assert.equal(f.life.events().length, 1)
})

test('diary closure at local midnight includes late conversations, independent of host clock zone', t => {
  const f = studio(t, { rules: { offset: 480 } })
  f.step(10 * hour - 2)
  assert.equal(f.life.diaries().length, 0)
  const id = f.api.say('夜里好。')
  f.step(2)
  const [entry] = f.life.diaries()
  assert.ok(entry.links.includes(id))
  assert.equal(entry.at, epoch + 10 * hour - 1)
  assert.equal(entry.date,'2026-04-12')
  assert.equal(f.life.state().date,'2026-04-13')
})
