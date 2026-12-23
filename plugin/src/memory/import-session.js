/**
 * One synthetic importer, one fixed batch and one controller. No external
 * effects. Each observation is from the separate trusted test controller.
 * Never connect this comparison to a live reader, grant issuer or store.
 */
import { decode, id, proposal, readers, same, shape, switchBoundary, validScope } from './import-policy.js'

export { switchBoundary }

const only = cmd => shape(cmd, 'op')
const steps = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7']
const switches = new Set(Array.from({ length: 24 }, (_, i) => 'UC-' + String(i + 1).padStart(2, '0')))

function receipt(d, p, g, m, cmd) {
  const s = p.scope
  return shape(cmd, 'op ticket values') && shape(d, 'values grant report ticket writer lease target checker origin verdict operation') &&
    id(d.ticket) && d.ticket === cmd.ticket && d.ticket !== g.approval && same(d.grant, g) &&
    d.report === s.report && d.writer === s.owner && d.target === s.store && d.lease === s.lease &&
    [d.checker, d.origin].every(id) && new Set([d.checker, d.origin, d.writer, s.role, s.actor]).size === 5 &&
    d.verdict === 'VERIFIED' && d.operation === 'PRIVATE' &&
    same(cmd.values, m.units) && same(d.values, cmd.values)
}

function proofOfSet(d, candidate, privateSet) {
  return shape(d, 'declaration probes') && same(d.declaration, candidate.declaration) &&
    same(privateSet, d.declaration.manifest) &&
    same(d.probes, readers.map(reader => [reader, true, true]))
}

function prior(d, candidate) {
  const { scope, manifest } = candidate.declaration
  return shape(d, 'before fill privilege') && same(d.before, candidate.before) &&
    same(d.fill, manifest.fill) &&
    (scope.mode === 'INITIAL' ? d.privilege === 'FIRST_FILL' : d.privilege === 'NONE' && !d.fill.length)
}

// Each call consumes one exact transition, including its private mutation.
// State never escapes the controller. S1 is resumable at source boundaries.
function advance(x, cmd, p, d) {
  if (steps[x.next] !== cmd?.op) return false
  const m = x.candidate.declaration.manifest
  const a = x.privateSet
  switch (cmd.op) {
    case 'S0':
      if (!only(cmd) || !shape(d, 'grant protected maintenance exclusive') || d.protected !== true ||
          d.maintenance !== 'CLEAR' || d.exclusive !== true || !shape(d.grant, 'declaration approval') ||
          !id(d.grant.approval) || !same(d.grant.declaration, x.candidate.declaration) || !m.sources.length) return false
      x.grant = d.grant
      break
    case 'S1':
      if (!shape(cmd, 'op index') || d !== null || cmd.index !== a.sources.length) return false
      a.sources.push(m.sources[cmd.index])
      if (a.sources.length < m.sources.length) return true
      break
    case 'S2':
      if (!receipt(d, p, x.grant, m, cmd)) return false
      x.receipt = d.ticket
      a.units = cmd.values
      break
    case 'S3':
      if (!only(cmd) || d !== null) return false
      a.timeline = m.timeline
      break
    case 'S4':
      if (!only(cmd) || d !== null) return false
      a.coverage = m.coverage
      break
    case 'S5':
      if (!only(cmd) || !proofOfSet(d, x.candidate, { ...a, fill: m.fill })) return false
      break
    case 'S6':
      if (!only(cmd) || !prior(d, x.candidate)) return false
      a.fill = d.fill
      break
    case 'S7':
      if (!shape(cmd, 'op ticket') || !shape(d, 'grant ticket stage checks permissions quiescent protected exclusive maintenance ack') ||
          !id(cmd.ticket) || cmd.ticket !== d.ticket || [x.grant.approval, x.receipt].includes(cmd.ticket) ||
          d.stage !== x.receipt || !same(d.grant, x.grant) || d.quiescent !== true ||
          d.protected !== true || d.exclusive !== true || d.maintenance !== 'CLEAR' ||
          !proofOfSet(d.checks, x.candidate, a) ||
          !prior(d.permissions, x.candidate) || !['KNOWN', 'LOST_COMMIT', 'LOST_ABORT'].includes(d.ack)) return false
      x.publication = d.ticket
      x.outcome = d.ack
      break
    default: return false
  }
  x.next++
  return true
}

function bundle(x, cmd, p) {
  // No caller-visible intermediate steps or resumable receipts. All proofs
  // are already present. This models one bounded cut, never a long-held lock.
  const expected = x.candidate.declaration.manifest.sources.length + 7
  if (!shape(cmd, 'op commands') || !Array.isArray(cmd.commands) || !Array.isArray(p.data) ||
      cmd.commands.length !== expected || p.data.length !== expected) return false
  for (let i = 0; i < expected; i++) {
    if (!advance(x, cmd.commands[i], p, p.data[i])) return false
  }
  return x.next === 8
}

function matchResume(x, d) {
  return shape(d, 'grant next privateSet receipt') && same(x.grant, d.grant) &&
    d.next === x.next && same(d.privateSet, x.privateSet) && d.receipt === x.receipt
}

function readerProof(cmd, p, visible) {
  const s = p.scope
  return readers.includes(cmd.reader) && same(cmd.handle,
    [s.store, s.branch, visible.generation, s.role, s.relation, s.lease, s.policy, s.frontier, cmd.reader]) &&
    same(cmd, p.data)
}

function settled(x, p) {
  const d = p.data
  const committed = x.outcome === 'LOST_COMMIT'
  return shape(d, 'grant stage publication checks branch spent committed') &&
    d.branch === p.scope.branch && p.generation === p.scope.generation + Number(committed) &&
    d.committed === committed && d.spent === committed && same(d.grant, x.grant) &&
    d.stage === x.receipt && d.publication === x.publication && proofOfSet(d.checks, x.candidate, x.privateSet)
}

export function createImport(scopeWire) {
  const scope = decode(scopeWire)
  if (!validScope(scope)) return null

  let serial = 0
  let clock = 0
  let state = 'NEW'
  let x = null
  let visible = { generation: scope.generation, publication: 0, manifest: null }
  let isolated = false
  let purgeDue = false

  function result(channel, code, detail = {}) {
    return Object.freeze({ channel, state, isolated, code, ...detail })
  }
  function fence(channel) {
    isolated = true
    purgeDue ||= x !== null || visible.manifest !== null
    state = 'ISOLATED'
    return result(channel, 'ISOLATE')
  }
  function stop(code) {
    x = null
    state = 'ABANDONED'
    return result('CONTROL', code)
  }
  function publish() {
    // One logical swap includes the spent authority. There is no hook
    // between this assignment and retiring the private attempt.
    visible = { generation: scope.generation + 1, publication: x.publication, manifest: x.privateSet }
    x = null
    state = 'PUBLISHED'
    return result('CONTROL', 'PUBLISHED')
  }
  function compare(cmd, p) {
    const channel = ['VIEW', 'PROBE'].includes(cmd?.op) ? 'READER' :
      ['PURGE', 'RESOLVE', 'RESTRICT', 'ATTEST'].includes(cmd?.op) ? 'MANAGEMENT' : 'CONTROL'
    // Fence before validating any restriction kind, body, or target.
    if (cmd?.op === 'RESTRICT' || (p?.restriction !== 'CLEAR' && cmd?.op !== 'PURGE')) return fence(channel)
    if (!shape(p, 'scope serial now until generation replay restriction exclusive approved op choices data') ||
        !same(p.scope, scope) || !id(p.serial) || p.serial <= serial || !id(p.now) || p.now < clock ||
        !id(p.until) || p.now >= p.until || (p.now >= scope.expires && cmd.op !== 'PURGE') ||
        !id(p.generation) || p.replay !== 'CURRENT' || p.exclusive !== true ||
        typeof cmd?.op !== 'string' || p.op !== cmd.op || !Array.isArray(p.choices) ||
        p.choices.length > 24 || !p.choices.every(cell => switches.has(cell)) ||
        ![true, false].includes(p.approved)) return fence(channel)
    serial = p.serial
    clock = p.now

    if (cmd.op === 'PURGE') {
      // A separate protective operation may retire references in this
      // batch, never release the fence or certify clearance elsewhere.
      if (!isolated || !purgeDue || !p.approved || p.choices.length || !only(cmd) ||
          p.generation !== visible.generation ||
          !['CLEAR', 'DELETE', 'NO_CLOUD', 'ACCESS', 'VENDOR', 'FADE', 'INVALID'].includes(p.restriction) ||
          !shape(p.data, 'batch limited') ||
          p.data.batch !== scope.batch || p.data.limited !== true) return fence(channel)
      x = null
      visible = { generation: visible.generation, publication: visible.publication, manifest: null }
      purgeDue = false
      state = 'RETIRED'
      return result(channel, 'LOCAL_RETIRED')
    }
    if (isolated) return result(channel, 'ISOLATE')
    if (state === 'IN_DOUBT') {
      if (cmd.op !== 'RESOLVE') return result(channel, 'HOLD')
      if (!only(cmd) || !p.approved || p.choices.length || !settled(x, p)) return fence(channel)
      if (p.data.committed) publish()
      else stop('DENY')
      return result(channel, p.data.committed ? 'CONFIRMED_COMMIT' : 'CONFIRMED_ABORT')
    }
    if (p.generation !== visible.generation || cmd.op === 'RESOLVE') return fence(channel)
    if (!p.approved || p.choices.length) {
      if (state === 'PUBLISHED' || x?.grant) return fence(channel)
      if (channel !== 'CONTROL') return result(channel, p.approved ? 'HOLD' : 'DENY')
      return stop(p.approved ? 'HOLD' : 'DENY')
    }

    if (cmd.op === 'ATTEST') {
      if (state !== 'PUBLISHED' || !only(cmd)) return result(channel, 'DENY')
      if (!shape(p.data, 'publication manifest') || p.data.publication !== visible.publication ||
          !same(p.data.manifest, visible.manifest)) return fence(channel)
      return result(channel, 'MATCHED')
    }
    if (cmd.op === 'PROBE') {
      const ok = state === 'PUBLISHED' && shape(cmd, 'op reader handle at') &&
        readerProof(cmd, p, visible) &&
        Array.isArray(cmd.at) && cmd.at.length === 4 &&
        visible.manifest.coverage.some(row => same(row.slice(0, 7), [cmd.reader, scope.branch, visible.generation, ...cmd.at]))
      return result(channel, ok ? 'PRESENT' : 'DENY')
    }
    if (cmd.op === 'VIEW') {
      if (!shape(cmd, 'op handle reader') || !readerProof(cmd, p, visible)) return result(channel, 'DENY')
      // No enumeration, material, export, gateway or real send permission.
      return result(channel, 'SNAPSHOT', { generation: visible.generation })
    }
    if (state === 'PUBLISHED' || state === 'ABANDONED') return result(channel, 'DENY')
    if (cmd.op === 'ANALYZE') {
      if (state !== 'NEW' || !shape(cmd, 'op archive') || !same(cmd.archive, p.data?.archive)) return fence(channel)
      const candidate = proposal(scope, p.data)
      if (!candidate) return fence(channel)
      x = { candidate, privateSet: { sources: [] }, next: 0, receipt: 0 }
      state = 'PREVIEW'
      // Return a detached control summary, never the live decision input.
      return result('CONTROL', 'PREVIEW', { report: JSON.parse(JSON.stringify(candidate.report)) })
    }
    if (!x) return stop('DENY')
    if (cmd.op === 'ABANDON' && only(cmd) && p.data === null) return stop('DISCARDED')
    // No choice-dependent field travels into staging via an empty delta.
    if (x.candidate.report.fields.some(f => f.reason.startsWith('UC-'))) return stop('HOLD')
    if (x.candidate.conflict) return stop('DENY')
    if (scope.strategy === 'BOUNDED') {
      if (cmd.op !== 'BUNDLE' || !bundle(x, cmd, p)) return stop('DENY')
    } else {
      if (cmd.op === 'PAUSE' && state === 'PRIVATE' && only(cmd) && p.data === null) {
        state = 'SUSPENDED'
        return result('CONTROL', 'PAUSED')
      }
      if (state === 'SUSPENDED') {
        if (cmd.op !== 'RESUME' || !only(cmd) || !matchResume(x, p.data)) return fence(channel)
        state = 'PRIVATE'
        return result('CONTROL', 'RESUMED')
      }
      if (!advance(x, cmd, p, p.data)) return stop('DENY')
      if (x.next < 8) {
        state = 'PRIVATE'
        return result('CONTROL', 'PRIVATE')
      }
    }
    if (x.outcome === 'KNOWN') return publish()
    state = 'IN_DOUBT'
    return result('CONTROL', 'HOLD')
  }

  function run(commandWire, proofWire) {
    try {
      const p = decode(proofWire)
      const outcome = compare(decode(commandWire), p)
      // Even a refusal can carry a later observation. A fence must not
      // make an older protective receipt current again.
      if (isolated && same(p?.scope, scope)) {
        if (id(p.serial)) serial = Math.max(serial, p.serial)
        if (id(p.now)) clock = Math.max(clock, p.now)
      }
      return outcome
    } catch {
      return fence('CONTROL')
    }
  }
  return Object.freeze({ run })
}
