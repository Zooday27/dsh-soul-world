import test from 'node:test'
import assert from 'node:assert/strict'
import { lab, day, hour } from './fixtures/phase5-lab.mjs'
import { mockProvider, readingProvider } from '../src/index.js'
import { sampleArticles, sampleSources } from '../src/exploration/mock.js'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cfg = {exploration:{provider:mockProvider()}}
const on = {enabled:true, quiet:null, intervalMinutes:0}
const cards = () => sampleArticles('水彩 春日 灵感素材').slice(0,2)

test('commit failure rolls back observations, reading, and manifest together; first debit survives', async t => {
  const f = lab(t)
  const w = f.open(cfg)
  f.sql(db => db.exec("CREATE TRIGGER break_read BEFORE INSERT ON p2_items WHEN NEW.origin LIKE 'p3:p5-web-result:%' BEGIN SELECT RAISE(ABORT,'cut'); END"))
  await assert.rejects(w.exploration.explore(),/cut/)
  f.sql(db => db.exec('DROP TRIGGER break_read'))
  const reopened = f.open(cfg)
  assert.equal(reopened.exploration.history()[0].status,'UNRESOLVED')
  assert.equal((await reopened.exploration.explore()).status,'ALREADY_READ')
  assert.deepEqual(reopened.exploration.observations(),[])
  assert.deepEqual(reopened.life.events(),[])
  assert.equal(f.sql(db => db.prepare('SELECT count(*) n FROM p3_pending').get().n),0)
})

test('ambiguity blocks a reading; number of publishers cannot resolve conflicting summaries', async t => {
  const f = lab(t)
  const provider = readingProvider([...sampleSources,{host:'other.invalid',grade:'media',group:'other'}],
    () => [...cards(),{...cards()[0],url:'https://other.invalid/1',summary:'水彩负形画法的重点完全不在背景上。'}])
  const w = f.open({exploration:{provider}})
  assert.equal((await w.exploration.explore()).queued,null)
  assert.deepEqual(w.exploration.observations().map(r => r.status),['unconfirmed','unconfirmed'])
  assert.deepEqual(w.life.events(),[])
})

test('deletion cannot be undone by returning different text at an old article URL', async t => {
  const f = lab(t)
  const w = f.open(cfg)
  const {ids} = await w.exploration.explore()
  w.forget(ids[0])
  f.after(day)
  const provider = readingProvider(sampleSources, () => cards().map(r => ({...r,summary:r.summary + '这是新版本。'})))
  const next = f.open({exploration:{provider}})
  assert.equal((await next.exploration.explore()).dropped.repeat,2)
  assert.ok(!next.exploration.observations().some(r => r.summary.includes('新版本')))
})

test('no capture of unrelated sources; explicit citation still resolves to the delivered reading after another window', async t => {
  const f = lab(t)
  const w = f.open(cfg)
  await w.exploration.explore()
  f.engine.configure(on)
  assert.equal(await f.engine.poll(),'SENT')
  f.after(day)
  await w.exploration.explore()
  assert.equal(w.exploration.observations().length,4)
  assert.match(await f.chat('上次分享的出处呢？'),/lesson-0-0/)
  assert.match(await f.chat('水彩湿画法的链接呢？'),/lesson-0-1/)
  assert.doesNotMatch(await f.chat('最近的球赛新闻来源？'),/https/)
})

test('a queued reading expires in 24 h; a late opt-in cannot replay missed articles', async t => {
  const f = lab(t)
  const w = f.open(cfg)
  const result = await w.exploration.explore()
  f.after(day)
  f.engine.configure(on)
  await f.engine.poll()
  assert.ok(f.engine.history().every(r => r.trigger !== result.queued))
  assert.doesNotMatch(JSON.stringify(f.offers),/水彩负形画法/)
})

test('read and share are independent quarter-hour decisions with full gate checks', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const f = lab(t,{scheduler:true})
  f.open(cfg)
  const tick = async () => {
    f.after(hour/4)
    t.mock.timers.tick(hour/4)
    await new Promise(resolve => setImmediate(resolve))
  }
  await tick()
  assert.equal(f.world.exploration.observations().length,2)
  assert.equal(f.offers.length,0)
  f.engine.configure({enabled:true,quiet:['10:00','10:45']})
  await tick()
  assert.equal(f.engine.history().at(-1).reason,'DND')
  await tick()
  assert.equal(f.offers.length,1)
  assert.equal(f.engine.history().at(-1).kind,'discovery')
  f.engine.configure({enabled:false})
  await tick()
  assert.equal(f.offers.length,1)
})

test('Chinese trial, three interests, daily dedup and cleanup', () => {
  const dirs = () => readdirSync(new URL('../data/',import.meta.url)).filter(x => x.startsWith('p55-tour-')).sort()
  const before = dirs()
  const run = spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/phase5_5-play.mjs',import.meta.url))],
    {encoding:'utf8',windowsHide:true,timeout:30000,input:'A\nM\nA\nP\nA\nN\n2\nK\n5\nR\n2\n0\n'})
  assert.equal(run.status,0,run.stderr || run.error?.message)
  assert.deepEqual(dirs(),before)
  for (const phrase of ['水彩负形画法','旋律模进','短诗意象','指令注入 1','个人体验','分享候选','勿扰中',
    '日记 ·','主动来信 ·','studio.invalid','开关已关闭','重启也不重复抓取','已清理本次试用库'])
    assert.ok(run.stdout.includes(phrase),phrase)
})
