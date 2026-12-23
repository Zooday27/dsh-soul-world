import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { studio, day, hour } from './fixtures/phase4-lab.mjs'

test('Chinese tour: journal, candidate to active, same store, pause, migration and cleanup', () => {
  const names = () => readdirSync(new URL('../data/', import.meta.url)).filter(x => x.startsWith('p4-tour-')).sort()
  const before = names()
  const file = fileURLToPath(new URL('../scripts/phase4-play.mjs', import.meta.url))
  const p = spawnSync(process.execPath, [file], { encoding:'utf8', windowsHide:true, timeout:30000,
    input: '1\n6\n3\n5\n6\n8\nr\n4\n7\np\n2\np\nm\n5\nn\n0\n' })
  assert.equal(p.status, 0, p.stderr || p.error?.message)
  assert.deepEqual(names(), before)
  for (const part of ['候选 · 给水彩', '详细补算 · 12 件经历，3 篇新日记', '计划有变', '生日',
    '日记 · 4 条出处', '生效 · 给水彩', '阿禾 · ', '重新打开同一组 SQLite 文件',
    '压缩补算 · 1 件经历，0 篇新日记', '暂停期间不补写', '175 天不补写', '候车室', '已清理本次试用库'])
    assert.ok(p.stdout.includes(part), part)
})

test('90 synthetic days: bounded evidence, unique daily entries, no recursive voting, still able to chat', async t => {
  const f = studio(t)
  for (let i = 0; i < 30; i++) f.step(3 * day)
  const entries = f.restart().life.diaries()
  assert.equal(new Set(entries.map(e => e.date)).size, 90)
  assert.equal(entries.length, 90)
  const works = f.life.works()
  assert.equal(works.length, 90)
  assert.equal(new Set(works.map(w => w.beginning)).size, 15)
  assert.equal(new Set(works.map(w => w.piece)).size > 20, true)
  const ids = new Set(works.map(w => w.id))
  for (const r of f.life.evolution()) assert.ok(r.evidence.every(id => ids.has(id)))
  await f.chat('最近过得怎样？')
  assert.equal(f.sent.length, 1)
  assert.equal(f.sql(db => db.prepare('PRAGMA integrity_check').get().integrity_check), 'ok')
})

test('A stale pointer to an actual past snapshot cannot select it as current', async t => {
  const f = studio(t, { rules: { evidenceDays: 2 } })
  for (let i = 0; i < 13; i++) f.step(2 * day)
  const [first,last] = f.life.evolution().filter(r => r.facet === 'interest' && r.status === 'active')
  assert.equal(last.before, first.value)
  f.sql(db => db.prepare("UPDATE p4_index SET item=? WHERE facet='interest'").run(first.id))
  f.restart()
  assert.equal(f.life.maintenance().at(-1).reason, 'UNKNOWN')
  assert.ok(!f.life.state().traits.some(r => r.facet === 'interest'))
  await f.chat('想换个话题。')
  assert.ok(!JSON.stringify(f.requests[0]).includes(first.value))
})

test('a no-cloud candidate cannot lose its restriction when next considered', async t => {
  const f = studio(t)
  f.step(10 * hour)
  f.api.forbidCloud(f.life.evolution()[0].id)
  f.step(2 * day)
  assert.equal(f.life.state().traits[0].noCloud, true)
  await f.chat('今天好吗？')
  assert.equal(f.sent.length, 1)
  assert.doesNotMatch(JSON.stringify(f.requests[0]), /给水彩配一行小诗/)
})
