import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { lab, message, hour } from './phase3-lab.mjs'
import { openPhase4 } from '../../src/index.js'

export { message, hour }
export const day = 24 * hour
export const epoch = Date.UTC(2026, 3, 12, 6)

export function studio(t, { persona, start = true, rules = {}, scheduler = false } = {}) {
  let api
  t.after(() => api?.close())
  // Reuse a v2 Phase 3 installation, including its peer and transport.
  const p3 = lab(t, persona)
  p3.api.close()
  let at = epoch
  let msg = 0
  const settings = { ...p3.settings, clock: () => at, scheduler }
  function restart(downtime = 'process') {
    api?.close()
    api = openPhase4({ ...settings, downtime })
    return api
  }
  restart()
  if (start) api.life.start({ offset: 0, ...rules })
  return {
    ...p3, settings, get api() { return api }, get life() { return api.life }, get now() { return at },
    next(ms) { at += ms },
    step(ms) { at += ms; return api.life.tick() },
    offline(ms, cause = 'process') { api.close(); at += ms; restart(cause); return api.life.operations().at(-1) },
    restart,
    async chat(text, answer = '说来听听。', extra) {
      p3.answer(typeof answer === 'function' ? answer : () => answer)
      return api.onText(message(text, ++msg, extra), packet => {
        p3.sent.push(packet); return { delivered: true }
      })
    },
    sql(fn) {
      const db = new DatabaseSync(join(p3.directory, 'main.sqlite'))
      try { return fn(db) } finally { db.close() }
    },
  }
}
