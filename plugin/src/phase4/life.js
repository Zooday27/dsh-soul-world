import { requireWorld } from '../phase2/ledger.js'
import { snapshot, authorize } from '../phase2/policy.js'
import { settings, schedule, rhythm, dateAt, delay, day, hour } from './calendar.js'
import { craft, episode, goals } from './studio.js'
import { closeDay, contact, importPast } from './diary.js'
import { consider } from './evolution.js'
import { createIndex, updateIndex, diagnose } from './maintenance.js'
import { running, collect, batchFor, lifeContext, readItems, activeTraits } from './records.js'

const findConfig = rows => rows.find(r => r.type === 'p4-baseline')
const lastClock = rows => rows.findLast(r => r.type === 'p4-clock')
const history = rows => rows.slice().sort((a, b) => a.at - b.at || a.id - b.id)
const drafts = rows => rows.filter(r => r.type === 'p4-proposal' || r.type === 'p4-snapshot')
const activeIndex = db => new Map(db.prepare('SELECT facet,item FROM p4_index').all().map(r => [r.facet,r.item]))

function advance(batch, from, now, mode) {
  const { cfg, records, view, experience } = batch
  const art = craft(authorize(view, 1).body)
  let events = 0
  let diaries = 0
  for (const { at, slot, specials } of schedule(from, now, cfg, mode === 'chapter')) {
    if (slot === 'diary') {
      if (closeDay(batch, at, art)) diaries++
      continue
    }
    const date = dateAt(at, cfg)
    const prior = records.findLast(r => r.type === 'life' && r.work)
    const study = records.findLast(r => r.slot === 'study' && r.date === date)
    const morning = records.findLast(r => r.slot === 'morning' && r.date === date)
    const index = Math.floor((Date.parse(date) - Date.parse(dateAt(cfg.since, cfg))) / day)
    const fields = episode(slot, index, specials, art, prior, study, morning)
    const event = experience(at, { ...fields, slot }, mode)
    events++
    // A compressed chapter is a single observation, never N missed votes.
    if (event.work) {
      const seen = contact(view, cfg, at, 'perception')
      consider(batch, event, art, seen)
    }
  }
  return { events, diaries }
}

// Only high-level control verbs are public. No setTrait, rollback target,
// editable diary body, dispatch callback or model-supplied state patch.
// Without an author the calendar stands but no episode is written for her.
export function lifeEngine({ read, modify, main, social, validate, writeAll, timer, downtime, author = true }) {
  let task
  let stopped = false
  const now = () => {
    const t = social.now()
    requireWorld(t < 253370764800000, 'CLOCK')
    return t
  }
  function observe(fn) {
    return read(view => {
      const persona = authorize(view, 1)
      const records = collect(view)
      const cfg = findConfig(records)
      requireWorld(cfg, 'LIFE_NOT_STARTED')
      authorize(view, cfg.id)
      return fn({ view, records, cfg, persona, clock: lastClock(records) })
    })
  }

  function change(prepare) {
    return modify('LIFE', 0, cut => {
      const view = snapshot(cut)
      authorize(view, 1)
      const batch = batchFor(view, social, validate)
      const result = prepare(batch)
      if (!batch.staged.length) return { skip: true, result }
      return { result, write(db, seq, operation) {
        if (!batch.cfg) createIndex(db)
        writeAll(batch.staged)(db, seq, operation)
        updateIndex(db, batch.heads)
      } }
    })
  }

  function start(options = {}, archive) {
    const result = change(batch => {
      requireWorld(!running(batch.view), 'LIFE_STARTED')
      const at = now()
      const cfg = settings(structuredClone(options), at)
      const imported = archive === undefined ? null : importPast(batch, structuredClone(archive), cfg)
      const baseline = batch.add('baseline', { ...cfg, imported, profile: 1 }, at)
      batch.add('clock', { from: at, mode: 'start', paused: false, events: 0, diaries: 0 }, at, [], true)
      return baseline.id
    })
    arm()
    return result
  }

  function inspect(batch, at) {
    const issues = diagnose(main, batch.records, batch.view)
    batch.blocked = new Set()
    for (const report of issues) {
      const previous = batch.records.findLast(r => r.type === 'p4-service' && r.facet === report.facet)
      if (report.action === 'FLAG') {
        batch.blocked.add(report.facet)
        if (previous?.action === 'FLAG' && previous.current === report.current) continue
      } else batch.heads.set(report.facet, report.current)
      batch.add('service', report, at, [], true)
    }
    return issues
  }

  function maintain() {
    return change(batch => {
      requireWorld(batch.cfg, 'LIFE_NOT_STARTED')
      return inspect(batch, now())
    })
  }

  function tick(action = 'pulse', cause = 'running') {
    if (!author && action === 'pulse') return { mode: 'idle', events: 0, diaries: 0 }
    return change(batch => {
      const { records, cfg } = batch
      requireWorld(cfg, 'LIFE_NOT_STARTED')
      const clock = lastClock(records)
      const at = now()
      requireWorld(at >= clock.at, 'CLOCK_REWIND')
      const gap = at - clock.at
      if ((clock.paused && action !== 'resume') || (action === 'resume' && !clock.paused) ||
          (action === 'pulse' && !gap)) return { mode: clock.paused ? 'paused' : 'idle', events: 0, diaries: 0 }
      inspect(batch, at)
      let mode = 'live'
      if (action === 'resume') mode = 'resume'
      else if (gap > cfg.catchUpHours * hour) mode = 'chapter'
      else if (cause !== 'running') mode = 'detail'
      const counts = mode === 'resume' || !author ? { events: 0, diaries: 0 } : advance(batch, clock.at, at, mode)
      const state = { ...counts, from: clock.at, mode, paused: action === 'pause', cause }
      batch.add('clock', state, at, [], true)
      return { ...state, at }
    })
  }

  // A sleepy timer is not proof of a host shutdown. The host may supply
  // that fact on reopen; an unknown restart stays explicitly unknown.
  function arm() {
    if (!timer || stopped || !author) return
    clearTimeout(task)
    const wait = observe(({ cfg, clock }) => clock.paused ? null : delay(now(), cfg))
    if (wait === null) return
    task = setTimeout(() => {
      try { tick(); arm() }
      catch (error) { log('scheduler', error.code === 'CLOCK_REWIND' ? 'clock' : 'stopped') }
    }, Math.max(wait, 1))
    task.unref()
  }

  // Content-free operational diagnostics only. An unavailable log must
  // never convert a transport failure into a second dispatch.
  function log(kind, result) {
    try {
      main.exec('CREATE TABLE IF NOT EXISTS p4_ops(at INTEGER NOT NULL, kind TEXT NOT NULL, result TEXT NOT NULL) STRICT')
      main.prepare('INSERT INTO p4_ops VALUES(?,?,?)').run(now(), kind, result)
    } catch { /* closed or unavailable */ }
  }

  function state() {
    return observe(({ records, cfg, persona, clock }) => {
      const art = craft(persona.body)
      const current = now()
      const events = records.filter(r => r.type === 'life' && r.slot)
      const recent = events.at(-1)
      const index = activeIndex(main)
      const traits = activeTraits(records, index)
      const values = key => traits.filter(r => r.facet === key).map(r => r.value)
      return { paused: clock.paused, last: clock.at, date: dateAt(current, cfg), offset: cfg.offset,
        routine: rhythm(clock.paused ? clock.at : current, cfg), dates: cfg.dates,
        interests: [art.interest, ...values('interest')], habits: [art.habit, ...values('habit')],
        plan: events.findLast(r => r.plan)?.plan ?? { text: art.exercise, reason: '从喜欢的事情开始', from: null },
        goals: goals(events, dateAt(clock.paused ? clock.at : current, cfg), art),
        latest: recent ?? null, traits, baseline: cfg.id, evidenceDays: cfg.evidenceDays,
        catchUpHours: cfg.catchUpHours, migration: cfg.imported }
    })
  }

  function list(fn) {
    return observe(({ view, records }) => readItems(view, history(records.filter(fn))))
  }
  function operations({ from = 0, to = Number.MAX_SAFE_INTEGER } = {}) {
    requireWorld(Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from <= to, 'QUERY')
    return observe(({ records }) => {
      const exists = main.prepare("SELECT 1 FROM sqlite_schema WHERE name='p4_ops'").get()
      const logs = exists ? main.prepare('SELECT * FROM p4_ops WHERE at BETWEEN ? AND ?').all(from, to) : []
      return history([...logs, ...records.filter(r => r.type === 'p4-clock' && r.at >= from && r.at <= to)])
    })
  }

  function due() {
    const ready = read(view => {
      if (!running(view)) return false
      const rows = collect(view)
      const last = lastClock(rows)
      return !last.paused && now() - last.at >= delay(last.at, findConfig(rows))
    })
    if (ready) tick()
  }

  const api = Object.freeze({
    start: options => start(options),
    migrate: (archive, options) => {
      requireWorld(Array.isArray(archive), 'ARCHIVE')
      return start(options, archive)
    },
    tick: () => tick(),
    pause() { const state = tick('pause'); arm(); return state },
    resume() { const state = tick('resume'); arm(); return state },
    state, operations, maintain,
    events: () => list(r => r.type === 'life' || r.entry === 'event'),
    diaries: () => list(r => r.type === 'p4-diary' || r.entry === 'diary'),
    insights: () => list(r => r.type === 'p4-insight'),
    development: () => list(r => r.entry === 'development'),
    works: () => list(r => r.work || r.entry === 'work').map(r => r.work
      ? { ...r.work, beginning: r.work.beginning ?? r.id, at: r.at, id: r.id, noCloud: r.noCloud } : r),
    timeline: () => list(r => ['life','p4-past','p4-diary'].includes(r.type)),
    maintenance: () => list(r => r.type === 'p4-service'),
    evolution() {
      return observe(({ records, view }) => {
        const changes = readItems(view, drafts(records)).map(r => r.type === 'p4-proposal'
          ? { ...r, status: 'candidate' } : r)
        for (const row of view.rows.values()) {
          if (row.flags.lost && row.origin?.startsWith('p3:p4-snapshot:'))
            changes.push({ id: row.id, at: row.created, status: 'invalidated' })
        }
        return history(changes)
      })
    },
  })

  return {
    api, log, due,
    // Internal callers already hold S. Apply the same latest-snapshot
    // rule as state() without taking a second lock.
    activeInterest(view) {
      if (running(view)) return activeTraits(collect(view), activeIndex(main))
        .find(r => r.facet === 'interest' && r.source === 'experience')
    },
    open() {
      if (read(running)) { maintain(); tick('pulse', downtime); arm() }
    },
    close() {
      stopped = true
      clearTimeout(task)
      // Graceful stop records the actual offline boundary. On an abrupt
      // stop the last durable publication remains the only safe anchor.
      try {
        if (read(running)) tick()
      } catch { log('scheduler', 'close-gap') }
    },
    context(view, at, take) {
      if (running(view)) lifeContext(view, at, take, activeIndex(main))
    },
  }
}
