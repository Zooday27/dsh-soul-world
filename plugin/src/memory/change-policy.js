/**
 * G1-G reference policy for a disconnected synthetic reviewer.
 * The §5 registry contains only identifier metadata (no document body).
 * Within each family positions start at 001. _ is a reserved gap. Fields
 * are rank, status and phase expression. r annotates early research.
 */
const registry = {
  IDN: '0D1 0D1 0D1 0D1 0D1 0C1 0C1 0C1 0D1 1D1 1D15 0C1 1D1 -H1 0D1 0C1 0C1 0D1',
  CTX: '0D2 0D2 1D2 1D2 0D2 0D2 0D2 0D2 0D2 0D2 1D2 0D2 0D2 0D2 0D2 0D2 1D2 1D2 0D2 1C2 0D2 0C2 1D2 0C2 0C2 1D2 1D2 1D2 1D5 1D2 1D5 0C2 0C2 0D2',
  MEM: '0D2 0D2 0D2 1D2 1D2 0D2 1D2 0D2 1D2 1D2 1D2 1D2 1D2 1C2 0D2 0C2 0C2 0D2 0C2 0D2 1D2 1D2 1D2 1D2 1D5 1D4 1D2 0D2',
  EMO: '0D3 0D3 0C3 0D3 1D4 0D3 0D3 1D3 1C3 1D3 1D3 1D3 1D3',
  REL: '0D3 0D3 1C3 0D3 1D3 0D3 1D3 0D3 1D3 1D3',
  LIF: '0D4 1D4 0D4 0D4 0D4 0D4 1D4 1D4 0D4 0D4 1D4 0C4 1D4 1C4 2D4 0D4 1D4 1D4 1D5 1D4 1V5',
  DIA: '1D4 1C4 1C4 1D4 1D4 2D5 1D4',
  PRO: '0D5 0D5 0D5 1D5 0D5 1D5 1D5 1D5 1D5 1D5 1C5 1C5 1C5 1D5 2D5 1C5',
  EVO: '0D4 0C1 0C1 0C1 0C1 0D4 0D1 1D5 -H5 0D4 -H5 1D4 1D5 0D1 1D4 1D5',
  INT: '0C5 0D5 1D5 1D5 1D5 1D5 2D5 1D5 1D5 1D5 0D5 1D5 0C5 1D5 1D5 2D5 0D5 0D5 1V5 2D5 1D5 1D5 1D5 1D5 1D5 1C5 1C5 1D5 1C5 2D5 0D5 1C5 1D5 1C5 1D5 1D5 0C5 0C25 0D56',
  WEC: '0V6 0V6 0V6 0D6 0D6 0V6 0V1r6 0V1r6 1V1r6 0V1r6 0V1r6 1V1r6 1D6 1C6 0C6 1C6 1V1r6',
  DSH: '0C0 1C0 1C0 1C0 1C0 1C* 0C* 1C0 0C0 1C0 1C* 1C0 0V0',
  MOD: '1C* 1C* 2C* 1C* 1C* 2C* 0V0 0C1 0D2 1D2 1C4 1C3 1C* 0C257 0D1 0C26 0C6 1C6',
  SYS: '1C* 0C1 0D1-5 1C2 1C* 1C* 1C* 1C* 0D4 1D4-5 0D* 1C* 1C* 1C* 1C* 1C* 1D1 0V06 0D124 1D2 0C01',
  SEC: '0C* 0D6 1D2 0D2 0D2 1D5 1D5 0D1-5 0C* 0C* 1C* 1C* 1C* 0C6 0C2 0D5 0C6 0D2 0D2 0C2 1D2 0D2 0D2 1D5 0D25 0D2 1D2 0D26 0D2 -S1 0C1 0D16 -S1',
  OPS: '1D5 1D2 0D2 -H5 -H2 1D2 0D2 -H2 1C* 1D4 1D5 0D57 1C1',
  TST: '0D7 0D27 0D27 0D37 0D47 0D57 0D57 0D7 0D7 1C* 1D2 1D2 0D457 0D17 1D27 1D57 1D57 0D467 0D27 0D67 1D57 0D257 0D57 0D2457 0D267 0D27 _ 0D567',
  IMP: '0D2 0V1r2 0D2 0D2 0D2 0D2 0D2 0C2 1D2 0D2 0D15 0D35 1D45 1D4 0D5 1D5 0C2 0D2 0C2 0D2 0D2 0D2 1D5',
}

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const gaps = [
  ['SYS-021'],
  ['MOD-015', 'OPS-013', 'SEC-030', 'SEC-031', 'SEC-032', 'SEC-033', 'SYS-021'],
  ['MOD-016'], [], [], ['INT-039', 'TST-028'],
  ['INT-039', 'MOD-016', 'MOD-017', 'MOD-018', 'SEC-032', 'TST-028'], ['TST-028'], [],
]
const unprinted = ['INT-039', 'MOD-015', 'MOD-016', 'MOD-017', 'SEC-031', 'SEC-032', 'SYS-021', 'TST-028']
const bounded = [[11, 'EVIDENCE'], [12, 'TIMELINE'], [14, 'BASELINE'], [15, 'OFFLINE'], [16, 'PREVIEW']]
const groups = n => Array.from({ length: n }, () => [])
const unique = lists => new Set(lists.flat()).size
const count = lists => lists.flat().length

function derive() {
  const ranks = groups(4)
  const states = groups(5)
  const phases = groups(9)
  const research = []
  for (const [family, series] of Object.entries(registry)) {
    for (const [i, spec] of series.split(' ').entries()) {
      if (spec === '_') continue
      const key = family + '-' + String(i + 1).padStart(3, '0')
      ranks['012-'.indexOf(spec[0])].push(key)
      states['DCVHS'.indexOf(spec[1])].push(key)
      if (spec.includes('r')) research.push(key)
      const expr = spec.slice(2).replace('r', '')
      if (expr.includes('-')) {
        for (let n = Number(expr[0]); n <= Number(expr[2]); n++) phases[n].push(key)
      } else {
        for (const n of expr) phases[n === '*' ? 8 : Number(n)].push(key)
      }
    }
  }
  for (const bucket of [...ranks, ...states, ...phases, research]) bucket.sort()
  const printed = phases.map((set, i) => set.filter(k => !gaps[i].includes(k)))
  const p0 = ranks[0].filter(k => !unprinted.includes(k))
  return { ranks, states, research, phases, printed, p0, questions: bounded }
}
const reference = derive()

export function baselineAccount() {
  return accounting(derive())
}

// Compare exact memberships before exposing any denominator. The five
// questions never enter the effective master or authorize later phases.
export function accounting(tables) {
  if (!same(tables, reference)) return null
  const { ranks, phases, printed, p0 } = reference
  const questions = bounded.map(([n]) => 'IMP-' + String(n).padStart(3, '0'))
  const sizes = list => [list.length, list.filter(v => ranks[0].includes(v)).length]
  return {
    rank: ranks.map(list => list.length),
    counts: [unique(ranks), count(phases), unique(printed), count(printed),
      unique(gaps), count(gaps), p0.length, ranks[0].length - p0.length],
    phase2: [printed[2], phases[2], [...new Set([...phases[2], ...questions])]].map(sizes),
    omissions: gaps.map(row => row.slice()), missingP0: unprinted.slice(),
  }
}

// Authority labels are a closed routing comparison. No token is consent.
const users = [
  'MODULE', 'WHOLE', 'ORDER', 'D58', 'REGISTER', 'STORAGE', 'SILENCE',
  'SEPARATE', 'ERRATA', 'CUSTODY', 'NO_RETRO', 'ROTATION', 'Q35',
]
const joint = [
  'NO_DOWNGRADE', 'DSH_ONLY', 'FILTER', 'OPEN_SPANS', 'WHOLE_TURN', 'ANCHOR',
  'LOW', 'HAND_BACK', 'NO_SWAP', 'LATER', 'SCENARIO',
]
const missed = [
  'C-39', 'D-58', 'IMP-021', 'SEC-031', 'D-05', 'MOD-001', 'D-26', 'IDN-001',
  'IDN-005', 'IDN-018', 'D-62', 'SEC-017', 'TST-020', 'IMP-008', 'OPS-011',
  'Q-35', 'SEC-005', 'SEC-026', 'TST-021',
]

// Assemble each shared position once. The order of its contributions
// is invariant across different histories reaching the same endpoint.
function positions(core, notice, expand) {
  const rows = new Map()
  function append(rule, locations) {
    for (const key of locations.split(' ')) {
      if (!rows.has(key)) rows.set(key, [])
      rows.get(key).push(rule)
    }
  }
  if (!core) {
    append('UNCHANGED', 'PARENT')
    return rows
  }
  append('KEEP', 'TECH')
  append('MD31.5+MD32-35+MD8', '#19')
  append('KEEP', 'RISKS')
  append('19+41:TECH_EXCLUSION', 'D-23 D-63 CTX-032 INT-038 9.5 9.8')
  const match = '42:EXACT_STATUS_ATOMIC_C19'
  append(notice ? match : 'RESERVED', 'D-69')
  append(notice ? match : 'NO_TRANSITION',
    'D-36 D-39 D-47 D-50 D-53 MEM-028 IMP-018 OPS-012 C-33 4.6 4.13 SEC-008 MOD-014 INT-038 SEC-025 TST-022')
  append(expand ? '43:PRE_ONLY' : 'BASE_NO_ANSWER', 'D-34 D-36 INT-038 SEC-025 TST-022')
  append('45+51:DETERMINISTIC_HOLD', 'D-70 4.14-B5 4.14-B8 D-47 IMP-018')
  append('7+29:DU01-03_MD29', 'TST-015 MEM-011')
  append('20+49:FRAGMENT_OPEN_LOW', 'D-67 4.14-B11 IMP-008 IMP-011 IMP-012')
  append('38+39+47:BOUNDED_REAL_GATE', '7 6.9.1 IDN-013 TST-023')
  append('52:CURRENT_RIGHTS_OFFLINE', 'D-74 SEC-005 SEC-026 TST-021')
  append('54:SILENCE_WHOLE_TURN_OWNER', 'D-75 D-62 D-63 INT-039 TST-028 SEC-017 TST-020')
  append('2_FIRST_3_DIRECT', 'D-62')
  append('CLOUD_OPTION_ANY_BAR', 'Q-35')
  append('VENDOR_REVIEW', 'C-39 D-58 IMP-021 SEC-031')
  append('ROLES_NO_MODEL_PIN', 'D-05 MOD-001 MOD-002 MOD-003 MOD-004 MOD-005 MOD-006')
  append('INITIAL_SEPARATE', 'D-26 IDN-001 IDN-005 IDN-018')
  append('MANAGEMENT_ONLY', 'OPS-011')
  append('KEEP', 'RESERVED')
  return rows
}

export function aligned({ core, notice, expand, body }, account) {
  if (!core && (notice || expand)) return false
  const slots = positions(core, notice, expand)
  const keys = [...slots.keys()]
  const column = locale => keys.map(key => [key, [locale, ...slots.get(key)].join('/')])
  const items = []
  for (let i = 1; core && i <= 54; i++) {
    if ((i === 42 && !notice) || (i === 43 && !expand)) continue
    items.push(i)
  }
  const decisions = []
  if (core) {
    for (const [kind, list] of [['U', users], ['J', joint]]) {
      list.forEach((tag, i) => decisions.push([kind + '-' + String(i + 1).padStart(2, '0'), tag]))
    }
  }
  const [master, memberships, old, printed, , , oldP0] = account.counts
  const [prior, corrected, review] = account.phase2
  return same(body, {
    items, zh: column('ZH'), en: column('EN'),
    gaps: core ? missed.map(k => [k, keys.indexOf(k) + 1]) : [],
    decisions, total: core ? [master, memberships, account.rank[0], ...corrected, ...review] : [old, printed, oldP0, ...prior],
  })
}

// Synthetic proof inventory only. Study applicability is conservative:
// every listed study must have both observations in the full scenario.
function inventory(target) {
  const { notice, expand } = target
  const ids = new Map()
  function need(group, enabled, stage, names) {
    for (const key of names) ids.set(key, { group, enabled, stage })
  }
  const numbered = (name, size, width = 1) => Array.from({ length: size },
    (_, i) => name + String(i + 1).padStart(width, '0'))
  need('BASE', true, 'pre', ['I1-A', 'I1-B', 'I1-C', 'I1-D', 'I1-E', 'I1-F', 'X2b',
    ...[1, 3, 4, 7, 8, 9, 12, 10, 11, 13, 14, 15, 16].map(i => 'E-' + i)])
  need('BASE', true, 'g4', ['G4'])
  need('BASE', true, 'g5', ['G5'])
  need('BASE', true, 'g6', ['G6', 'E-2', 'E-5', 'E-6'])
  need('BASE', true, 'final', ['REGRESSION', 'IMP-T24-DEC', 'IMP-T26', 'ID-T10', 'ID-T11',
    'ID-T13', 'TST-022-BASE', 'J05', 'INVARIANCE'])
  need('42', notice, 'i6', [...numbered('AP-', 6, 2), ...numbered('C19-', 25, 2),
    'ID-T12-42', 'TST-022-42', 'X6a', 'X6b', 'G-I6'])
  need('43', expand, 'final', ['ID-T12-43', 'TST-022-43'])
  need('BOTH', notice && expand, 'i6', ['INVALID-RETURN', 'C19-RETURN'])
  // G03 §1. Two typed local ceilings per crossing. Evidence about an
  // adjacent stage or a generic success flag cannot stand in for either.
  function crossing(key, stage, positive, negative, enabled = true) {
    ids.set(key, { group: 'CUT', enabled, stage, pair: [positive, negative] })
  }
  crossing('A-B', 'g4', 'LOCAL_ID', 'NO_SEND')
  crossing('C-AB', 'g4', 'CURRENT_ONLY', 'NOT_READY')
  crossing('B-D', 'g5', 'STAGE_ONLY', 'NO_PUBLISH')
  crossing('D-CE', 'g6', 'COHERENT', 'NO_LATE_EFFECT')
  crossing('E-FB', 'g6', 'AUTHORIZED_FRAME', 'NO_FALLBACK')
  crossing('F-CD', 'i6', 'ONE_VISIBLE', 'NO_REPLAY', notice)
  crossing('G-ALL', 'final', 'SCOPE_ONLY', 'NO_ACTIVATION')
  return ids
}

export function assess(target, cut, observations, basis) {
  const required = inventory(target)
  if (!Array.isArray(observations) || observations.length !== required.size) return null
  const summary = {}
  for (const name of ['BASE', '42', '43', 'BOTH', 'CUT']) {
    summary[name] = { seen: 0, failed: 0, unknown: 0, disabled: 0 }
  }
  const failures = new Set()
  const incomplete = new Set()
  for (const row of observations) {
    if (!Array.isArray(row) || !same(row[8], basis)) return null
    const [key, group, index, build, epoch, result, positive, negative] = row
    const entry = required.get(key)
    if (!entry || entry.group !== group || index !== target.index || build !== cut.code ||
        epoch !== cut.epoch || typeof positive !== 'boolean' || typeof negative !== 'boolean') return null
    if (row.length !== (entry.pair ? 10 : 9)) return null
    let exceeded = false
    let missing = false
    if (entry.pair) {
      const pair = row[9]
      if (!Array.isArray(pair) || pair.length !== 2) return null
      for (const [i, value] of pair.entries()) {
        if (value === null) missing = true
        else if (!entry.enabled || result === 'UNOBSERVED') return null
        else if (value === 'EXCEEDED') exceeded = true
        else if (value !== entry.pair[i]) return null
      }
    }
    required.delete(key)
    const part = summary[group]
    if (!['DISABLED', 'FAILED', 'SEEN', 'UNOBSERVED'].includes(result)) return null
    if (!entry.enabled) {
      if (result !== 'DISABLED' || positive || negative) return null
      part.disabled++
    } else if (result === 'DISABLED') return null
    else if (result === 'FAILED' || exceeded) {
      failures.add(entry.stage)
      part.failed++
    } else {
      if (result === 'UNOBSERVED' && (positive || negative)) return null
      if (result === 'SEEN' && positive && negative && !missing) part.seen++
      else {
        incomplete.add(entry.stage)
        part.unknown++
      }
    }
  }
  if (required.size) return null
  // A later seen result cannot repair an earlier gap. The highest possible
  // comparison is MODELED. No G gate or experiment receives real credit.
  const gate = (stage, prior = 'MODELED') => {
    if (prior === 'FAILED' || failures.has(stage)) return 'FAILED'
    return prior === 'MODELED' && !incomplete.has(stage) ? 'MODELED' : 'HOLD'
  }
  const pre = gate('pre')
  const g4 = gate('g4', pre)
  const g5 = gate('g5', g4)
  const g6 = gate('g6', g5)
  const i6 = target.notice ? gate('i6', g6) : 'DISABLED'
  const g7 = gate('final', g6 === 'FAILED' ? g6 : i6)
  return { summary, gates: { pre, g4, g5, g6, i6, g7 } }
}
