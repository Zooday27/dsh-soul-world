import { randomUUID } from 'node:crypto'
import { requireWorld } from '../phase2/ledger.js'
import { authorize, snapshot } from '../phase2/policy.js'
import { dateAt } from '../phase4/calendar.js'
import { lifeSettings, available, records, reference } from './context.js'

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}

export const suspended = view => records(view,'p5-suspend').at(-1)?.paused === true

// The one-peer bridge has no platform session ID. For this fixture a
// session is a run within one era, split at 30 minutes of inactivity.
function selectChats(view, scope) {
  const rows = [...view.rows.values()].filter(r => ['user','reply'].includes(r.kind))
    .map(r => ({id:r.id,at:r.occurred ?? r.created, archive:r.imported, visible:r.body !== null}))
    .sort((a,b) => a.at-b.at || a.id-b.id)
  let previous
  let session
  for (const row of rows) {
    if (!previous || previous.archive !== row.archive || row.at-previous.at >= 1800000) session = row.id
    row.session = session
    previous = row
  }
  const live = rows.filter(r => r.visible)
  const { kind, id, ids, from, to, date } = scope
  let selected
  if (kind === 'single') selected = live.filter(r => r.id === id)
  if (kind === 'batch' && Array.isArray(ids) && ids.length <= 128) {
    selected = live.filter(r => ids.includes(r.id))
    requireWorld(selected.length === ids.length, 'RANGE')
  }
  if (kind === 'session') {
    const key = live.find(r => r.id === id)?.session
    selected = live.filter(r => r.session === key)
  }
  if (kind === 'day') {
    const cfg = lifeSettings(view)
    selected = live.filter(r => dateAt(r.at,cfg) === date)
  }
  if (kind === 'range' && Number.isSafeInteger(from) && Number.isSafeInteger(to))
    selected = live.filter(r => from <= r.at && r.at < to)
  requireWorld(selected?.length,'RANGE')
  return selected.map(r => r.id)
}

// Detached owner-only projections. No write targets, caller-supplied
// personality text, generation inputs or restore selectors.
export function ownerTools({ read, modify, life, engine, validate, db, close, now }) {
  let challenge
  const costs = ['subscription','review','runtime','channel','storage','maintenance']
  function growth() {
    return freeze({
      identity:read(view => authorize(view, 1).body),
      active:life.state().traits, before:life.development(), changes:life.evolution(),
      maintenance:life.maintenance(),
    })
  }
  function anchors() {
    return freeze(read(view => records(view,'p5-anchor')))
  }
  function accounting() {
    return read(view => {
      const totals = Object.fromEntries(costs.map(k => [k,0]))
      for (const c of records(view,'p5-cost')) totals[c.category] += c.cents
      const calls = db.prepare('SELECT purpose, outcome, count(*) AS n FROM model_calls GROUP BY purpose,outcome').all()
      const incidents = db.prepare('SELECT created_at,matched_rule FROM identity_incidents ORDER BY rowid').all()
      return freeze({ totals, calls, incidents })
    })
  }
  function exportData() {
    return read(view => {
      authorize(view,1)
      const rows = [...view.rows.values()].filter(available).map(r => ({
        id:r.id, at:r.occurred ?? r.created, kind:r.kind, noCloud:r.flags.tainted,
        parents:r.inputs, controls:r.controls, body:r.social ? JSON.parse(r.body) : r.body,
      }))
      return JSON.stringify({ version:view.epoch, scope:'visible-synthetic', rows })
    })
  }
  const views = Object.freeze({ growth, anchors, accounting, exportData,
    references:() => freeze(read(v => records(v,'p5-reference'))),
  })

  const control = Object.freeze({
    addReference(input) {
      const { body, noCloud } = reference(structuredClone(input), validate, now())
      return engine.change((view,add,at) => add('reference',body,at,[],noCloud))
    },
    addCost(category, cents) {
      requireWorld(costs.includes(category) && category !== 'runtime' &&
        Number.isSafeInteger(cents) && cents >= 0 && cents <= 100000000, 'COST')
      return engine.change((view,add,at) => add('cost',{category,cents},at,[],true))
    },
    pause() {
      if (read(suspended)) return
      const resumeLife = !life.state().paused
      life.pause()
      engine.change((view,add,at) => add('suspend',{paused:true,resumeLife},at,[],true))
    },
    resume() {
      const prior = read(v => records(v,'p5-suspend').at(-1))
      if (!prior?.paused) return
      if (prior.resumeLife) life.resume()
      engine.change((view,add,at) => add('suspend',{paused:false},at,[],true))
      engine.arm()
    },
    resetRuntime:close,
    requestErase(scope) {
      challenge = null
      challenge = read(view => ({ epoch:view.epoch, token:randomUUID(), expires:now()+60000,
        targets:scope === undefined ? null : selectChats(view, scope) }))
      return freeze({ ...challenge, scope:challenge.targets ? 'chat and dependent content' : 'local synthetic content only' })
    },
    confirmErase(token) {
      const proof = challenge
      challenge = null
      requireWorld(proof && proof.token === token && now() <= proof.expires, 'CONFIRM')
      if (proof.targets) {
        // Each target gets an independent deletion receipt in F. The
        // revision check stops an interrupted batch at its committed prefix.
        let epoch = proof.epoch
        for (const id of proof.targets) modify('DELETE',id,cut => {
          requireWorld(cut.epoch === epoch,'STALE')
          const view = snapshot(cut)
          if (view.rows.get(id)?.body === null) return { skip:true }
          epoch++
          return {}
        })
        return {status:'CHAT_CLEARED', targets:proof.targets, physicalErase:false}
      }
      modify('ERASE',1,cut => {
        requireWorld(proof.epoch === cut.epoch, 'STALE')
        authorize(snapshot(cut),1)
        return {}
      })
      close()
      return { status:'CONTENT_CLEARED', externalCopies:'UNVERIFIED', physicalErase:false }
    },
  })
  return { views, control }
}
