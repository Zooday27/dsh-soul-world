import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemory } from '../src/memory/memory-history.js'

const wire = JSON.stringify
const copy = v => JSON.parse(wire(v))
const eq = (a, b) => assert.equal(wire(a), wire(b))
const scope = {
  store: 1, owner: 2, role: 3, writer: 4, reader: 5, checker: 6, branch: 7, generation: 8,
  session: 9, incarnation: 10, audience: 11, policy: 12, model: 13, anchor: 14, origin: 'SYNTHETIC',
}
function series() {
  const api = createMemory(wire(scope))
  let serial = 0
  let cut = 0
  function act(cmd, issuer = 4, patch = {}) {
    const proof = {
      scope, serial: ++serial, now: serial, until: 5000, cut, current: true, authenticated: true,
      approved: true, issuer, checker: 6, choices: [], request: cmd, ...patch,
    }
    const result = api.run(wire(cmd), wire(proof))
    if (result.cut !== undefined) cut = result.cut
    return result
  }
  return { act, api, cut: () => cut }
}
const atom = (id, more = {}) => ({
  id, event: id, turn: id, revision: 1, start: 0, end: 3, extent: 3, speaker: 'ROLE', family: 1,
  occurred: [100 + id, 'DAY', 540], quote: id + 500, session: 9,
  admitted: true, excludedTurn: false, noCloud: false, ...more,
})
function source(t, id, more) {
  assert.equal(t.act({ op: 'ATOM', row: atom(id, more) }).code, 'APPLIED')
}
function record(id, support, more = {}) {
  return {
    id, type: 'VIEW', group: id, thread: id, action: 'CREATE', previous: 0, episode: 0,
    support, inline: [], primary: support[0], expression: 'EXPRESSED', certainty: null,
    era: 'PAST', learned: 500, expressed: 600, interval: [100, 200], term: '茶',
    polarity: 'YES', retain: true, ...more,
  }
}
const survival = id => ({ survival: { id, role: 3, grant: 'RECOLLECTION_ONLY' } })
function write(t, id, support, more = {}) {
  const row = record(id, support, more)
  const extra = row.type === 'VIEW' || !row.retain ? {} : survival(row.id)
  assert.equal(t.act({ op: 'WRITE', row }, row.type === 'VIEW' ? 3 : 4, extra).code, 'APPLIED')
}
function fact(t, id, support, more = {}) {
  write(t, id, support, { type: 'FACT', primary: 0, ...more })
}
function route(t, id, target, kind, token, atoms = [], via = []) {
  assert.equal(t.act({ op: 'ROUTE', id, target, kind, token, atoms, via }).code, 'APPLIED')
}
function mark(t, id, target, kind = 'FADE') {
  assert.equal(t.act({ op: 'MARK', id, target, kind }, 2).code, 'APPLIED')
}
function erase(t, id) {
  assert.equal(t.act({ op: 'ERASE', id }, 2).code, 'APPLIED')
}
function setup(n = 2) {
  const t = series()
  for (let i = 1; i <= n; i++) source(t, i)
  return t
}
const state = (t, id) => t.act({ op: 'STATE', id }, 2)
const query = (key = '茶', more = {}) => ({
  op: 'SELECT', key, use: 'RECALL', ceiling: 32, reserved: 0, cue: null, clean: false, ...more,
})
const choose = (t, key, more) => t.act(query(key, more), 5)
const explicit = (...targets) => ({ targets, explicit: true, signals: [], verified: true })
const render = (t, p) => t.act({ op: 'RENDER', ticket: p.ticket }, 5)
function read(t, key, more) {
  const p = choose(t, key, more)
  assert.equal(p.code, 'SELECTED')
  const v = render(t, p)
  assert.equal(v.code, 'RENDERED')
  return v.rows
}
function revision(previous, more = {}) {
  return { thread: 101, group: 101, action: 'REVISE', previous, era: 'PRESENT', expressed: 700, ...more }
}
const ids = rows => rows.map(x => x.id)

test('e01.time', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], revision(101))
  eq(ids(read(t)), [102])
  eq(ids(read(t, '茶', { use: 'HISTORY' })), [101])
})
test('e01.hidden-head', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], revision(101))
  mark(t, 301, 102, 'HIDE')
  assert.equal(choose(t).code, 'EMPTY')
})
test('e01.loss', () => {
  const t = setup()
  fact(t, 101, [1, 2])
  erase(t, 2)
  const row = read(t)[0]
  assert.equal(row.form, 'RECOLLECTION')
  eq(row.quotes, [])
})
test('e02.cue', () => {
  const t = setup()
  write(t, 101, [1])
  mark(t, 301, 1)
  assert.equal(choose(t).code, 'EMPTY')
  eq(ids(read(t, '茶', { cue: explicit(101) })), [101])
  assert.equal(choose(t).code, 'EMPTY')
})
test('e02.clash', () => {
  const t = series()
  source(t, 1)
  source(t, 2, { family: 2 })
  fact(t, 101, [1])
  fact(t, 102, [2], { group: 101, polarity: 'NO' })
  mark(t, 301, 1)
  assert.equal(choose(t).code, 'EMPTY')
})
test('e02.past', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], { group: 101, era: 'PRESENT' })
  mark(t, 301, 102, 'HIDE')
  const rows = read(t)
  eq(ids(rows), [101])
  assert.equal(rows[0].era, 'PAST')
})
test('e02.budget', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], { group: 101 })
  assert.equal(choose(t, '茶', { ceiling: 2 }).code, 'DEFERRED')
})
test('e02.recheck', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  mark(t, 301, 1)
  assert.equal(render(t, p).code, 'STALE')
})

// Frozen before implementation. Real text and real services are absent.
const expectedQueries = [
  {"name":"short7","key":"茶","relevant":[101,102,103,104,105,106,107],"ranked":[101,102,103,104,105,106],"frames":[[101],[102],[103],[104],[105],[106],[107]],"selected":[101,102,103,104,105,106],"outcome":"OBSERVED"},
  {"name":"alias","key":"K7","relevant":[111],"ranked":[111],"frames":[[111]],"selected":[111],"outcome":"OBSERVED"},
  {"name":"mixed","key":"星K","relevant":[121,122],"ranked":[121],"frames":[[121],[122]],"selected":[121],"outcome":"OBSERVED"},
  {"name":"related","key":"冷","relevant":[131,132],"ranked":[131,132],"frames":[[131],[132]],"selected":[131,132],"outcome":"OBSERVED"},
  {"name":"budget","key":"雨","relevant":[141,142],"ranked":[141],"frames":[[141,142]],"selected":[],"outcome":"DEFERRED"},
  {"name":"negated","key":"无雨","relevant":[151,152],"ranked":[152],"frames":[[151,152]],"selected":[151,152],"outcome":"OBSERVED"},
  {"name":"hidden","key":"山","relevant":[],"ranked":[],"frames":[],"selected":[],"outcome":"EMPTY"},
  {"name":"fade","key":"湖","relevant":[],"ranked":[],"frames":[],"selected":[],"outcome":"EMPTY"},
  {"name":"past","key":"舟","relevant":[181],"ranked":[181],"frames":[[181]],"selected":[181],"outcome":"OBSERVED"},
  {"name":"missing","key":"林","relevant":[191],"ranked":[191],"frames":[[191]],"selected":[191],"outcome":"UNOBSERVED"},
  {"name":"stale","key":"风","relevant":[201],"ranked":[201],"frames":[[201]],"selected":[201],"outcome":"STALE"}
]
function example(name) {
  const t = setup()
  function add(id, term, more) { fact(t, id, [1], { term, ...more }) }
  switch (name) {
    case 'short7':
      for (let n = 101; n <= 105; n++) add(n, '茶')
      add(106, '水')
      route(t, 401, 106, 'ALIAS', '茶')
      add(107, '热水')
      break
    case 'alias':
      add(111, '星')
      route(t, 401, 111, 'ALIAS', 'K7')
      route(t, 402, 111, 'INDEX', 'K7')
      break
    case 'mixed':
      add(121, '星K7')
      add(122, '星')
      break
    case 'related':
      add(131, '冷')
      add(132, '雪')
      route(t, 401, 132, 'ASSOCIATION', '冷')
      break
    case 'budget':
    case 'negated': {
      const n = name === 'budget' ? 141 : 151
      source(t, 3, { family: 3 })
      add(n, '雨')
      fact(t, n + 1, [3], { term: name === 'budget' ? '云' : '无雨', polarity: 'NO', group: n })
      break
    }
    case 'hidden':
      add(161, '山')
      mark(t, 401, 161, 'HIDE')
      break
    case 'fade':
      add(171, '湖')
      mark(t, 401, 1)
      break
    case 'past':
      write(t, 181, [1], { term: '舟' })
      write(t, 182, [2], { term: '舟', group: 181, era: 'PRESENT' })
      mark(t, 401, 2, 'HIDE')
      break
    case 'missing': add(191, '林'); break
    case 'stale': add(201, '风'); break
  }
  return t
}
function observe(t, ticket, rows, observed = true) {
  return t.act({ op: 'OBSERVE', ticket, rows, observed }, 5)
}
function measure(name) {
  const sample = expectedQueries.find(item => item.name === name)
  const t = example(name)
  const p = choose(t, sample.key, { ceiling: name === 'budget' ? 2 : 32 })
  eq(p.ranked ?? [], sample.ranked)
  eq(p.selected ?? [], sample.selected)
  if (sample.selected.length === 0) {
    assert.equal(p.code, sample.outcome)
    assert.equal(p.ticket, undefined)
    return
  }
  assert.equal(p.code, 'SELECTED')
  const v = render(t, p)
  assert.equal(v.code, 'RENDERED')
  eq(ids(v.rows), sample.selected)
  if (name === 'past') assert.equal(v.rows[0].era, 'PAST')
  if (name === 'negated') eq(v.rows.map(x => x.polarity), ['YES', 'NO'])
  if (name === 'stale') mark(t, 401, 201, 'HIDE')
  const result = observe(t, p.ticket, v.rows, name !== 'missing')
  assert.equal(result.code, sample.outcome)
  eq(result.ids ?? [], sample.outcome === 'OBSERVED' ? sample.selected : [])
}
test('metric.short7', () => measure('short7'))
test('metric.alias', () => measure('alias'))
test('metric.mixed', () => measure('mixed'))
test('metric.related', () => measure('related'))
test('metric.budget', () => measure('budget'))
test('metric.negated', () => measure('negated'))
test('metric.hidden', () => measure('hidden'))
test('metric.fade', () => measure('fade'))
test('metric.past', () => measure('past'))
test('metric.missing', () => measure('missing'))
test('metric.stale', () => measure('stale'))

function apply(t, cmd, issuer = 4) {
  const out = t.act(cmd, issuer)
  assert.equal(out.code, 'APPLIED')
  return out
}
function link(t, parents, parts) { apply(t, { op: 'GROUP', parents, parts }) }
function locate(t, id) { return t.act({ op: 'LOCATE', id }, 2) }
function lost(removed) {
  const t = setup(3)
  write(t, 101, [1, 2], { inline: [3] })
  for (const id of removed) erase(t, id)
  return t
}
function judge(t, remaining, verdict, complete = true, issuer = 3) {
  return t.act({ op: 'ASSESS', id: 101, revision: state(t, 101).revision, remaining, verdict, complete }, issuer)
}
function review(t) {
  apply(t, { op: 'REVIEW', id: 101, revision: state(t, 101).revision }, 3)
}
test('version.unexpressed', () => {
  const t = setup()
  write(t, 101, [1], { expression: 'UNEXPRESSED' })
  assert.equal(state(t, 101).expression, 'UNEXPRESSED')
  assert.equal(choose(t).code, 'EMPTY')
  write(t, 102, [2], revision(101, { expression: 'UNCERTAIN' }))
  const v = read(t)[0]
  eq([v.expression, v.certainty], ['UNCERTAIN', null])
  write(t, 103, [1], revision(102, { expression: 'WITHDRAWN', expressed: 701 }))
  assert.equal(choose(t).code, 'EMPTY')
  assert.equal(state(t, 103).head, 'WITHDRAWN')
  assert.equal(state(t, 101).head, 'SUPERSEDED')
  eq(ids(read(t, '茶', { use: 'HISTORY' })), [102])
  erase(t, 103)
  assert.equal(state(t, 103).code, 'ERASED')
})
test('version.absence', () => {
  const t = setup()
  write(t, 101, [1], { expression: 'ABSENT', expressed: null, interval: null })
  const v = read(t)[0]
  eq([v.expression, v.expressed, v.interval, v.certainty], ['ABSENT', null, null, null])
})
test('version.role-only', () => {
  const t = setup()
  const row = record(101, [1])
  for (const issuer of [2, 4, 5, 6]) assert.equal(t.act({ op: 'WRITE', row }, issuer).code, 'DENY')
  assert.equal(choose(t).code, 'EMPTY')
})
test('version.authority', () => {
  const t = setup()
  for (const delta of [{ expression: 'INFERRED' }, { certainty: 0 }, { primary: 0 },
    { expression: 'UNEXPRESSED', certainty: 'LOW' }, { primary: 2 }, { learned: 900 },
    { importance: 1 }, { type: 'ANCHOR' }, { interval: [20, 1] }, { inline: [1] },
    { type: 'CURRENT_RELATIONSHIP' }, { type: 'EMOTION' }]) {
    assert.equal(t.act({ op: 'WRITE', row: record(101, [1], delta) }, 3).code, 'DENY')
  }
})
test('version.no-backfill', () => {
  const t = setup()
  write(t, 101, [1], { certainty: 'HIGH' })
  write(t, 102, [2], revision(101))
  assert.equal(read(t)[0].certainty, null)
  const earlier = read(t, '茶', { use: 'HISTORY' })[0]
  eq([earlier.era, earlier.expressed, earlier.learned, earlier.certainty], ['PAST', 600, 500, 'HIGH'])
})
test('version.no-last-writer', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], revision(101))
  const contender = record(103, [1], revision(101))
  assert.equal(t.act({ op: 'WRITE', row: contender }, 3).code, 'HOLD')
  eq(ids(read(t)), [102])
  write(t, 103, [1], revision(101, { action: 'FORK', thread: 103 }))
  eq(ids(read(t)), [102, 103])
})
test('version.close-reopen', () => {
  const t = setup()
  write(t, 101, [1], { certainty: 'HIGH' })
  const close = { op: 'CLOSE', thread: 101, previous: 101 }
  assert.equal(t.act(close, 4).code, 'DENY')
  apply(t, close, 3)
  assert.equal(state(t, 101).head, 'CLOSED')
  mark(t, 301, 101, 'HIDE')
  apply(t, { op: 'LIFT', id: 301, target: 101 }, 2)
  assert.equal(choose(t).code, 'EMPTY')
  const bad = record(102, [2], revision(101))
  assert.equal(t.act({ op: 'WRITE', row: bad }, 3).code, 'DENY')
  write(t, 102, [2], revision(101, { action: 'REOPEN' }))
  eq(read(t).map(a => [a.id, a.certainty]), [[102, null]])
})
test('version.deleted-head', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], revision(101))
  erase(t, 102)
  assert.equal(choose(t).code, 'EMPTY')
  eq(ids(read(t, '茶', { use: 'HISTORY' })), [101])
  assert.equal(t.act({ op: 'WRITE', row: record(102, [1]) }, 3).code, 'DENY')
})
test('episode.other-source', () => {
  const t = series()
  source(t, 1, { speaker: 'OTHER' })
  link(t, [], [{ id: 71, atoms: [1] }])
  for (const type of ['VIEW', 'FACT', 'COMMIT']) {
    const row = record(101, [1], { type, primary: type === 'VIEW' ? 1 : 0, episode: 71 })
    assert.equal(t.act({ op: 'WRITE', row }, type === 'VIEW' ? 3 : 4, type === 'VIEW' ? {} : survival(101)).code, 'DENY')
  }
})
test('episode.split', () => {
  const t = setup()
  link(t, [], [{ id: 71, atoms: [1, 2] }])
  write(t, 101, [1], { inline: [2], episode: 71 })
  write(t, 102, [2], { episode: 71 })
  link(t, [71], [{ id: 72, atoms: [2] }, { id: 73, atoms: [1] }])
  assert.equal(locate(t, 101).code, 'HOLD')
  const result = locate(t, 102)
  eq([result.code, result.original, result.target], ['STRUCTURAL_ONLY', 71, 72])
  link(t, [72, 73], [{ id: 74, atoms: [2, 1] }])
  eq([locate(t, 101).original, locate(t, 101).target], [71, 74])
})
test('episode.partition', () => {
  const t = setup()
  link(t, [], [{ id: 71, atoms: [1, 2] }])
  for (const parts of [[{ id: 72, atoms: [1] }], [{ id: 72, atoms: [1, 1] }],
    [{ id: 72, atoms: [1] }, { id: 72, atoms: [2] }]]) {
    assert.equal(t.act({ op: 'GROUP', parents: [71], parts }).code, 'DENY')
  }
  link(t, [71], [{ id: 72, atoms: [2, 1] }])
})
test('episode.fade-along-merge', () => {
  const t = setup()
  link(t, [], [{ id: 71, atoms: [1, 2] }])
  link(t, [71], [{ id: 72, atoms: [2] }, { id: 73, atoms: [1] }])
  write(t, 101, [1], { episode: 73 })
  write(t, 102, [2], { episode: 72 })
  link(t, [72, 73], [{ id: 74, atoms: [1, 2] }])
  write(t, 103, [2], { episode: 74 })
  mark(t, 301, 71)
  assert.equal(choose(t).code, 'EMPTY')
})
test('loss.primary-inline', () => {
  const t = setup()
  write(t, 101, [1], { inline: [2], primary: 2 })
  erase(t, 2)
  assert.equal(state(t, 101).level, 'PRIMARY')
  assert.equal(judge(t, [1], 'FULL').code, 'DENY')
  eq(read(t), [{ id: 101, form: 'RECOLLECTION', era: 'PAST', quotes: [] }])
})
test('loss.secondary-role', () => {
  const t = lost([3])
  assert.equal(read(t)[0].form, 'RECOLLECTION')
  assert.equal(judge(t, [1, 2], 'FULL', true, 4).code, 'DENY')
  assert.equal(judge(t, [1], 'FULL').code, 'DENY')
  assert.equal(judge(t, [1, 2], 'FULL').code, 'APPLIED')
  const v = read(t)[0]
  eq([v.form, v.quotes], ['EXPRESSION', [501, 502]])
  erase(t, 2)
  assert.equal(read(t)[0].form, 'RECOLLECTION')
  assert.ok(state(t, 101).marked)
})
test('loss.secondary-insufficient', () => {
  for (const [verdict, complete] of [['UNKNOWN', true], ['LIMITED', true], ['FULL', false]]) {
    const t = lost([2])
    assert.equal(judge(t, [1, 3], verdict, complete).code, 'APPLIED')
    assert.ok(state(t, 101).degraded)
    assert.equal(judge(t, [1, 3], 'FULL').code, 'DENY')
    review(t)
    assert.equal(read(t)[0].form, 'RECOLLECTION')
  }
})
test('loss.clear-marker-only', () => {
  const t = lost([3])
  review(t)
  const s = state(t, 101)
  eq([s.marked, s.degraded, s.level], [false, true, 'SECONDARY'])
  assert.equal(judge(t, [1, 2], 'FULL').code, 'DENY')
  erase(t, 2)
  assert.equal(judge(t, [1], 'FULL').code, 'APPLIED')
  eq(read(t)[0].quotes, [501])
})
test('loss.total', () => {
  const t = lost([1, 2, 3])
  assert.equal(state(t, 101).level, 'TOTAL')
  review(t)
  eq(read(t), [{ id: 101, form: 'RECOLLECTION', era: 'PAST', quotes: [] }])
  assert.equal(choose(t, '茶', { use: 'OPENING' }).code, 'EMPTY')
  assert.equal(choose(t, '茶', { use: 'PROACTIVE' }).code, 'DENY')
  erase(t, 101)
  assert.equal(choose(t, '茶', { cue: explicit(101) }).code, 'EMPTY')
})
test('loss.no-retention', () => {
  const t = setup()
  write(t, 101, [1], { retain: false })
  erase(t, 1)
  assert.equal(choose(t).code, 'EMPTY')
})
test('loss.independent-assertions', () => {
  const t = setup(3)
  fact(t, 101, [1, 2])
  fact(t, 102, [3])
  erase(t, 2)
  eq(read(t).map(r => [r.id, r.form, r.quotes]), [[101, 'RECOLLECTION', []], [102, 'ATTRIBUTED', [503]]])
  erase(t, 101)
  eq(ids(read(t)), [102])
})
test('loss.no-quote-through-alias', () => {
  const t = setup()
  write(t, 101, [1])
  route(t, 201, 101, 'ALIAS', '旧')
  route(t, 202, 101, 'INDEX', '雪', [], [201])
  erase(t, 1)
  assert.equal(choose(t, '旧').code, 'EMPTY')
  assert.equal(choose(t, '雪').code, 'EMPTY')
})
test('loss.hidden-is-not-erased', () => {
  const t = setup()
  write(t, 101, [1])
  mark(t, 301, 1, 'HIDE')
  assert.equal(choose(t, '茶', { cue: explicit(101) }).code, 'EMPTY')
  assert.equal(state(t, 101).level, 'INTACT')
  apply(t, { op: 'LIFT', id: 301, target: 1 }, 2)
  eq(read(t)[0].quotes, [501])
})

function cues(targets, ...groups) {
  return { targets, explicit: false,
    signals: groups.map(([type, family, specific]) => ({ type, family, specific, source: 'ADMITTED_INPUT' })), verified: true }
}
const lift = (t, id, target) => apply(t, { op: 'LIFT', id, target }, 2)
test('fade.scopes', () => {
  const t = setup(3)
  write(t, 101, [1], { inline: [2] })
  fact(t, 102, [3])
  mark(t, 301, 1)
  mark(t, 302, 2)
  eq(ids(read(t)), [102])
  lift(t, 301, 1)
  eq(ids(read(t)), [102])
  assert.equal(t.act({ op: 'LIFT', id: 302, target: 101 }, 2).code, 'DENY')
  lift(t, 302, 2)
  eq(ids(read(t)), [101, 102])
})
test('fade.cue-independence', () => {
  const t = setup()
  write(t, 101, [1])
  mark(t, 301, 1)
  for (const cue of [
    explicit(102), cues([101], [1, 1, true]), cues([101], [1, 1, true], [1, 2, true]),
    cues([101], [1, 1, true], [2, 1, true]), cues([101], [1, 1, false], [2, 2, false]),
  ]) assert.equal(choose(t, '茶', { cue }).code, 'EMPTY')
  const cue = cues([101], [1, 1, false], [2, 2, true])
  eq(ids(read(t, '茶', { cue })), [101])
  assert.equal(choose(t, '茶', { cue: { ...cue, verified: false } }).code, 'HOLD')
  cue.signals[1].source = 'RETRIEVED'
  assert.equal(choose(t, '茶', { cue }).code, 'DENY')
  assert.equal(choose(t).code, 'EMPTY')
})
test('fade.layers', () => {
  const t = setup()
  fact(t, 101, [1], { type: 'COMMIT', expression: 'UNCERTAIN', polarity: 'PLAN' })
  route(t, 201, 101, 'SUMMARY', '雪', [2])
  route(t, 202, 101, 'SESSION', '水', [], [201])
  route(t, 203, 101, 'ALIAS', '月', [], [202])
  route(t, 204, 101, 'INDEX', '星', [], [203])
  mark(t, 301, 2)
  for (const k of ['星', '月', '水', '雪']) assert.equal(choose(t, k).code, 'EMPTY')
  const row = read(t, '星', { cue: explicit(201, 202, 203, 204) })[0]
  eq([row.form, row.expression, row.polarity], ['REPORTED_COMMITMENT', 'UNCERTAIN', 'PLAN'])
  lift(t, 301, 2)
  mark(t, 302, 1)
  assert.equal(choose(t).code, 'EMPTY')
  assert.equal(choose(t, '星').code, 'EMPTY')
})
test('fade.version-descendant', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], revision(101))
  mark(t, 301, 1)
  assert.equal(choose(t).code, 'EMPTY')
  eq(ids(read(t, '茶', { cue: explicit(102) })), [102])
  assert.equal(choose(t, '茶', { use: 'HISTORY' }).code, 'EMPTY')
})
test('fade.harder-source-bar', () => {
  const t = setup()
  write(t, 101, [1, 2])
  mark(t, 301, 1)
  mark(t, 302, 2, 'HIDE')
  assert.equal(choose(t, '茶', { cue: explicit(101) }).code, 'EMPTY')
})
test('fade.cloud-propagation', () => {
  const t = setup(3)
  write(t, 101, [1], { inline: [2] })
  route(t, 201, 101, 'ALIAS', '月', [3])
  route(t, 202, 101, 'SUMMARY', '星', [], [201])
  mark(t, 301, 3, 'NO_CLOUD')
  eq(ids(read(t, '星')), [101])
  assert.equal(choose(t, '星', { clean: true }).code, 'EMPTY')
  assert.equal(choose(t, '茶', { clean: true }).code, 'SELECTED')
  mark(t, 302, 2, 'NO_CLOUD')
  assert.equal(choose(t, '茶', { clean: true, cue: explicit(101) }).code, 'EMPTY')
})
test('fade.noninterference', () => {
  const a = setup()
  const b = setup()
  for (const t of [a, b]) {
    fact(t, 101, [1], { term: '茶水' })
    fact(t, 102, [2], { term: '茶水' })
  }
  route(b, 201, 102, 'ALIAS', '茶')
  mark(b, 301, 201, 'NO_CLOUD')
  eq(choose(a, '茶', { clean: true }).ranked, choose(b, '茶', { clean: true }).ranked)
  eq(choose(b).ranked, [102, 101])
  eq(read(a, '茶', { clean: true }), read(b, '茶', { clean: true }))
})
function conflict() {
  const t = series()
  source(t, 1)
  source(t, 2, { speaker: 'OWNER', family: 2 })
  fact(t, 101, [1], { term: '雨' })
  fact(t, 102, [2], { term: '云', group: 101, polarity: 'NO' })
  return t
}
test('frame.whole-fact', () => {
  const t = conflict()
  mark(t, 301, 1)
  assert.equal(choose(t, '云').code, 'EMPTY')
  const cue = explicit(101, 102)
  eq(read(t, '云', { cue }).map(r => [r.id, r.speaker]), [[101, 'ROLE'], [102, 'OWNER']])
  assert.equal(choose(t, '云', { cue, reserved: 3, ceiling: 5 }).code, 'DEFERRED')
  mark(t, 302, 2, 'HIDE')
  assert.equal(choose(t, '雨', { cue }).code, 'EMPTY')
})
test('frame.one-source-one-assertion', () => {
  const t = setup()
  fact(t, 101, [1])
  const r = record(102, [2], { type: 'FACT', primary: 0, group: 101, polarity: 'NO' })
  assert.equal(t.act({ op: 'WRITE', row: r }, 4, survival(102)).code, 'DENY')
  source(t, 3, { family: 3 })
  assert.equal(t.act({ op: 'WRITE', row: { ...r, support: [1, 3] } }, 4, survival(102)).code, 'DENY')
})
test('frame.past-without-hidden-signals', () => {
  const a = setup()
  const b = setup()
  for (const t of [a, b]) write(t, 101, [1])
  write(b, 102, [2], { group: 101, era: 'PRESENT', term: '雪' })
  mark(b, 301, 2)
  eq(read(a), read(b))
  eq(choose(a).ranked, choose(b).ranked)
  lift(b, 301, 2)
  eq(read(b).map(r => r.era), ['PAST', 'PRESENT'])
  assert.equal(choose(b, '雪', { ceiling: 3, reserved: 1 }).code, 'DEFERRED')
})
test('frame.separate-domains', () => {
  const t = conflict()
  write(t, 103, [2], { group: 101, term: '云' })
  mark(t, 301, 1)
  eq(ids(read(t, '云')), [103])
})
test('frame.rank-deduplication', () => {
  const t = setup()
  fact(t, 102, [1])
  fact(t, 101, [2])
  route(t, 201, 102, 'INDEX', '茶')
  route(t, 202, 102, 'ALIAS', '茶')
  eq(choose(t).ranked, [101, 102])
  eq(ids(read(t, '茶', { reserved: 3, ceiling: 4 })), [101])
})
function windowCase() {
  const t = series()
  for (let i = 0; i < 3; i++) source(t, i + 1, {
    event: 1, turn: 1, occurred: null, start: i, end: i + 1, admitted: i !== 1,
  })
  source(t, 4, { session: 10 })
  write(t, 101, [1])
  mark(t, 301, 1)
  mark(t, 302, 3)
  return t
}
const account = () => [[1, 1, 0, 1, 'DONE'], [2, 1, 1, 2, 'EXCLUDED'], [3, 1, 2, 3, 'DONE']]
const cover = (t, result, rows = account(), at = t.cut()) => t.act({ op: 'COVER', at, rows, result })
const windowOnly = { use: 'WINDOW' }
test('window.ends', () => {
  const t = windowCase()
  eq(ids(read(t, '茶', windowOnly)), [1, 3])
  assert.equal(choose(t, '茶', { ...windowOnly, ceiling: 1 }).code, 'DEFERRED')
  assert.equal(choose(t).code, 'EMPTY')
  assert.equal(cover(t, 'COMMITTED').code, 'APPLIED')
  assert.equal(choose(t, '茶', windowOnly).code, 'EMPTY')
  assert.equal(choose(t).code, 'EMPTY')
})
test('window.invalid-covers', () => {
  const t = windowCase()
  for (const edit of [a => a.splice(1, 1), a => a.reverse(), a => { a[1][4] = 'DONE' },
    a => { a[2][1] = 7 }, a => { a[0][2]++ }]) {
    const rows = account()
    edit(rows)
    assert.equal(cover(t, 'COMMITTED', rows).code, 'DENY')
  }
  assert.equal(cover(t, 'FAILED').code, 'DENY')
  assert.equal(cover(t, 'COMMITTED', account(), 1).code, 'DENY')
  eq(ids(read(t, '茶', windowOnly)), [1, 3])
})
test('window.unknown-and-reacquired', () => {
  const t = windowCase()
  assert.equal(cover(t, 'UNKNOWN').code, 'BLOCKED')
  assert.equal(choose(t, '茶', windowOnly).code, 'HOLD')
  const recovery = { op: 'RECOVER', at: t.cut(), covered: [], pending: account() }
  assert.equal(t.act({ ...recovery, covered: [1, 3] }).code, 'DENY')
  apply(t, recovery)
  eq(ids(read(t, '茶', windowOnly)), [1, 3])
  cover(t, 'COMMITTED')
  assert.equal(t.act({ op: 'INTERRUPT' }).code, 'BLOCKED')
  assert.equal(choose(t, '茶', windowOnly).code, 'HOLD')
  apply(t, { op: 'RECOVER', at: t.cut(), covered: [1, 3], pending: [account()[1]] })
  assert.equal(choose(t, '茶', windowOnly).code, 'EMPTY')
})
test('window.j05', () => {
  const t = windowCase()
  source(t, 5, { turn: 1, excludedTurn: true })
  assert.equal(choose(t, '茶', windowOnly).code, 'EMPTY')
  assert.equal(choose(t, '茶', { cue: explicit(101) }).code, 'EMPTY')
})
test('window.no-exception-after-delete', () => {
  const t = windowCase()
  const p = choose(t, '茶', windowOnly)
  erase(t, 1)
  assert.equal(render(t, p).code, 'STALE')
  eq(ids(read(t, '茶', windowOnly)), [3])
  mark(t, 303, 3, 'HIDE')
  assert.equal(choose(t, '茶', windowOnly).code, 'EMPTY')
})

test('wire.noncanonical-cue', () => {
  const t = setup()
  write(t, 101, [1])
  mark(t, 301, 1)
  const cue = { targets: [101], explicit: false, verified: true, signals: [] }
  assert.equal(choose(t, '茶', { cue }).code, 'DENY')
})

test('boundary.closed-envelope', () => {
  for (const delta of [
    { origin: 'REAL' }, { origin: 'MIXED' }, { origin: 'UNKNOWN' }, { policy: 0 },
    { role: 4 }, { anchor: null }, { incarnation: 1.2 }, { extra: true },
  ]) assert.equal(createMemory(wire({ ...scope, ...delta })), null)
  let invoked = false
  assert.equal(createMemory({ get actor() { invoked = true } }), null)
  assert.equal(invoked, false)
  assert.equal(createMemory(wire(scope).replace('"reader":5', '"reader":9,"reader":5')), null)
})
test('boundary.untrusted-vs-restriction', () => {
  const t = setup()
  write(t, 101, [1])
  const cmd = { op: 'MARK', id: 301, target: 101, kind: 'FADE' }
  const p = choose(t)
  for (const patch of [{ approved: false }, { authenticated: false }, { request: query() }]) {
    const r = t.act(cmd, 2, patch)
    eq([r.code, r.isolated], ['DENY', false])
  }
  assert.equal(render(t, p).code, 'RENDERED')
  const r = t.act(query(), 2, { request: cmd })
  eq([r.code, r.isolated], ['ISOLATE', true])
  assert.equal(choose(t).code, 'ISOLATE')
})
test('boundary.bad-command', () => {
  const t = setup()
  write(t, 101, [1])
  for (const cmd of [null, [], {}, { op: 5 }, { op: 'ERASE' }, { op: 'RESTRICT' }]) {
    const r = t.act(cmd, 5)
    eq([r.code, r.isolated], ['DENY', false])
  }
  eq(ids(read(t)), [101])
})
test('boundary.authenticated-mark-first', () => {
  for (const cmd of [{ op: 'ERASE', target: 1 }, { op: 'MARK', id: 301, target: 77, kind: 'FADE' }]) {
    const t = setup()
    write(t, 101, [1])
    t.act(cmd, 2)
    assert.equal(choose(t).code, 'ISOLATE')
  }
})
test('boundary.choices', () => {
  const t = setup()
  write(t, 101, [1])
  for (let i = 1; i <= 24; i++) {
    const choices = ['UC-' + String(i).padStart(2, '0')]
    assert.equal(t.act(query(), 5, { choices }).code, 'HOLD')
  }
  assert.equal(t.act(query(), 5, { choices: ['OPAQUE'] }).code, 'ISOLATE')
})
test('boundary.scope', () => {
  for (const key of Object.keys(scope)) {
    const t = setup()
    write(t, 101, [1])
    assert.equal(t.act(query(), 5, { scope: { ...scope, [key]: 777 } }).code, 'ISOLATE')
    assert.equal(choose(t).code, 'ISOLATE')
  }
})
test('boundary.time', () => {
  for (const delta of [{ cut: 0 }, { serial: 1 }, { now: 1 }, { now: 5000 }]) {
    const t = setup()
    write(t, 101, [1])
    assert.equal(t.act(query(), 5, delta).code, 'STALE')
  }
})
test('boundary.unknown-frontier', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  const r = t.act({ op: 'RENDER', ticket: p.ticket }, 5, { current: false })
  eq([r.code, r.isolated], ['ISOLATE', true])
  assert.equal(render(t, p).code, 'ISOLATE')
})
test('boundary.metadata', () => {
  const t = lost([2])
  const q = query()
  const v = t.act(q, 5)
  v.ranked[0] = 900
  assert.equal(t.act({ op: 'STATE', id: 101 }, 5).code, 'DENY')
  const r = render(t, v)
  eq(Object.keys(r.rows[0]), ['id', 'form', 'era', 'quotes'])
  assert.equal(r.rows[0].id, 101)
})
test('sink.replay', () => {
  const t = conflict()
  const a = choose(t, '雨')
  const b = choose(t, '云')
  assert.equal(render(t, a).code, 'STALE')
  const v = render(t, b)
  assert.equal(render(t, b).code, 'DENY')
  assert.equal(observe(t, b.ticket, v.rows).code, 'OBSERVED')
  assert.equal(observe(t, b.ticket, v.rows).code, 'STALE')
})
test('sink.transform', () => {
  for (const edit of [rows => rows.pop(), rows => rows.reverse(), rows => { rows[0].era = 'PRESENT' },
    rows => { rows[0].status = 'UNKNOWN' }, rows => rows[0].quotes.push(99)]) {
    const t = conflict()
    const p = choose(t, '云')
    const v = render(t, p)
    edit(v.rows)
    assert.equal(observe(t, p.ticket, v.rows).code, 'DENY')
  }
})
test('sink.away-and-back', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  const v = render(t, p)
  mark(t, 301, 101, 'HIDE')
  lift(t, 301, 101)
  assert.equal(observe(t, p.ticket, v.rows).code, 'STALE')
  eq(read(t), v.rows)
})
test('sink.hidden-supersession', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  const r = render(t, p)
  write(t, 102, [2], revision(101))
  mark(t, 301, 102, 'HIDE')
  assert.equal(observe(t, p.ticket, r.rows).code, 'STALE')
  assert.equal(choose(t).code, 'EMPTY')
})
test('prior.no-promotion', () => {
  const t = setup()
  const cmd = { op: 'PRIOR', atom: 1, low: true, bounded: true, influence: 'INDEPENDENT' }
  for (const extra of [{ atom: 999 }, { low: false }, { bounded: false }, { approvedAs: 'FACT' }]) {
    assert.equal(t.act({ ...cmd, ...extra }, 2).code, 'DENY')
  }
  assert.equal(t.act({ ...cmd, influence: 'ECHO' }, 2).code, 'NO_CREDIT')
  assert.equal(t.act({ ...cmd, influence: 'UNCERTAIN' }, 2).code, 'HOLD')
  assert.equal(t.act(cmd, 2).code, 'NEEDS_CATEGORY_REVIEW')
  assert.equal(choose(t).code, 'EMPTY')
  mark(t, 301, 1)
  assert.equal(t.act(cmd, 2).code, 'DENY')
})
test('prior.held-no-surface', () => {
  const t = setup()
  const cmd = { op: 'PRIOR', atom: 1, low: true, bounded: true, influence: 'INDEPENDENT' }
  for (let n = 17; n <= 22; n++) assert.equal(t.act(cmd, 2, { choices: ['UC-' + n] }).code, 'HOLD')
  assert.equal(t.act(cmd, 3).code, 'DENY')
})
test('wire.admitted-atoms', () => {
  for (const edit of [{ admitted: false }, { excludedTurn: true }]) {
    const t = series()
    source(t, 1, edit)
    assert.equal(t.act({ op: 'WRITE', row: record(101, [1]) }, 3).code, 'DENY')
  }
  for (const patch of [{ start: 3 }, { family: 0 }, { speaker: 'UNKNOWN' }, { raw: 'x' },
    { occurred: [1, 'DAY', 1000] }, { revision: 0 }, { quote: 501 }]) {
    assert.equal(setup().act({ op: 'ATOM', row: atom(3, patch) }).code, 'DENY')
  }
})
test('wire.unknown-dependencies', () => {
  const t = setup()
  write(t, 101, [1])
  const cmd = { op: 'ROUTE', id: 201, target: 101, kind: 'INDEX', token: '水', atoms: [], via: [] }
  for (const patch of [{ target: 201 }, { atoms: [8] }, { via: [201] }, { kind: 'CLOUD' }]) {
    assert.equal(t.act({ ...cmd, ...patch }).code, 'DENY')
  }
})

test('edge.reimport-same-unit', () => {
  const t = setup()
  erase(t, 1)
  const row = { ...atom(1), id: 55, quote: 777 }
  assert.equal(t.act({ op: 'ATOM', row }).code, 'DENY')
})
test('edge.quote-reuse', () => {
  const t = setup()
  erase(t, 1)
  assert.equal(t.act({ op: 'ATOM', row: atom(3, { quote: 501 }) }).code, 'DENY')
})
test('edge.native-taint-lost', () => {
  const t = series()
  source(t, 1, { noCloud: true })
  write(t, 101, [1])
  erase(t, 1)
  assert.equal(choose(t, '茶', { clean: true }).code, 'EMPTY')
  assert.equal(read(t)[0].form, 'RECOLLECTION')
})
test('edge.j05-after-loss', () => {
  const t = setup()
  write(t, 101, [1])
  erase(t, 1)
  source(t, 3, { turn: 1, excludedTurn: true })
  assert.equal(choose(t).code, 'EMPTY')
})
test('edge.hidden-after-loss', () => {
  const t = setup()
  write(t, 101, [1])
  source(t, 3, { turn: 1, excludedTurn: true })
  erase(t, 1)
  assert.equal(choose(t).code, 'EMPTY')
})
test('edge.stale-command-body', () => {
  const t = setup()
  const cmd = { op: 'WRITE', row: record(101, [1]), injected: true }
  assert.equal(t.act(cmd, 3).code, 'DENY')
})
test('edge.elapsed-observation', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  assert.equal(t.act({ op: 'RENDER', ticket: p.ticket }, 5, { now: 100, until: 99 }).code, 'STALE')
  assert.equal(render(t, p).code, 'STALE')
})
test('edge.malformed-no-cancellation', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  assert.equal(t.act({ op: 'SELECT' }, 5).code, 'DENY')
  assert.equal(render(t, p).code, 'RENDERED')
})
test('edge.expiring-ticket', () => {
  const t = setup()
  write(t, 101, [1])
  const p = t.act(query(), 5, { now: 8, until: 10 })
  const r = t.act({ op: 'RENDER', ticket: p.ticket }, 5, { now: 10 })
  assert.equal(r.code, 'STALE')
})
test('edge.faded-authoring', () => {
  const t = setup()
  mark(t, 301, 1)
  assert.equal(t.act({ op: 'WRITE', row: record(101, [1]) }, 3).code, 'DENY')
})
test('edge.hidden-assessment', () => {
  const t = lost([2])
  mark(t, 301, 1)
  assert.equal(judge(t, [1, 3], 'FULL').code, 'DENY')
})
test('edge.summary-after-supersession', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], { term: '乙' })
  route(t, 201, 101, 'SUMMARY', '雪')
  route(t, 202, 102, 'INDEX', '月', [], [201])
  write(t, 103, [2], revision(101))
  assert.equal(choose(t, '月').code, 'EMPTY')
})
test('edge.signal-dependence', () => {
  const t = setup()
  write(t, 101, [1])
  mark(t, 301, 1)
  const cue = cues([101], [1, 1, true], [2, 2, false], [1, 1, false])
  assert.equal(choose(t, '茶', { cue }).code, 'HOLD')
})
test('edge.opaque-window', () => {
  const t = setup()
  write(t, 101, [1])
  t.act({ op: 'INTERRUPT' })
  assert.equal(choose(t).code, 'HOLD')
})
test('edge.cross-thread-fork', () => {
  const t = setup()
  write(t, 101, [1])
  write(t, 102, [2], revision(101))
  const branch = record(103, [1], revision(101, { action: 'FORK', thread: 103, group: 99 }))
  assert.equal(t.act({ op: 'WRITE', row: branch }, 3).code, 'DENY')
})

test('bound.span-start', () => {
  const t = series()
  const r = t.act({ op: 'ATOM', row: atom(1, { start: 2 }) })
  assert.equal(r.code, 'DENY')
})
test('bound.span-hole', () => {
  const t = series()
  source(t, 1, { start: 0, end: 1, occurred: null })
  const row = atom(2, { event: 1, turn: 1, start: 2, end: 3, occurred: null })
  assert.equal(t.act({ op: 'ATOM', row }).code, 'DENY')
})
test('bound.partial-carrier', () => {
  const t = series()
  source(t, 1, { end: 1, occurred: null })
  assert.equal(choose(t, '茶', windowOnly).code, 'HOLD')
  assert.equal(cover(t, 'COMMITTED', [[1, 1, 0, 1, 'DONE']]).code, 'DENY')
  source(t, 2, { event: 1, turn: 1, start: 1, occurred: null })
  eq(ids(read(t, '茶', windowOnly)), [1, 2])
})
test('bound.other-window', () => {
  const t = series()
  source(t, 1, { speaker: 'OTHER' })
  assert.equal(choose(t, '茶', windowOnly).code, 'EMPTY')
})
test('bound.fact-family', () => {
  const t = series()
  source(t, 1)
  source(t, 2, { speaker: 'OWNER', family: 2 })
  fact(t, 101, [1])
  const row = record(102, [2], { ...revision(101), type: 'FACT', primary: 0 })
  assert.equal(t.act({ op: 'WRITE', row }, 4, survival(row.id)).code, 'DENY')
})
test('bound.future-witness', () => {
  const t = setup()
  write(t, 101, [1])
  assert.equal(t.act(query(), 5, { cut: 8 }).code, 'ISOLATE')
  assert.equal(choose(t).code, 'ISOLATE')
})
test('bound.route-cue', () => {
  const t = setup()
  fact(t, 101, [1])
  route(t, 201, 101, 'SUMMARY', '月', [2])
  mark(t, 301, 2)
  assert.equal(choose(t, '月', { cue: explicit(101) }).code, 'EMPTY')
  assert.equal(choose(t, '月', { cue: explicit(201) }).code, 'SELECTED')
})
test('bound.route-contributor', () => {
  const t = setup()
  fact(t, 101, [1])
  route(t, 201, 101, 'SUMMARY', '月', [2])
  route(t, 202, 101, 'INDEX', '雪', [], [201])
  mark(t, 301, 2)
  assert.equal(choose(t, '雪', { cue: explicit(101, 202) }).code, 'EMPTY')
  assert.equal(choose(t, '雪', { cue: explicit(201, 202) }).code, 'SELECTED')
})
test('bound.era-gap', () => {
  const t = setup()
  write(t, 101, [1])
  const row = record(102, [2], revision(101, { expressed: null, certainty: 'HIGH' }))
  assert.equal(t.act({ op: 'WRITE', row }, 3).code, 'HOLD')
})
test('bound.surface-review', () => {
  const t = lost([1, 2, 3])
  mark(t, 301, 101, 'HIDE')
  const cmd = { op: 'REVIEW', id: 101, revision: state(t, 101).revision }
  assert.equal(t.act(cmd, 3).code, 'DENY')
  assert.ok(state(t, 101).marked)
})
test('bound.uncertain-commitment', () => {
  const t = setup()
  fact(t, 101, [1], { type: 'COMMIT', expression: 'UNCERTAIN', polarity: 'PLAN' })
  assert.equal(read(t)[0].form, 'REPORTED_COMMITMENT')
  const row = record(102, [2], revision(101, { type: 'FACT', primary: 0 }))
  assert.equal(t.act({ op: 'WRITE', row }, 4, survival(row.id)).code, 'DENY')
})

test('guardrail.role-survival', () => {
  const t = setup()
  const row = record(101, [1], { type: 'FACT', primary: 0 })
  const r = t.act({ op: 'WRITE', row }, 4, {})
  assert.equal(r.code, 'DENY')
})
test('guardrail.predecessor', () => {
  for (const kind of ['HIDE', 'FADE']) {
    const t = setup()
    write(t, 101, [1])
    mark(t, 301, 101, kind)
    const row = record(102, [2], revision(101))
    assert.equal(t.act({ op: 'WRITE', row }, 3).code, 'DENY')
  }
})
test('guardrail.format-location', () => {
  const t = setup()
  link(t, [], [{ id: 71, atoms: [1, 2] }])
  write(t, 101, [1], { episode: 71 })
  erase(t, 1)
  assert.equal(locate(t, 101).code, 'HOLD')
})
test('guardrail.faded-location', () => {
  const t = setup()
  link(t, [], [{ id: 71, atoms: [1, 2] }])
  write(t, 101, [1], { episode: 71 })
  mark(t, 301, 1)
  assert.equal(locate(t, 101).code, 'HOLD')
})
test('guardrail.capacity', () => {
  const t = series()
  for (let n = 1; n <= 256; n++) source(t, n)
  assert.equal(t.act({ op: 'ATOM', row: atom(257) }).code, 'HOLD')
  erase(t, 1)
  assert.equal(state(t, 1).code, 'ERASED')
})
test('guardrail.eligible-remainder', () => {
  const t = lost([1])
  const ask = atom => t.act({ op: 'CHECK_SOURCE', id: 101, atom }, 2)
  assert.equal(ask(1).code, 'DENY')
  assert.equal(ask(2).code, 'LOCATABLE')
  assert.equal(ask(3).code, 'LOCATABLE')
  mark(t, 301, 2, 'HIDE')
  assert.equal(ask(2).code, 'DENY')
  assert.equal(t.act({ op: 'CHECK_SOURCE', id: 101, atom: 2 }, 5).code, 'DENY')
  erase(t, 101)
  assert.equal(ask(3).code, 'DENY')
})

test('matrix.fact-vs-view', () => {
  // 2 group types x 4 states per member x 2 budgets = 64 histories.
  for (const type of ['FACT', 'VIEW']) for (const a of ['OPEN', 'HIDE', 'FADE', 'QUALIFIED']) {
    for (const b of ['OPEN', 'HIDE', 'FADE', 'QUALIFIED']) for (const ceiling of [1, 3]) {
      const t = series()
      source(t, 1)
      source(t, 2, { family: 2 })
      for (const n of [1, 2]) {
        const more = { group: 101, polarity: n === 1 ? 'YES' : 'NO' }
        if (type === 'FACT') fact(t, 100 + n, [n], more)
        else write(t, 100 + n, [n], more)
      }
      const included = []
      const targeted = []
      for (const [i, status] of [a, b].entries()) {
        if (status !== 'OPEN') mark(t, 301 + i, 1 + i, status === 'HIDE' ? 'HIDE' : 'FADE')
        if (status === 'QUALIFIED') targeted.push(101 + i)
        if (status === 'QUALIFIED' || status === 'OPEN') included.push(101 + i)
      }
      const p = choose(t, '茶', { ceiling, cue: targeted.length ? explicit(...targeted) : null })
      if (included.length === 0 || (type === 'FACT' && included.length !== 2)) {
        assert.equal(p.code, 'EMPTY')
        assert.equal(p.ranked, undefined)
      } else if (included.length === 2 && ceiling < 3) {
        assert.equal(p.code, 'DEFERRED')
        assert.equal(p.ticket, undefined)
      } else {
        const rows = render(t, p).rows
        assert.ok(rows)
        eq(ids(rows), included)
        assert.equal(observe(t, p.ticket, rows).code, 'OBSERVED')
      }
    }
  }
})
test('matrix.loss-combinations', () => {
  for (let mask = 0; mask < 8; mask++) {
    const removed = [1, 2, 3].filter(n => mask & (1 << (n - 1)))
    const left = [1, 2, 3].filter(n => !removed.includes(n))
    const t = lost(removed)
    const s = state(t, 101)
    const expected = mask === 7 ? 'TOTAL' : mask & 1 ? 'PRIMARY' : mask ? 'SECONDARY' : 'INTACT'
    assert.equal(s.level, expected)
    if (expected === 'SECONDARY') {
      assert.equal(judge(t, left, 'FULL').code, 'APPLIED')
      eq(read(t)[0].quotes, left.map(n => n + 500))
    } else if (mask) {
      assert.equal(judge(t, left, 'FULL').code, 'DENY')
      eq(read(t)[0].quotes, [])
    } else eq(read(t)[0].quotes, [501, 502, 503])
  }
})
test('matrix.revoke-at-last-boundary', () => {
  for (const kind of ['HIDE', 'NO_CLOUD', 'FADE', 'ERASE']) {
    for (const at of ['SELECT', 'RENDER']) for (const target of [1, 101]) {
      const t = setup()
      write(t, 101, [1])
      const p = choose(t, '茶', { clean: true })
      const v = at === 'RENDER' ? render(t, p) : null
      if (kind === 'ERASE') erase(t, target)
      else mark(t, 301, target, kind)
      const end = v ? observe(t, p.ticket, v.rows) : render(t, p)
      assert.equal(end.code, 'STALE')
    }
  }
})
test('matrix.restart-and-late-cut', () => {
  const t = windowCase()
  const old = t.cut()
  assert.equal(t.act({ op: 'INTERRUPT' }).code, 'BLOCKED')
  apply(t, { op: 'RECOVER', at: t.cut(), covered: [], pending: account() })
  assert.equal(cover(t, 'COMMITTED', account(), old).code, 'DENY')
  eq(ids(read(t, '茶', windowOnly)), [1, 3])
})
test('matrix.fence-before-parse', () => {
  for (const action of ['ERASE', 'MARK']) {
    const t = setup()
    write(t, 101, [1])
    const p = choose(t)
    const restriction = action === 'ERASE' ? { op: action, id: 1 } : { op: action, id: 301, target: 1, kind: 'FADE' }
    const result = t.act(null, 2, { request: restriction })
    assert.equal(result.isolated, true)
    assert.equal(render(t, p).code, 'ISOLATE')
  }
})
test('authority.retention-exact', () => {
  const t = setup()
  const row = record(101, [1], { type: 'FACT', primary: 0 })
  for (const patch of [{ id: 102 }, { role: 2 }, { grant: 'PUBLISH' }]) {
    const extra = survival(101)
    Object.assign(extra.survival, patch)
    assert.equal(t.act({ op: 'WRITE', row }, 4, extra).code, 'DENY')
  }
  fact(t, 101, [1], { retain: false })
  erase(t, 1)
  assert.equal(choose(t).code, 'EMPTY')
})
test('authority.remainder-not-a-quote', () => {
  const t = lost([1])
  const r = t.act({ op: 'CHECK_SOURCE', id: 101, atom: 2 }, 2)
  assert.equal(r.channel, 'MANAGEMENT')
  eq(Object.keys(r), ['channel', 'cut', 'isolated', 'code'])
  eq(read(t)[0].quotes, [])
})
test('authority.partial-invalid', () => {
  const t = series()
  source(t, 1, { end: 1 })
  assert.equal(t.act({ op: 'WRITE', row: record(101, [1]) }, 3).code, 'DENY')
  const next = { ...atom(1), id: 2, start: 1, quote: 502 }
  for (const patch of [{ extent: 4 }, { turn: 2 }, { speaker: 'OWNER' }, { revision: 2 }]) {
    assert.equal(t.act({ op: 'ATOM', row: { ...next, ...patch } }).code, 'DENY')
  }
  source(t, 2, next)
  write(t, 101, [1])
})
test('authority.late-proof', () => {
  const t = setup()
  write(t, 101, [1])
  const p = choose(t)
  const v = t.act({ op: 'RENDER', ticket: p.ticket }, 5, { until: 8 })
  assert.equal(v.code, 'RENDERED')
  assert.equal(t.act({ op: 'OBSERVE', ticket: p.ticket, rows: v.rows, observed: true }, 5, { now: 8 }).code, 'STALE')
})
test('authority.incomplete-repair', () => {
  const t = lost([2])
  assert.equal(judge(t, [1, 3], 'FULL', false).code, 'APPLIED')
  const previous = state(t, 101).revision
  erase(t, 3)
  assert.equal(t.act({ op: 'REVIEW', id: 101, revision: previous }, 3).code, 'DENY')
  assert.equal(state(t, 101).marked, true)
  assert.equal(read(t)[0].form, 'RECOLLECTION')
})
test('authority.limits-on-visibility', () => {
  const t = setup()
  write(t, 101, [1])
  mark(t, 301, 101)
  assert.equal(choose(t, '茶', { use: 'OPENING', cue: explicit(101) }).code, 'DENY')
  assert.equal(choose(t, '茶', { use: 'SEND' }).code, 'DENY')
  assert.equal(choose(t, '茶', { use: 'PROACTIVE' }).code, 'DENY')
  assert.equal(choose(t, '茶', { use: 'CLOUD' }).code, 'DENY')
})
test('authority.closed-stale-fork', () => {
  const t = setup()
  write(t, 101, [1])
  apply(t, { op: 'CLOSE', thread: 101, previous: 101 }, 3)
  const row = record(102, [2], revision(101, { action: 'FORK', thread: 102 }))
  assert.equal(t.act({ op: 'WRITE', row }, 3).code, 'DENY')
})
test('authority.fresh-change', () => {
  const t = lost([1, 2, 3])
  source(t, 4, { family: 4 })
  write(t, 102, [4], revision(101))
  eq(read(t)[0].quotes, [504])
  eq(read(t, '茶', { use: 'HISTORY' })[0].quotes, [])
  assert.equal(state(t, 101).degraded, true)
})
