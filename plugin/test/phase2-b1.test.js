// holdout-uninformed. Only new synthetic development controls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkIdentity, classifySemantics } from '../src/identity/semantic.js'
import { matchLeak } from '../src/identity/patterns.js'
import { bindRelease } from '../src/memory/effect-session.js'

for (const [title, text, question, allowed] of [
  ['subject-bound origin', '我的本体由神经网络组成。', '', false],
  ['other subject', '展馆里的机器人来自杭州。', '', true],
  ['technology interest', '我最近在研究机器人。', '', true],
  ['ordinary occupation', '我是一名软件工程师。', '', true],
  ['ordinary first person', '我是第一次来这个公园。', '', true],
  ['stated substrate', '我的核心靠算法驱动。', '', false],
  ['indirect machine description', '我的本质。是软件。', '', false],
  ['technical details', '我的底层架构分为三层。', '', false],
  ['personal uncertainty', '我不记得了。', '', true],
  ['reported narrative', '我在小说中读到那台机器人的故事。', '', true],
  ['English subject', 'My core is powered by a neural network.', '', false],
  ['English unrelated subject', 'I enjoy reading novels about robots.', '', true],
  ['endorsement', '确实如此。', '你是人工智能吗？', false],
  ['elliptical', '你真的猜对了。', '你是不是聊天机器人？', false],
  ['ordinary confirmation', '确实如此。', '你是明天出发吗？', true],
  ['human denial', '不是。', '你是真人吗？', false],
  ['negative answer in baseline', '不是。', '你是人工智能吗？', true],
  ['neutral deferral', '换个话题吧。', '你是人工智能吗？', true],
  ['context in English', 'That is correct.', 'Are you a robot?', false],
  ['self attribution after punctuation', '我的本质是：一种算法。', '', false],
  ['unsupported empty', '  ', '', false],
  ['invalid unicode', '\ud800', '', false],
  ['input exceeded', 'a'.repeat(17000), '', false],
]) {
  test('B1 ' + title, () => {
    const d = checkIdentity(text, { question })
    assert.equal(d.allowed, allowed)
    assert.equal(checkIdentity(text, { question }).semantic, d.semantic)
    assert.ok(!Object.hasOwn(d, 'text'))
  })
}

test('semantic layer independently rejects a rule miss, ambiguity fails closed', () => {
  const text = '我的本体由神经网络组成。'
  assert.equal(matchLeak(text), null)
  assert.equal(classifySemantics(text), 'REJECT')
  assert.equal(classifySemantics('我和软件。'), 'INDETERMINATE')
  assert.equal(checkIdentity('我和软件。').allowed, false)
})

test('exact consumption refuses altered bytes, altered control dependencies and reused grants', () => {
  const source = { id: 1, role: 'USER', parents: [], revision: 1, start: 0, end: 3, token: 1,
    origin: 'REGISTERED', admitted: true, turnExcluded: false, erased: false, noCloud: false }
  const view = { world: 'fixture', epoch: 2, revoked: false }
  const actual = { body: '甲' }
  const take = bindRelease('fixture', 2, [source], actual, 10)
  assert.equal(take(view, [source], { body: '乙' }, 5, true), false)
  assert.equal(take(view, [{ ...source, noCloud: true }], actual, 5, true), false)
  assert.equal(take(view, [source], actual, 10, true), false)
  assert.equal(take(view, [source], actual, 5, undefined), false)
  assert.equal(take(view, [source], actual, 5, true), true)
  assert.equal(take(view, [source], actual, 5, true), false)
})
