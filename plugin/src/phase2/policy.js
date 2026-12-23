import { compareFragment } from '../memory/admission.js'
import { publishedMarks } from '../memory/lifecycle.js'
import { projectText, restrictions } from '../memory/memory-projection.js'
import { annotation, register, evaluate } from '../memory/privacy-filter.js'
import { reviewBaseline } from '../memory/change-review.js'
import { switchBoundary } from '../memory/import-session.js'
import { requireWorld } from './ledger.js'

const products = {
  persona: ['P1a', 'USER'], user: ['P1a', 'USER'], reply: ['P1b', 'REPLY'],
  memory: ['P7', 'CLAIM'], summary: ['P5', 'SUMMARY'], view: ['P4', 'PRESENT'],
}
const permissions = ['local', 'grant', 'purpose', 'recipient', 'audience', 'coverage', 'fade', 'consent']
const cellNames = Array.from({ length: 24 }, (_, i) => 'UC-' + String(i + 1).padStart(2, '0'))
export const cells = Object.freeze(Object.fromEntries(cellNames.map(k => [k, 'IRRELEVANT'])))
const irrelevant = { ...cells, 'J-04': 'IRRELEVANT', C05: 'IRRELEVANT' }
const rules = Object.fromEntries(permissions.map(k => [k, true]))
const base = Object.freeze({ notice: false, expand: false, choices: [], c05: false })
const speaker = row => row.kind === 'user' || row.kind === 'persona' ? 1 : 2
const normalize = text => text.normalize('NFKC').toLowerCase()
export const validId = id => Number.isSafeInteger(id) && id > 0 && id < 100000000

export function reviewAt(epoch, profile = base) {
  const n = epoch + 1
  const result = reviewBaseline({ branch: 1, generation: n, epoch: n, deletion: n,
    restriction: n, noCloud: n, vendor: n, custody: n, code: 1, event: 0,
    state: 'PRE', frontier: 'CURRENT', replay: true }, profile)
  const boundary = switchBoundary(profile.notice, profile.expand, false, false, false)
  requireWorld(boundary !== 'ISOLATE')
  return { ...result, boundary }
}

// Private snapshot while S is locked. The service owns one role, one owner,
// one local channel and one pinned provider per store. IDs are scoped by world.
export function snapshot(cut) {
  const { main, epoch, world, own = 1 } = cut
  const version = epoch + 1
  requireWorld(reviewAt(epoch).code === 'ACCOUNTED')
  const rows = new Map()
  const heads = new Map()
  const graph = {
    edges: new Map(), atoms: new Map(), marks: new Map(), rows: new Map(), heads,
    erased: new Set(), excluded: new Set(), partial: new Set(), loss: new Map(),
    routes: new Map(), window: 'CURRENT',
  }
  const marks = publishedMarks(main.prepare('SELECT * FROM p2_marks ORDER BY seq').all())
  const revoked = marks.some(mark => mark.kind === 'VENDOR')
  for (const mark of marks) {
    if (mark.kind !== 'VENDOR') graph.marks.set(mark.id, {
      target: mark.target, kind: mark.kind === 'ACCESS' ? 'HIDE' : mark.kind,
    })
  }
  for (const r of main.prepare('SELECT * FROM p2_items ORDER BY id').iterate()) {
    const { id, kind, born, body, thread, prior } = r
    const inputs = JSON.parse(r.parents)
    const controls = JSON.parse(r.controls)
    const deps = [...inputs, ...controls]
    requireWorld(validId(id) && born <= epoch && Object.hasOwn(products, kind) &&
      deps.every(n => rows.has(n)) && new Set(deps).size === deps.length &&
      (!prior || (heads.get(thread)?.id === prior && deps.includes(prior))))
    heads.set(thread, { id, status: 'OPEN' })
    const imported = /^\d+:\d+$/.test(r.origin)
    const past = imported || deps.some(n => rows.get(n).past)
    const classification = deps.reduce((bits, n) => bits | rows.get(n).classification, r.material)
    requireWorld(Number.isInteger(r.material) && r.material > 0 && r.material <= 7)
    // Typed journal bodies never enter generic retrieval or raw context.
    const social = r.origin?.startsWith('p3:') === true
    const row = { ...r, inputs, controls, social, imported, past, classification, own: classification === own,
      size: body === null ? 0 : Buffer.byteLength(body) }
    rows.set(id, row)
    graph.edges.set(id, deps)
    if (body === null) graph.erased.add(id)
    graph.atoms.set(id, { speaker: speaker(row) === 1 ? 'OWNER' : 'ROLE', turn: id, event: id,
      admitted: body !== null, noCloud: r.no_cloud === 1, quote: id })
    if (!social) graph.rows.set(id, { id, thread, group: thread, type: kind === 'view' ? 'VIEW' : 'FACT',
      expression: 'EXPRESSED', era: past ? 'PAST' : 'PRESENT', term: normalize(body ?? ''), support: [id], inline: [] })
  }
  const flags = restrictions(graph)
  for (const row of rows.values()) {
    row.flags = flags.get(row.id)
    row.current = heads.get(row.thread).id === row.id
    if (row.past) heads.get(row.thread).status = 'PAST'
  }
  return { rows, graph, marks, revoked, epoch, version, world }
}

function lineage(view, target) {
  const seen = new Set([target.id])
  for (const n of seen) {
    requireWorld(seen.size <= 128, 'LINEAGE_LIMIT')
    for (const parent of view.graph.edges.get(n)) seen.add(parent)
  }
  return [...seen].sort((a, b) => a - b).map(n => view.rows.get(n))
}

function localAdmission(view, row, nodes) {
  const { id, size, born } = row
  const cut = view.version
  const fragment = 'f' + id.toString(16).padStart(8, '0')
  const request = { consumer: 'SYNTHETIC_SELECTOR', operation: 'COMPARE_ID', purpose: 'STRUCTURE',
    channel: 'LOCAL', fragment, principal: 1, recipient: 1, subject: 2, relation: 1, audience: 1,
    request: cut, attempt: 1 }
  const target = { id, revision: born, event: id, turn: id, speaker: speaker(row), subject: 2, relation: 1 }
  const atom = { fragment, parent: id, revision: born, map: id, seal: born, start: 0, end: size }
  const front = { cut, store: 1, branch: 1, generation: cut, incarnation: 1, publication: cut,
    verifier: 1, endpoint: 1, deletion: cut, restriction: cut, vendor: cut }
  const version = { ...front, policy: 1, audience: 1, consent: cut, classification: 1,
    registry: cut, coverage: cut, switches: 1, labels: cut, evidence: cut, rules: 1, proof: cut }
  const binding = { registered: true, envelope: request, version, target, atom }
  const evidence = {
    intent: { envelope: request, version },
    source: { cut, key: target, fragment, registered: true, classification: 'CURRENT' },
    span: { cut, atom, size, unit: 'UTF8', trusted: true, aligned: true, single: true, visible: true },
    lineage: {
      cut, complete: true, reverse: true, scope: fragment,
      manifest: nodes.map(n => ({ id: n.id, revision: n.born, parents: view.graph.edges.get(n.id) })),
      nodes: nodes.map(n => ({ id: n.id, revision: n.born, origin: 'REGISTERED',
        deletion: n.body === null ? 'CLEARED' : 'NONE', turnExcluded: false, kind: 'COGNITIVE',
        local: !n.flags.hidden, noCloud: n.flags.tainted, vendor: view.revoked ? 'REVOKED' : 'CURRENT',
        invalidating: false })),
    },
    policy: { cut, rule: 1, scope: fragment, effect: request, cells: irrelevant,
      notice: 'PRE', switch42: 'OFF', switch43: 'OFF', judgment: 'IRRELEVANT', validity: 'VALID',
      attested: true, expanded: false, needs42: false, needs43: false, published: true, ...rules },
    frontier: { ...front, effect: request, status: 'CURRENT', unique: true, independent: true,
      continuous: true, replay: 'COMPLETE', l04: 'KNOWN' },
    use: { cut, effect: request, from: cut, now: cut, until: cut + 1, cancelled: false, status: 'READY' },
  }
  requireWorld(compareFragment(request, binding, evidence).selection?.fragment === fragment, 'DENIED')
}

function privateReader(view, rows, target, cloud) {
  const g = {
    nodes: new Map(), excluded: new Set(), deleted: new Set(), labels: new Map(),
    valid: new Map(), retired: new Set(), current: 0, epoch: view.version,
    scope: { owner: 1, relation: 1 }, permitted: !view.revoked,
    context: { audience: 'OWNER', relation: 1, channel: 'DSH', compatible: true },
  }
  for (const r of rows) {
    const [product, kind] = products[r.kind]
    const record = { id: r.id, product, kind, turn: r.id, revision: r.born, span: [0, r.size, r.size],
      inputs: r.inputs, influences: r.controls, transforms: [], cluster: 0,
      group: ['P4', 'P7'].includes(product) ? r.id : 0, notice: 0, made: view.version,
      origin: 'SYNTHETIC', coverage: 'EXACT', choices: [] }
    requireWorld(register(g, record) === 'CHANGED', 'ISOLATE')
    if (r.no_cloud || view.marks.some(e => e.kind === 'NO_CLOUD' && e.target === r.id)) {
      const mark = { op: 'MARK', id: r.id, target: r.id, revision: r.born, kind: 'NO_CLOUD',
        reach: 'ALL', span: [0, r.size], subject: 2, rule: 1 }
      requireWorld(annotation(g, mark, 1) === 'CHANGED')
    }
  }
  const result = evaluate(g, { op: 'PLAN', reader: cloud ? 7 : 1, targets: [target.id],
    clean: cloud, qualified: [], room: 128, purpose: cloud ? 'FIRST' : 'LOCAL', check: 'VALID' })
  requireWorld(result.code === 'PLANNED', cloud ? 'CLOUD_DENIED' : 'DENIED')
}

export function authorize(view, id, { cloud = false, historical = false } = {}) {
  const row = view.rows.get(id)
  requireWorld(row && (row.current || historical) && !row.flags.hidden && !row.flags.lost &&
    !row.flags.faded, 'DENIED')
  const nodes = lineage(view, row)
  localAdmission(view, row, nodes)
  privateReader(view, nodes, row, cloud)
  return row
}

export function recall(view, query, limit, history, cloud = false) {
  requireWorld(typeof query === 'string' && query.length <= 128 && query.isWellFormed() &&
    Number.isInteger(limit) && limit >= 1 && limit <= 100 && typeof history === 'boolean', 'QUERY')
  // The cloud reader ranks only permitted durable memory heads. Never take
  // a local top-k then discard hidden hits (which would bias the ranking).
  const graph = cloud ? { ...view.graph, rows: new Map([...view.graph.rows].filter(([id]) =>
    ['view', 'memory', 'summary'].includes(view.rows.get(id).kind))) } : view.graph
  const selected = projectText(graph, { op: 'SELECT', key: normalize(query),
    use: history ? 'HISTORY' : 'RECALL', ceiling: limit, reserved: 0, cue: null, clean: cloud })
  if (selected.code === 'EMPTY') return []
  requireWorld(selected.code === 'SELECTED', 'QUERY')
  return selected.rows.map(item => authorize(view, item.id, { historical: history, cloud }))
}
