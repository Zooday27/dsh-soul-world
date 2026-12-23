import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { lab, hour } from './fixtures/phase3-lab.mjs'

test('trial: distinct time and personality replies, persistence, commitments, rupture, priors, cleanup', () => {
  const base = new URL('../data/', import.meta.url)
  const dirs = () => readdirSync(base).filter(d => d.startsWith('p3-tour-')).sort()
  const before = dirs()
  const p = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/phase3-play.mjs', import.meta.url))], {
    windowsHide: true, encoding: 'utf8', timeout: 30000,
    input: '1\n2\nR\n3\n2\n4\n5\n7\n8\n9\n2\nS\nH\nM\nR\n2\nQ\n1\n2\nN\n4\n6\n0\n',
  })
  assert.deepEqual(dirs(), before)
  assert.equal(p.status, 0, p.stderr)
  for (const phrase of ['那么激动', '重新打开同一组 SQLite', '听到道歉','已和解','星星','那一刻',
    '不自动算作现在','承诺·进行中','承诺·完成','阿禾 · 带画纸 · 取消','已清理本次试用库'])
    assert.ok(p.stdout.includes(phrase), phrase)
  assert.match(p.stdout, /我还兴奋着呢[\s\S]+已经没刚画完时那么激动了/)
  assert.doesNotMatch(p.stdout, /有分歧\s+带水彩/)
})

test('same episode, different personal appraisal and tone; quiet time never resolves an argument', async t => {
  const a = lab(t, '我很守约，个性直率。')
  const b = lab(t, '我性格内敛，关心朋友。')
  for (const f of [a,b]) await f.chat('我失约了。')
  assert.equal(a.requests[0].perspective.style, '直率')
  assert.equal(b.requests[0].perspective.style, '含蓄')
  assert.deepEqual(a.api.emotions().map(e => e.name), ['失望'])
  assert.deepEqual(b.api.emotions().map(e => e.name), ['失落','焦虑'])
  for (const f of [a,b]) {
    f.advance(365 * 24 * hour)
    assert.deepEqual(f.api.emotions(), [])
    assert.equal(f.api.relationship().dispute.status, 'open')
    assert.equal(f.api.relationship().trust, null)
  }
})

test('unconfirmed utterance cannot repair, duplicate promise is idempotent; a later new one is distinct', async t => {
  const f = lab(t)
  f.api.say('我答应不了这件事')
  assert.deepEqual(f.api.commitments(), [])
  f.api.say('我答应买茶')
  f.api.say('我答应买茶')
  f.api.say('我取消承诺买茶')
  f.api.say('我答应买茶')
  assert.deepEqual(f.api.commitments().map(x => x.status), ['cancelled','open'])
  f.api.say('你误会我了')
  await f.chat('我的意思是我会带茶。', '这次误会说开了。', { delivered: false })
  assert.equal(f.api.relationship().dispute.status, 'clarified')
  await f.chat('那你呢？', '这次误会说开了。')
  assert.equal(f.restart().relationship().dispute.status, 'repaired')
})

test('multiple independent changes never turn the 128-node ancestry cap into an unbounded prompt', async t => {
  const f = lab(t)
  for (let i = 0; i < 47; i++)
    await f.chat('我带了第' + i + '张画。', '我觉得你很认真，因为你带了第' + i + '张画。')
  assert.equal(f.sent.length, 47)
  assert.match(f.restart().relationship().perception.value, /第46张/)
  assert.ok(f.requests.every(p => p.perspective.thoughts.length <= 1))
})
