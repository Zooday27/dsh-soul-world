import { craft, goals } from '../phase4/studio.js'
import { dateAt } from '../phase4/calendar.js'
import { authorize } from '../phase2/policy.js'
import { requireWorld } from '../phase2/ledger.js'
import { records, shareable, lifeSettings } from '../phase5/context.js'
import { suspended } from '../phase5/owner.js'

// The wire vocabulary is closed. No chat, personal noun, location, URL,
// credential, prior search result, or interpolated goal text is an operand.
// Month modulo 12 starts the first quarter in December.
const seasons = ['冬日','春日','夏日','秋日']
const projects = ['灵感素材','创作练习','作品编排']
const subjects = {
  paint: ['水彩','水彩配诗'],
  music: ['旋律','旋律配诗'],
  writing: ['短诗','组诗'],
}
const publicQueries = new Set(Object.values(subjects).flat().flatMap(name =>
  seasons.flatMap(season => projects.map(stage => [name,season,stage].join(' ')))))
export const publicQuery = value => publicQueries.has(value)

export function pickTopic(view, at, activeInterest) {
  const cfg = lifeSettings(view)
  const clock = records(view,'p4-clock').at(-1)
  requireWorld(!suspended(view) && !clock.paused, 'PAUSED')
  requireWorld(at >= clock.at, 'CLOCK_REWIND')
  const date = dateAt(at,cfg)
  requireWorld(!view.revoked && shareable(view.rows.get(1)) && shareable(view.rows.get(cfg.id)), 'NOT_READY')
  const art = craft(view.rows.get(1).body)
  const work = records(view,'life').findLast(e => e.work && e.at <= at)
  // Only an earned, local life interest may refine the public category.
  const interest = activeInterest(view)
  requireWorld(!interest || interest.at <= at, 'CLOCK_REWIND')
  const ids = [1,cfg.id,work?.id,interest?.id].filter(Boolean)
  requireWorld(ids.every(id => shareable(view.rows.get(id))), 'NOT_READY')
  for (const id of ids) authorize(view,id,{cloud:true})
  const progress = goals(work ? [work] : [], date, art).at(-1)
  const stage = projects[progress.done === 0 ? 0 : progress.done < 4 ? 1 : 2]
  const season = seasons[Math.floor(Number(date.slice(5,7)) % 12 / 3)]
  const name = subjects[art.key][Number(!!interest)]
  const query = [name,season,stage].join(' ')
  requireWorld(publicQueries.has(query), 'TOPIC')
  return { query, date, name, season, stage, ids, track:art.key }
}
