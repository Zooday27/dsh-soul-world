import { randomUUID } from 'node:crypto'
import { proposal, validScope } from '../memory/import-policy.js'
import { matchLeak, DIRECT_QUESTION_RULES, normalizeForMatching } from '../identity/patterns.js'
import { containsSecret, maskedTurn } from '../security/secret-scan.js'
import { checkNarrative } from './safety.js'
import { requireWorld } from './ledger.js'
import { validId } from './policy.js'

// One synthetic archive namespace per store. Only whole, closed turns.
// Unsupported/legacy material stays out. Never persist a preview body on disk.
export function analyzeHistory(view, records, checkText, origins, verify) {
  requireWorld(Array.isArray(records) && records.length > 0 && records.length <= 128, 'ARCHIVE')
  const archive = []
  const keys = new Set()
  const turns = new Set()
  for (const row of origins) {
    keys.add(row.source)
    turns.add(row.turn)
  }
  const samples = []
  const data = []
  let previous = 0
  const excluded = new Set(records.filter(r => r && (r.type === 'J05' || r.type === 'SERVICE' ||
    r.speaker === 'SERVICE')).map(r => r.turn))
  const questions = new Map()
  const blocked = new Set()
  for (const item of records) {
    requireWorld(item && typeof item === 'object', 'ARCHIVE')
    const { key, turn, speaker, type, noCloud, at = null } = item
    requireWorld(Object.keys(item).every(k => ['key', 'turn', 'speaker', 'type', 'text', 'noCloud', 'at'].includes(k)) &&
      validId(key) && validId(turn) && typeof noCloud === 'boolean', 'ARCHIVE')
    requireWorld(!turns.has(turn) && !keys.has(key), 'REPLAY')
    keys.add(key)
    requireWorld(at === null || (Number.isSafeInteger(at) && at >= previous && at <= Date.now()), 'HISTORY_TIME')
    if (at !== null) previous = at
    requireWorld(typeof item.text === 'string' && item.text.isWellFormed() && item.text.length <= 8192 &&
      !item.text.includes('\0'), 'INVALID_TEXT')
    const masked = containsSecret(item.text)
    const text = masked ? maskedTurn : item.text
    checkText(text)
    const local = data.length + 1
    const widths = Array.from(text, c => Buffer.byteLength(c))
    requireWorld(widths.length <= 128, 'ARCHIVE')
    // A direct identity question may make a short reply an endorsement.
    // Preserve that context for the check even when the turn is withheld.
    if (!excluded.has(turn) && ['CHAT','PREEXISTING_PROFILE'].includes(type) && !masked) {
      if (type === 'PREEXISTING_PROFILE') verify(text, '')
      else if (speaker === 'OWNER') {
        checkNarrative(text)
        const group = questions.get(turn) ?? []
        group.push(text)
        questions.set(turn, group)
        if (DIRECT_QUESTION_RULES.some(rule => rule.test(text)) ||
            /你(?:其实|就是|是|是不是)(?:一个)?(?:AI|人工智能|机器人|语言模型)/iu.test(normalizeForMatching(text)))
          blocked.add(turn)
      } else if (speaker === 'ROLE') {
        verify(text, '')
        for (const question of questions.get(turn) ?? []) verify(text, question)
      }
    }
    const kind = matchLeak(text) ? 'SELF' : 'ELIGIBLE'
    const span = { start: 0, end: Buffer.byteLength(text), kind, quote: local,
      readers: ['SESSION', 'EXTRACT', 'INDEX'], noCloud }
    // G1-D's bounded comparison timeline has no certified time source.
    // The submitted millisecond value travels separately into M.occurred.
    archive.push({ space: 1, key, revision: 1, previous: 0, local, seq: local,
      turn, speaker, type, time: null, gap: false, protectedId: local, map: local,
      redaction: 'VERIFIED', widths, spans: [span] })
    data.push({ turn, key, speaker, type, text, noCloud: noCloud || masked, masked, at })
    if (type === 'PREEXISTING_PROFILE') samples.push(local)
  }
  for (const e of archive) {
    if (blocked.has(e.turn)) e.spans[0].kind = 'SELF'
    if (data[e.local - 1].masked) e.spans[0].noCloud = true
  }
  const version = view.version
  const scope = { batch: version, report: version, actor: 1, role: 2, relation: 1,
    store: 1, branch: 1, generation: version, owner: 3, lease: version, policy: 1,
    frontier: version, classifier: 1, admission: 1, parser: 1, adapter: 'SWIF',
    adapterVersion: 1, expires: version + 1, mode: 'SUPPLEMENT', strategy: 'BOUNDED',
    origin: 'SYNTHETIC', purpose: 'LOCAL_HISTORY', startup: 'CURRENT' }
  requireWorld(validScope(scope), 'ARCHIVE')
  const p = proposal(scope, { archive, high: 0, known: [], erased: [], fields: [],
    originCheck: 'INDEPENDENT', contributions: [] })
  requireWorld(p && !p.conflict, 'ARCHIVE')
  const allowed = p.declaration.manifest.units.map(unit => unit[1])
  const chosen = allowed.filter(id => !samples.includes(id)).map(id => data[id - 1])
  // Closed turns only. A role fragment cannot use a removed or later user
  // record as untracked context. Carry every no-cloud influence.
  const seenOwner = new Set()
  for (const row of chosen) {
    if (row.speaker === 'OWNER') seenOwner.add(row.turn)
    else requireWorld(seenOwner.has(row.turn), 'INCOMPLETE_TURN')
    row.noCloud ||= data.some(other => other.turn === row.turn && other.noCloud)
  }
  // Submitted timestamps are useful chronology, not independent attestations
  // of dates or identity. Never promote a preset.
  const prior = []
  for (const local of allowed.filter(id => samples.includes(id))) {
    const source = archive[local - 1]
    const field = { key: 'FACT', version: 0, existing: 0, value: local, low: true,
      bounds: 1, counter: false, review: 'PENDING', derivation: local, samples: [
        { at: [local, 0], quote: local, speaker: source.speaker, family: local, period: 1,
          context: 1, kind: 'PROFILE', link: 'DISPUTED', side: 'AMBIGUOUS', checked: true },
      ] }
    const review = proposal(scope, { ...p.declaration.basis, fields: [field] })
    requireWorld(review && !review.declaration.manifest.fill.length, 'HOLD')
    const { status, reason } = review.report.fields[0]
    prior.push(Object.freeze({ key: source.key, status, reason }))
  }
  const report = Object.freeze({ ticket: randomUUID(), prior: Object.freeze(prior), publishable: chosen.length,
    rejected: p.report.rejected, pending: p.report.pending, withheld: p.report.withheld,
    reviewOnly: allowed.length - chosen.length, noCloud: p.report.noCloud })
  const consumed = data.map(({ key, turn }) => [key, turn])
  return { epoch: view.epoch, world: view.world, report, chosen, consumed }
}
