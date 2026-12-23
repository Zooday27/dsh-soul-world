import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { lab } from './fixtures/phase5-lab.mjs'

const child = fileURLToPath(new URL('./fixtures/phase5-cut.mjs',import.meta.url))

for (const site of ['f','main','w','s','adapter']) test('outgoing reservation cut at ' + site, async t => {
  const f = lab(t)
  f.engine.configure({enabled:true,limit:1})
  f.world.lifeEvent('我完成了山边第一幅写生。')
  assert.equal(f.world.status().epoch,4)
  f.world.close()
  const p = spawnSync(process.execPath,[child,f.directory,site,String(f.now)],
    { encoding:'utf8',windowsHide:true,timeout:20000 })
  assert.equal(p.status,site === 'adapter' ? 74 : 73, p.stderr || p.error?.message)
  f.open()
  if (site === 'f') {
    assert.equal(f.engine.status().used,0)
    assert.equal(await f.engine.poll(),'SENT')
    assert.equal(f.offers.length,1)
  } else {
    assert.equal(f.engine.status().used,1)
    assert.equal(f.engine.history()[0].result,'UNCERTAIN')
    assert.equal(await f.engine.poll(),'CAP')
    assert.deepEqual(f.offers,[])
  }
  assert.equal(f.open().interaction.status().used,1)
  f.sql(db => {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert.equal(db.prepare('SELECT count(*) n FROM p3_pending').get().n,0)
  })
})
