import test from 'node:test'
import assert from 'node:assert/strict'
import { studio, day, hour, epoch } from './fixtures/phase4-lab.mjs'
import { openPhase3, openPhase4 } from '../src/index.js'

test('LIF-001..005: empty to in-progress to finished, then a new project, no chat', t => {
  const f = studio(t)
  const start = f.life.state()
  assert.equal(start.routine.availability, '休息中')
  assert.deepEqual(start.goals.map(g => g.done), [0,0,0])
  assert.equal(f.step(4 * hour).events, 2)
  assert.equal(f.life.state().routine.availability, '专心中')
  assert.equal(f.step(5 * hour).events, 1)
  const state = f.life.state()
  assert.deepEqual(state.goals.map(g => g.done), [1,1,1])
  assert.deepEqual(f.restart().life.state(), state)
  assert.equal(f.life.works()[0].source, 'original')
  assert.equal(f.step(2 * day).diaries, 2)
  assert.equal(f.step(3 * day).diaries, 3)
  assert.ok(f.life.state().goals.every(g => g.status === 'done'))
  f.step(day)
  assert.deepEqual(f.life.works().map(r => r.part), [1,2,3,4,5,6,1])
  assert.equal(f.requests.length, 0)
  assert.equal(f.sql(db => db.prepare('SELECT count(*) n FROM model_calls').get().n), 0)
})

test('LIF-007..011 / 015: changed plan, follow-through, special date, EMO-005 and different interests', t => {
  const a = studio(t, { rules: { dates: [{ on: '04-12', kind: 'birthday' }] } })
  const b = studio(t, { persona: '云朵，很喜欢拉琴和音乐。' })
  for (const f of [a, b]) f.step(4 * hour)
  assert.match(a.life.events()[0].text, /生日/)
  assert.match(a.life.events()[0].plan.text, /颜色/)
  assert.match(b.life.events()[0].plan.text, /旋律/)
  assert.ok(a.api.emotions().some(e => e.name === '快乐' && e.source === a.life.events()[0].id))
  a.step(5 * hour)
  a.step(19 * hour)
  const study = a.life.state().latest
  assert.match(study.plan.reason, /没干/)
  assert.match(study.plan.text, /铅笔/)
  assert.ok(a.api.emotions().some(e => e.name === '失落' && e.source === study.id))
  a.step(5 * hour)
  assert.equal(a.life.state().plan.from, a.life.works()[0].id)
  assert.equal(a.api.changes({ type: 'life' }).length, a.life.events().length)
  assert.equal(a.life.evolution()[0].status, 'candidate')
})

for (const [gap, cause, mode, events, diaries] of [
  [72 * hour,'process','detail',12,3], [72 * hour + 1,'host','chapter',1,0],
  [day,'host','detail',4,1], [3650 * day,'unknown','chapter',1,0],
]) test('LIF-006/017/018: ' + cause + ' ' + gap + ' -> ' + mode, t => {
  const f = studio(t, { rules: { dates: [{ on: '04-13', kind: 'anniversary' }] } })
  const run = f.offline(gap, cause)
  assert.deepEqual([run.mode,run.cause,run.events,run.diaries], [mode,cause,events,diaries])
  assert.equal(f.life.diaries().length, diaries)
  if (gap >= 72 * hour) assert.ok(f.life.events().some(e => e.text.includes('纪念日')))
  const rows = f.life.timeline()
  assert.ok(rows.every((r,i) => r.at > (rows[i-1]?.at ?? epoch) && r.at <= f.now))
  assert.equal(f.life.tick().events, 0)
  assert.deepEqual(f.restart().life.timeline(), rows)
  assert.equal(f.requests.length, 0)
  assert.ok(f.api.changes({ type: 'emotion' }).length > 0)
  if (mode === 'chapter') assert.equal(f.life.evolution().length, 1)
})

test('LIF-013: pause, shutdown and resume do not backfill disabled time or change the plan', t => {
  const f = studio(t, { rules: { catchUpHours: 12 } })
  f.step(10 * hour)
  const count = f.life.events().length
  const plan = f.life.state().plan
  f.life.pause()
  f.offline(50 * day)
  assert.equal(f.life.state().paused, true)
  assert.equal(f.life.resume().mode, 'resume')
  assert.deepEqual(f.life.state().plan, plan)
  assert.equal(f.life.events().length, count)
  assert.equal(f.life.diaries().length, 0)
  assert.equal(f.offline(12 * hour + 1).mode, 'chapter')
  assert.ok(f.life.events().at(-1).at > epoch + 50 * day)
})

test('configuration, downgrade, monotonic cursor and duplicate readers', t => {
  const f = studio(t, { start: false })
  for (const bad of [{ evidenceDays: 1 }, { dates: [{kind:'birthday', on:'02-30'}] },
    { catchUpHours: 0 }, { identity: '替换' }]) assert.throws(() => f.life.start(bad))
  f.life.start({ offset: 0 })
  assert.throws(() => f.life.start(), { code: 'LIFE_STARTED' })
  assert.throws(() => openPhase3(f.settings), { code: 'ISOLATE' })
  const second = openPhase4(f.settings)
  try {
    f.step(day)
    assert.equal(second.life.tick().mode, 'idle')
    assert.equal(second.life.diaries().length, 1)
    f.next(-1)
    assert.throws(() => f.life.tick(), { code: 'CLOCK_REWIND' })
    f.next(1)
    assert.deepEqual(f.life.events(), second.life.events())
  } finally { second.close() }
})

test('SYS-009: timer without chat advances exactly once and stops on disposal', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = studio(t, { scheduler: true })
  f.next(hour)
  t.mock.timers.tick(hour)
  assert.equal(f.life.events().length, 1)
  f.life.pause()
  f.next(5 * hour)
  t.mock.timers.tick(5 * hour)
  assert.equal(f.life.events().length, 1)
  f.life.resume()
  f.next(3 * hour)
  t.mock.timers.tick(3 * hour)
  assert.equal(f.life.events().length, 2)
  f.api.close()
  t.mock.timers.tick(day)
  assert.equal(f.restart().life.events().length, 2)
})
