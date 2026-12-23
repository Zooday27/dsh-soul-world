import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { studio, day } from './fixtures/phase4-lab.mjs'

const cut = fileURLToPath(new URL('./fixtures/phase4-cut.mjs', import.meta.url))
for (const operation of ['tick','forget','forbidCloud','revokeVendor']) {
  for (const site of ['f','main','w','s']) test('F/M/W/S ' + operation + ' after ' + site, t => {
    const f = studio(t)
    let id = 0
    if (operation !== 'tick') {
      f.step(day)
      id = f.life.works()[0].id
    }
    f.api.close()
    const p = spawnSync(process.execPath, [cut, f.directory, site, operation, String(id)],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 })
    assert.equal(p.status, 73, p.stderr || p.error?.message)
    if (operation === 'tick') f.next(day)
    for (let n = 0; n < 2; n++) {
      f.restart()
      assert.equal(f.api.status().state, 'CURRENT')
      if (operation === 'forget') {
        assert.equal(f.life.diaries().length + f.life.works().length + f.life.insights().length, 0)
        assert.equal(f.life.evolution().length, 0)
      } else {
        assert.equal(f.life.diaries().length, 1)
        assert.equal(f.life.works().length, 1)
        assert.equal(f.life.evolution().length, 1)
        if (operation === 'forbidCloud') {
          assert.ok(f.life.diaries()[0].noCloud && f.life.insights()[0].noCloud && f.life.evolution()[0].noCloud)
        }
        if (operation === 'revokeVendor') assert.equal(f.api.status().gateway, 'NOT_READY')
      }
      f.sql(db => {
        assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
        assert.equal(db.prepare('SELECT count(*) n FROM p3_pending').get().n, 0)
      })
    }
  })
}

test('SC-04 SQLite refuses forged entries and partial diary publication, same cursor can recover', t => {
  const f = studio(t)
  f.sql(db => {
    assert.throws(() => db.exec("UPDATE p2_items SET body='{}' WHERE kind='memory'"), /WRITER_APPEND_ONLY/)
    assert.throws(() => db.exec("INSERT INTO p2_items(id,kind,body,parents,controls,no_cloud,thread,origin,created,born,material) VALUES(99,'memory','{}','[1]','[]',0,99,'p3:p4-snapshot:99',0,3,1)"), /WRITER_REQUIRED/)
    db.exec("CREATE TRIGGER deny_diary BEFORE INSERT ON p2_items WHEN NEW.origin LIKE 'p3:p4-diary:%' BEGIN SELECT RAISE(ABORT,'stop'); END")
  })
  assert.throws(() => f.step(day), /stop/)
  assert.deepEqual(f.life.events(), [])
  assert.deepEqual(f.api.emotions(), [])
  f.sql(db => db.exec('DROP TRIGGER deny_diary'))
  f.life.tick()
  assert.equal(f.life.events().length, 4)
  assert.equal(f.life.diaries().length, 1)
  assert.equal(f.restart().life.diaries().length, 1)
})

test('damaged authoritative record isolates; derived maintenance never guesses a ledger repair', t => {
  const f = studio(t)
  f.step(day)
  f.api.close()
  f.sql(db => db.exec("UPDATE p2_publications SET operation='broken' WHERE seq=2"))
  assert.throws(() => f.restart(), { code: 'ISOLATE' })
})
