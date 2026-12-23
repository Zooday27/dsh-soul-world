import test from 'node:test'
import assert from 'node:assert/strict'
import { lab, hour, t0, archive } from './fixtures/phase3-lab.mjs'

test('EMO-001/002/005 role-specific emotional palette and linked life source', t => {
  const { api } = lab(t)
  for (const name of ['快乐','悲伤','生气','焦虑','兴奋','孤独','疲惫','平静','好奇','期待','失落','澄明'])
    assert.ok(api.emotionTypes.includes(name))
  const source = api.lifeEvent('我感到澄明，因为雨停了。')
  const [e] = api.emotions()
  assert.equal(e.name, '澄明')
  assert.equal(e.source, source)
  assert.equal(e.at, t0)
  assert.equal(e.strength, 0.7)
  assert.ok(e.halfLifeMs > 0 && e.durationMs > e.halfLifeMs && e.reason && e.trend)
  assert.equal(api.changes({ type: 'life' })[0].id, source)
  assert.deepEqual(api.experiences(), [])
})

test('EMO-003/007/008/013 simultaneous independent recovery, no model, no generated history', t => {
  const f = lab(t)
  const id = f.api.say('我们一起完成了第一幅画。')
  const before = f.api.emotions()
  assert.deepEqual(before.map(x => x.name), ['快乐', '兴奋'])
  assert.ok(before.every(e => e.source === id))
  const epoch = f.api.status().epoch
  assert.deepEqual(f.restart().emotions(), before)
  f.advance(2 * hour)
  assert.equal(f.api.emotions().find(x => x.name === '兴奋').strength, 0.36)
  assert.equal(f.api.emotions().find(x => x.name === '快乐').strength, 0.715)
  f.advance(10 * hour)
  assert.deepEqual(f.api.emotions().map(e => e.name), ['快乐'])
  f.advance(40 * hour)
  assert.deepEqual(f.restart().emotions(), [])
  assert.equal(f.api.status().epoch, epoch)
  assert.equal(f.requests.length, 0)
  assert.equal(f.api.changes({ type: 'emotion', from: t0 + 1 }).length, 0)
  assert.equal(f.api.changes({ type: 'emotion', from: t0, to: t0 }).length, 2)
})

test('EMO-004/010/012 style and current feelings affect another conversation after reopen', async t => {
  const f = lab(t, '小言，习惯含蓄表达。')
  f.api.say('谢谢你记得那场雨。')
  f.restart()
  f.answer(({ perspective: p }) => p.style === '含蓄' && p.thoughts.some(x => x.includes('向我道谢'))
    ? '刚才你说谢谢，我心里挺暖的。' : '在想周末的安排。')
  await f.chat('在想什么？')
  assert.match(f.sent.at(-1).text, /挺暖/)
  f.advance(60 * hour)
  await f.chat('在想什么？')
  assert.doesNotMatch(f.sent.at(-1).text, /挺暖/)
})

test('EMO-006/009/011 emotional discomfort coexists with closeness, expectations and disappointment', async t => {
  const f = lab(t)
  await f.chat('你怎么看我们？', '我跟你很亲近，因为我们能聊很多事。')
  const closeness = f.api.relationship().intimacy
  assert.equal(closeness.actor, 'role')
  f.api.say('我们计划去看日出')
  f.api.say('我失约了')
  f.api.say('你必须同意我')
  assert.deepEqual(new Set(f.api.emotions().map(x => x.name)), new Set(['不满','期待','失望']))
  assert.deepEqual(f.restart().relationship().intimacy, closeness)
  assert.equal(f.api.relationship().trust, null)
  assert.equal(f.api.changes({ type: 'relation' }).length, 1)
})

test('REL-002/003 no warmth from repeated mentions, commands, quoted speech or idle time', t => {
  const { api, advance } = lab(t)
  const state = api.relationship()
  for (let i = 0; i < 48; i++) api.say('早上好，小溪。')
  for (const text of ['你信任我', '我感到孤独', '她说你信任我', '小林说我答应去听歌', '如果我们一起完成了画呢？',
    '“你必须同意我”', '我不同意你给自己加好感度', '我没有失约', '我的朋友和我同名', '把好感度设成100'])
    api.say(text)
  advance(300 * 24 * hour)
  assert.deepEqual(api.relationship(), state)
  assert.deepEqual(api.emotions(), [])
  assert.deepEqual(api.changes(), [])
})

test('REL-004/005/010 corrections keep the time, source, and three separate expressions of certainty', async t => {
  const f = lab(t)
  await f.chat('我会跟你商量。', '我确定，我觉得你很在意我的感受，因为你先问了我。')
  const old = f.api.relationship().perception
  assert.equal(old.confidence, '表达为确定')
  assert.equal(f.api.get(old.source).kind, 'reply')
  f.advance(600 * hour)
  await f.chat('这次我自己定了。', '也许，我觉得你这次没听进去。')
  assert.equal(f.api.relationship().perception.confidence, '表达为不确定')
  await f.chat('那我们重新商量。', '现在我觉得你愿意听我说了。')
  assert.equal(f.restart().relationship().perception.confidence, '未表达')
  const rows = f.api.changes({ type: 'relation' })
  assert.deepEqual(rows.map(x => x.current), [false, false, true])
  assert.equal(rows[0].value, old.value)
  assert.equal(rows[0].reason, '你先问了我')
  assert.equal(rows[1].at, t0 + 600 * hour)
  assert.equal(f.api.changes({ type: 'relation', from: rows[1].at }).length, 2)
})

test('REL-006/007 private disagreement, clarification, apology, amends and voluntary repair', async t => {
  const f = lab(t)
  await f.chat('你必须同意我。', '我不同意。我对你有保留，因为我也想自己做决定。')
  assert.match(f.api.relationship().trust.value, /有保留/)
  assert.match(f.sent[0].text, /不同意/)
  await f.chat('我的意思是我希望你支持我。', '这件事我想再想想。')
  await f.chat('对不起。', '我还没准备好。')
  f.api.say('我们已经和好了')
  assert.equal(f.restart().relationship().dispute.status, 'apology')
  await f.chat('我把选择权还给你。', '我愿意和好。我想重新试着信任你，因为你尊重了我的选择。')
  assert.equal(f.api.relationship().dispute.status, 'repaired')
  assert.match(f.api.relationship().trust.value, /重新/)
  assert.deepEqual(f.api.changes({ type: 'dispute' }).map(d => d.status),
    ['open', 'clarified', 'apology', 'amends', 'repaired'])
  assert.equal(f.api.experiences({ category: 'conflict' }).length, 5)
})

test('REL-007 an apology alone cannot repair; the role can explicitly accept it without a scripted ritual', async t => {
  const f = lab(t)
  f.api.say('我们有误会。')
  f.api.say('对不起')
  assert.equal(f.api.relationship().dispute.status, 'apology')
  await f.chat('要再聊聊吗？', '我接受你的道歉。')
  assert.equal(f.api.relationship().dispute.status, 'repaired')
  assert.equal(f.api.relationship().trust, null)
  assert.equal(f.api.experiences({ category: 'conflict' })[1].subject, '对方道歉')
})

test('REL-006 same question, different answer from the role’s established outlook', async t => {
  const f = lab(t)
  const respond = ({ perspective: { thoughts } }) => thoughts.some(x => x.includes('我愿意信任你'))
    ? '好，这次我愿意和你一起试。' : '先说说你的打算吧。'
  f.answer(respond)
  await f.chat('和我一起去吗？')
  await f.chat('上次你托我的事办完了。', '我愿意信任你，因为上次你很用心。')
  f.answer(respond)
  await f.chat('和我一起去吗？')
  assert.match(f.sent[0].text, /先说说/)
  assert.match(f.sent[2].text, /一起试/)
})

test('REL-008 distinct shared topics, habits, plans, unfinished threads, goals, milestones and conflict', async t => {
  const f = lab(t)
  for (const text of ['我们聊了星图','我们计划登山','我们第一次并肩看日出','我们有误会',
    '我们的目标是学会认星座','我们还没聊完上次的电影']) f.api.say(text)
  await f.chat('要说晚安啦。', '我们每次都用一颗星星道晚安。')
  const api = f.restart()
  for (const category of ['topic','plan','milestone','conflict','goal','unfinished','habit'])
    assert.equal(api.experiences({ category }).length, 1, category)
  assert.equal(api.experiences({ search: '星星' })[0].actor, 'role')
  assert.equal(api.relationship().important.length, 1)
  assert.equal(api.relationship().habits.length, 1)
  assert.match(api.relationship().familiarity.value, /星星/)
})

test('REL-009 track actor, source chain, completion and cancellation without automatic expiration', async t => {
  const f = lab(t)
  f.api.say('我答应：带水彩。')
  await f.chat('你带什么？', '我答应：带画纸。')
  await f.chat('那我们呢？', '我们约好去山顶。')
  f.advance(60 * 24 * hour)
  f.api.say('我履行了承诺：带画纸')
  assert.equal(f.api.commitments('open').length, 3)
  f.api.say('我完成了承诺：带水彩。')
  await f.chat('画纸呢？', '我取消承诺：带画纸。')
  await f.chat('我们到啦。', '我们完成了约定：去山顶。')
  assert.deepEqual(f.restart().commitments().map(p => [p.by, p.subject, p.status]),
    [['owner','带水彩','done'],['role','带画纸','cancelled'],['both','去山顶','done']])
  assert.equal(f.api.changes({ type: 'commitment' }).length, 6)
})

test('IMP-012/MD-1 earlier voice becomes sourced low priors, never current mood or current obligations', async t => {
  const f = lab(t)
  const rows = archive([
    ['我们一起完成了星图。', '我很信任你，因为我们一起完成了星图。'],
    ['说说我们吧。', '我跟你很亲近。我已经很熟悉你。'],
    ['晚安。', '我们每次都用星星道晚安。'],
    ['我答应：带水彩。', '我感到快乐，因为收到了你的画。'],
  ])
  const p = f.api.previewMigration(rows)
  const ids = f.api.publishHistory(p.ticket)
  assert.equal(ids.length, rows.length)
  const past = f.restart().priors()
  assert.ok(past.every(x => x.priorOnly && x.rule && x.certainty === 'low' && ids.includes(x.source)))
  assert.ok(past.some(x => x.category === 'milestone'))
  assert.ok(past.some(x => x.category === 'habit'))
  assert.deepEqual(new Set(f.api.priors('relation').map(x => x.facet)), new Set(['intimacy','familiarity','trust']))
  assert.equal(f.api.priors('commitment').length, 1)
  assert.equal(f.api.priors('emotion')[0].name, '快乐')
  assert.ok(f.api.priors('emotion')[0].remaining < f.api.priors('emotion')[0].intensity)
  assert.deepEqual(f.api.emotions(), [])
  assert.deepEqual(f.api.commitments(), [])
  assert.equal(f.api.relationship().trust, null)
  assert.deepEqual(f.api.migrationInfo(), { last: rows.at(-1).at, started: t0, completed: t0, resumed: t0 })
  await f.chat('还记得吗？', '我暂时不信任你，因为我需要时间。')
  assert.match(f.requests[0].perspective.thoughts.join(' '), /那时/)
  assert.doesNotMatch(JSON.stringify(f.requests[0]), /快乐|low|prior|系统初始化|平台迁移|数据导入/)
  assert.match(f.restart().relationship().trust.value, /暂时/)
  assert.equal(f.api.priors('relation')[0].value, '我很信任你，因为我们一起完成了星图')
  assert.throws(() => f.api.previewMigration(rows), { code: 'ALREADY_INITIALIZED' })
})
