// Fixed-offset civil days for a single offline household. Intervals are
// (cursor, now]; adjacent activities use [start, end) and cannot overlap.
import { requireWorld } from '../phase2/ledger.js'

export const hour = 3600000
export const day = 24 * hour
const midnight = (at, cfg) => Math.floor((at + cfg.offset * 60000) / day) * day - cfg.offset * 60000
export const dateAt = (at, cfg) => new Date(at + cfg.offset * 60000).toISOString().slice(0, 10)

export function settings(options, at) {
  const { offset = 480, catchUpHours = 72, evidenceDays = 3, dates = [] } = options
  requireWorld(Object.keys(options).every(k => ['offset','catchUpHours','evidenceDays','dates'].includes(k))
    && Number.isInteger(offset) && offset >= -720 && offset <= 840
    && Number.isInteger(catchUpHours) && catchUpHours >= 1 && catchUpHours <= 168
    && Number.isInteger(evidenceDays) && evidenceDays >= 2 && evidenceDays <= 7
    && Array.isArray(dates) && dates.length <= 8 && new Set(dates.map(d => d?.on)).size === dates.length,
  'LIFE_CONFIG')
  for (const r of dates) {
    requireWorld(r && Object.keys(r).length === 2 && ['birthday','anniversary'].includes(r.kind) &&
      typeof r.on === 'string' && /^\d\d-\d\d$/.test(r.on), 'SPECIAL_DATE')
    const t = Date.parse('2000-' + r.on + 'T00:00:00Z')
    requireWorld(Number.isFinite(t) && new Date(t).toISOString().slice(5,10) === r.on, 'SPECIAL_DATE')
  }
  return { offset, catchUpHours, evidenceDays, dates, since: at }
}

const routine = [
  [0, '睡觉', '休息中'], [7, '吃早饭，收拾桌面', '有空'], [9, '读书和练习', '专心中'],
  [12, '午饭和小憩', '有空'], [14, '做自己的作品', '专心中'], [18, '出去走走', '有空'],
  [21, '整理一天的笔记', '有空'], [23, '睡觉', '休息中'],
]
export function rhythm(at, cfg) {
  const zero = midnight(at, cfg)
  const index = routine.findLastIndex(([h]) => zero + h * hour <= at)
  const [start, activity, availability] = routine[index]
  return { activity, availability, from: zero + start * hour,
    until: zero + (routine[index + 1]?.[0] ?? 24) * hour }
}

const slots = [[7 * hour, 'morning'], [10 * hour, 'study'], [15 * hour, 'studio'],
  [19 * hour, 'walk'], [day - 1, 'diary']]
const occasion = { birthday: '生日', anniversary: '纪念日' }

// A long gap visits at most one instance per configured celebration, never
// each skipped date. Each chapter contains one significant project step.
function occasions(from, to, cfg) {
  return cfg.dates.flatMap(({ on, kind }) => {
    const last = new Date(to + cfg.offset * 60000).getUTCFullYear()
    for (let y = last; y >= last - 8; y--) {
      const [month, d] = on.split('-').map(Number)
      const instant = Date.UTC(y, month - 1, d, 7) - cfg.offset * 60000
      if (instant <= from) break
      if (instant <= to && dateAt(instant, cfg).slice(5) === on) return [occasion[kind]]
    }
    return []
  })
}

export function* schedule(from, to, cfg, compressed) {
  if (compressed) {
    yield { at: to, slot: 'chapter', specials: occasions(from, to, cfg) }
    return
  }
  for (let d = midnight(from, cfg); d <= to; d += day) {
    for (const [offset, slot] of slots) {
      const at = d + offset
      if (from < at && at <= to)
        yield { at, slot, specials: slot === 'morning' ? occasions(at - 1, at, cfg) : [] }
    }
  }
}

// For an active process the next wakeup is bounded by the next appointment.
// Background pulses without a due appointment never request cognition.
export function delay(at, cfg) {
  const elapsed = at - midnight(at, cfg)
  return (slots.find(([delta]) => delta > elapsed)?.[0] ?? day + 7 * hour) - elapsed
}
