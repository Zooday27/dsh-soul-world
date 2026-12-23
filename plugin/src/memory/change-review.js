/**
 * G1-G. Stateless comparison of synthetic control records at one cut.
 * No publication, data rollback, credential, role judgment or action.
 */
import { accounting, aligned, assess, same, baselineAccount } from './change-policy.js'

const id = n => Number.isSafeInteger(n) && n > 0 && n < 100000000
const bool = x => typeof x === 'boolean'
const shape = (o, fields) => o !== null && typeof o === 'object' && !Array.isArray(o) &&
  same(Object.keys(o), fields.split(' '))
function parse(wire) {
  if (typeof wire !== 'string' || wire.length > 524288) return null
  const value = JSON.parse(wire)
  return JSON.stringify(value) === wire ? value : null
}
function scoped(scope) {
  if (!shape(scope, 'origin build series author operator reviewer owner tick') ||
      scope.origin !== 'SYNTHETIC' || !Object.values(scope).slice(1).every(id)) return false
  return new Set([scope.author, scope.operator, scope.reviewer, scope.owner]).size === 4
}
function current(cut, build) {
  if (!shape(cut, 'branch generation epoch deletion restriction noCloud vendor custody code event state frontier replay') ||
      !Object.values(cut).slice(0, 9).every(id) || cut.code !== build ||
      cut.frontier !== 'CURRENT' || cut.replay !== true) return false
  if (cut.state === 'PRE') return cut.event === 0
  return id(cut.event) && ['VALID', 'SUCCESSOR', 'INVALID', 'C19'].includes(cut.state)
}

const edition = 'index parent action prior tick version issued core notice expand body metadata correction'
const switches = x => [x.core, x.notice, x.expand]
const selected = x => switches(x).every(bool)
function subset(a, b) {
  const right = switches(b)
  return switches(a).every((value, i) => !value || right[i])
}

// Complete current and proposed bodies are independently checked. History
// is an attested ordered prefix, including correction records. EA-026
// metadata restoration never moves the publication cursor backwards.
function coherent(entry, previous, account, now) {
  const last = previous.at(-1)
  if (!shape(entry, edition) || !selected(entry) || entry.index !== previous.length + 1 ||
      entry.parent !== previous.length || !id(entry.tick) || entry.tick > now ||
      !id(entry.version) || !id(entry.issued) || entry.issued > entry.tick ||
      !aligned(entry, account)) return false
  const { index, parent, prior, version, issued, action } = entry
  if (!same(entry.metadata, [version, issued, 'SYMBOLIC', 'S13-' + version, 'D-' + version]) ||
      !same(entry.correction, [index, parent, version, action, prior, entry.tick])) return false
  if (!last) return action === 'SEED' && !entry.core && prior === 0 && issued === entry.tick
  if (last.tick >= entry.tick || same(switches(entry), switches(last))) return false
  if (action === 'ADVANCE') {
    if (!subset(last, entry)) return false
  } else if (action === 'RESTORE' || action === 'CORRECT') {
    if (!subset(entry, last)) return false
  } else return false

  if (action === 'RESTORE') {
    const old = previous[prior - 1]
    return id(prior) && !!old && same(switches(entry), switches(old)) &&
      same(entry.metadata, old.metadata) && same(entry.body, old.body)
  }
  return prior === 0 && issued === entry.tick && previous.every(v => v.version !== version)
}

function historyValid(history, account, tick) {
  if (!Array.isArray(history) || !history.length || history.length > 8) return false
  for (let i = 0; i < history.length; i++) {
    if (!coherent(history[i], history.slice(0, i), account, tick)) return false
  }
  return true
}

// A comparison has no release path, even with complete synthetic inputs.
// No branch here may generate a decision request or change a protected cut.
function result(code, details = {}) {
  return { code, effect: false, release: 'HOLD', decisionEligible: false, ...details }
}

const baseline = baselineAccount()

// The installed baseline has no notice/expanded-denial publication. Requests
// for other projections are review-only. A wait cannot ask the role to decide.
export function reviewBaseline(cut, { notice, expand, choices, c05 }) {
  if (!current(cut, 1) || !bool(notice) || !bool(expand) || !bool(c05) ||
      !Array.isArray(choices) || !choices.every(x => /^UC-(0[1-9]|1[0-9]|2[0-4])$/.test(x)))
    return result('ISOLATE')
  if (notice || expand || c05 || choices.length || cut.state !== 'PRE') return result('HOLD')
  const account = baseline
  if (!account || account.rank[0] !== 182 || account.counts[0] !== 367) return result('ISOLATE')
  return result('ACCOUNTED', { scope: 'BASELINE', requirements: account.counts[0] })
}
function review(q, p) {
  if (!shape(p, 'authenticated request history cut until choices c05 unsafe') ||
      p.authenticated !== true || !scoped(q?.scope) || !same(q, p.request)) return result('DENY')
  const edge = q.op === 'EDGE'
  if (!(edge || q.op === 'ACCOUNT') ||
      !shape(q, edge ? 'op scope tables source target after evidence' : 'op scope tables')) return result('DENY')
  if (!id(p.until) || !bool(p.unsafe) || p.unsafe || !bool(p.c05) ||
      !Array.isArray(p.choices) || p.choices.length > 24 || new Set(p.choices).size !== p.choices.length ||
      !p.choices.every(k => typeof k === 'string' && /^UC-(0[1-9]|1[0-9]|2[0-4])$/.test(k)) ||
      !current(p.cut, q.scope.build)) return result('ISOLATE')
  if (p.c05 || p.choices.length) return result('HOLD')
  if (q.scope.tick >= p.until) return result('STALE')
  const audit = accounting(q.tables)
  if (!audit) return result('DENY')
  if (!edge) return same(p.history, []) ? result('ACCOUNTED', audit) : result('DENY')

  if (!historyValid(p.history, audit, q.scope.tick)) return result('ISOLATE')
  if (!same(q.source, p.history.at(-1))) return result('STALE')
  if (!same(q.after, p.cut)) return result('DENY')
  if (!shape(q.target, edition)) return result('ISOLATE')
  const bits = switches(q.target)
  if (bits.some(x => !bool(x) && x !== null)) return result('ISOLATE')
  if (bits.includes(null)) return result('HOLD')
  // A comparison must fit its entire resulting history on the next read.
  if (p.history.length === 8) return result('HOLD')
  if (!coherent(q.target, p.history, audit, q.scope.tick)) return result('DENY')

  const informed = p.cut.state === 'VALID' || p.cut.state === 'SUCCESSOR'
  if (informed && !q.source.notice) return result('ISOLATE')
  if (informed && !q.target.notice) return result('HOLD')
  // Rebuild the observation key from the independently checked prefix.
  // Corrections include sequence, parent, version, direction, prior and tick.
  // Body and issued metadata are uniquely determined by checked chronology
  // and the three switches at each position. No digest supplied by the caller.
  const basis = [q.scope, p.cut, [...p.history, q.target].map(v => [v.correction, ...switches(v)])]
  const observations = assess(q.target, p.cut, q.evidence, basis)
  if (!observations) return result('ISOLATE')
  return result('COMPARED', {
    branch: [q.target.notice, q.target.expand && !informed, informed],
    action: q.target.action, ...observations,
  })
}
export function reviewChange(commandWire, proofWire) {
  try {
    return review(parse(commandWire), parse(proofWire))
  } catch {
    return result('ISOLATE')
  }
}
