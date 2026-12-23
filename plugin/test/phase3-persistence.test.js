import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { openPhase2 } from '../src/index.js'
import { lab, archive, t0 } from './fixtures/phase3-lab.mjs'

const cut = fileURLToPath(new URL('./fixtures/phase3-cut.mjs', import.meta.url))
for (const op of ['DELETE','NO_CLOUD','VENDOR','EVENT']) {
  for (const site of ['f','main','w','s']) test('SQLite process cut ' + site + ' after ' + op, async t => {
    const f = lab(t)
    if (op !== 'EVENT') {
      assert.equal(f.api.say('我们计划去看银杏'), 2)
      f.cognition.push('小路')
      f.api.remember({ kind: 'summary', inputs: [f.api.emotions()[0].id] })
    }
    f.api.close()
    const p = spawnSync(process.execPath, [cut, f.directory, site, op],
      { windowsHide: true, encoding: 'utf8', timeout: 15000 })
    assert.equal(p.status, 73, p.stderr || p.error?.message)
    for (let i = 0; i < 2; i++) {
      const api = f.restart()
      assert.equal(api.status().state, 'CURRENT')
      if (op === 'DELETE') {
        assert.deepEqual(api.experiences(), [])
        assert.deepEqual(api.emotions(), [])
        assert.deepEqual(api.changes(), [])
        assert.deepEqual(api.recall('小路'), [])
      } else if (op === 'NO_CLOUD') {
        assert.ok(api.emotions()[0].noCloud && api.experiences()[0].noCloud)
        assert.equal(api.recall('小路')[0].noCloud, true)
        await f.chat('下午好')
        assert.doesNotMatch(JSON.stringify(f.requests), /银杏|小路|期待/)
      } else if (op === 'VENDOR') {
        assert.equal(api.status().gateway, 'NOT_READY')
        assert.equal(api.emotions().length, 1)
        await f.chat('下午好')
        assert.equal(f.requests.length, 0)
      } else {
        const applied = site !== 'f'
        assert.equal(api.recall('山间画卷').length, Number(applied))
        assert.equal(api.experiences().length, Number(applied))
        assert.equal(api.emotions().length, applied ? 2 : 0)
        assert.equal(api.changes().length, applied ? 3 : 0)
      }
    }
  })
}

test('v2 synthetic store imports its complete original timeline once and rejects a downgrade', t => {
  const f = lab(t)
  f.api.close()
  const old = openPhase2(f.settings)
  const input = archive([['我们计划看日出','我信任你，因为我们一起守过夜。', true],
    ['我们第一次看见月食','我感到兴奋。']])
  const ticket = old.previewHistory(input.map(({ at, ...r }) => r))
  old.publishHistory(ticket.ticket)
  const api = f.restart()
  const timeline = input.map(({ key, at }) => ({ key, at }))
  assert.throws(() => api.migrateExisting(timeline.slice(1)), { code: 'ARCHIVE' })
  assert.throws(() => api.migrateExisting(timeline.map(r => ({ ...r, key: r.key + 1 }))), { code: 'ARCHIVE' })
  assert.equal(api.migrateExisting(timeline), 4)
  assert.equal(api.get(2).text, '我们计划看日出')
  assert.equal(api.priors('relation')[0].source, 3)
  assert.equal(api.priors('relation')[0].noCloud, true)
  assert.equal(api.priors('emotion')[0].name, '兴奋')
  assert.deepEqual(api.emotions(), [])
  assert.throws(() => api.migrateExisting(timeline), { code: 'ARCHIVE' })
  assert.equal(old.status().state, 'ISOLATE')
  assert.throws(() => old.say('不能降级'), { code: 'ISOLATE' })
  old.close()
  assert.throws(() => openPhase2(f.settings), { code: 'ISOLATE' })
  assert.equal(f.restart().priors('relation').length, 1)
})

test('migration validates original chronology and never interprets service-only evidence', t => {
  const f = lab(t)
  const history = archive([['我答应买花','我们每次都看花'], ['我们第一次画花','我感到快乐']])
  assert.throws(() => f.api.previewMigration(history.toReversed()), { code: 'HISTORY_TIME' })
  assert.throws(() => f.api.previewMigration([{ ...history[0], at: t0 + 1 }]), { code: 'HISTORY_TIME' })
  const p = f.api.previewMigration([...history, { ...history.at(-1), key: 5, speaker: 'SERVICE', type: 'SERVICE' }])
  assert.equal(p.rejected, 3) // OWNER, ROLE and SERVICE in the same excluded turn
  const ids = f.api.publishHistory(p.ticket)
  assert.deepEqual(ids, [2, 3])
  assert.equal(f.api.priors('emotion').length, 0)
  assert.equal(f.api.priors('commitment').length, 1)
  assert.equal(f.api.migrationInfo().last, history[1].at)
  assert.deepEqual(f.api.changes(), [])
  f.api.forget(ids[0])
  assert.deepEqual(f.restart().priors(), [])
})

test('source and interpretations publish together, failed M cannot orphan an admission', t => {
  const f = lab(t)
  const db = new DatabaseSync(join(f.directory, 'main.sqlite'))
  try {
    db.exec("CREATE TRIGGER reject_social BEFORE INSERT ON p2_items WHEN NEW.origin LIKE 'p3:%' BEGIN SELECT RAISE(ABORT,'stop'); END")
    const p = f.api.previewMigration(archive([['我们第一次看星图','我感到兴奋']]))
    assert.throws(() => f.api.publishHistory(p.ticket))
    assert.deepEqual(f.restart().priors(), [])
    assert.deepEqual(f.api.recall('星图'), [])
    assert.equal(f.api.migrationInfo(), null)
    db.exec('DROP TRIGGER reject_social')
    const retry = f.api.previewMigration(archive([['我们第一次看星图','我感到兴奋']]))
    assert.deepEqual(f.api.publishHistory(retry.ticket), [2, 3])
  } finally { db.close() }
})

test('W witness covers every stored Phase 3 field, including subjective interpretation', t => {
  const f = lab(t)
  f.api.say('谢谢你')
  const db = new DatabaseSync(join(f.directory, 'main.sqlite'))
  try {
    assert.throws(() => db.prepare("UPDATE p2_items SET body='{}' WHERE origin LIKE 'p3:%'").run(), /APPEND_ONLY/)
    // Simulate corrupted storage below the SQL write guard in this fixture.
    db.exec('DROP TRIGGER p2_no_rewrite')
    db.prepare("UPDATE p2_items SET body='{}' WHERE origin LIKE 'p3:%'").run()
    assert.equal(f.api.status().state, 'ISOLATE')
    assert.throws(() => f.restart(), { code: 'ISOLATE' })
  } finally { db.close() }
})
