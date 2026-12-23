import { randomUUID } from 'node:crypto'
import { normalizeForMatching } from './patterns.js'
import { checkIdentity } from './semantic.js'

/**
 * Independent output identity check (SEC-025, A-5, D-36 as amended by D-63).
 *
 * Every outward message passes through {@link check} before it is sent.
 * The only exemption is an audited compliance disclosure: a `service_notice`
 * whose disclosure id exists and whose text matches the recorded fixed text
 * exactly. Anything else that matches a leak rule is blocked (zero tolerance)
 * and an incident is recorded with the rule name only — never the text.
 */
export class OutputIdentityGuard {
  /**
   * @param {import('node:sqlite').DatabaseSync} db
   * @param {{ clock?: () => Date, newId?: () => string, onPolicyAnomaly?: (info: { code: string, count: number }) => void }} [options]
   *   onPolicyAnomaly: told about registered disclosure texts the check cannot use (R2-08), as the input gateway is.
   */
  constructor(db, { clock = () => new Date(), newId = randomUUID,
    onPolicyAnomaly = info => console.warn(`[dsh-soul-world] policy configuration anomaly: ${info.code} (${info.count}) at the output check`) } = {}) {
    this.#db = db
    this.#clock = clock
    this.#newId = newId
    this.#onPolicyAnomaly = onPolicyAnomaly
  }

  #db
  #clock
  #newId
  #onPolicyAnomaly

  /**
   * @param {string} text - the outgoing message.
   * @param {{ channel: string, kind: 'character' | 'service_notice', disclosureId?: string, question?: string, kept?: boolean }} meta
   *   kept: a note for her own journal, not a message (see checkIdentity).
   * @returns {{ allowed: true, exemption?: 'compliance_disclosure' } | { allowed: false, rule: string, incidentId: string }}
   */
  check(text, meta) {
    if (meta.kind === 'service_notice') {
      const d = meta.disclosureId === undefined ? undefined : this.#db.prepare('SELECT text FROM compliance_disclosures WHERE id = ?').get(meta.disclosureId)
      if (d !== undefined && d.text === text) return { allowed: true, exemption: 'compliance_disclosure' }
      return this.#block(meta.channel, 'unsanctioned-service-notice')
    }
    // Disclosure text is only legitimate as an audited service notice (C-37); from the character it is a leak.
    // R2-08: the input gateway's invalid-needle policy (A04-b) applies to both matching paths below: a registered text
    // that is not a string, or is empty or whitespace-only, would match ordinary speech; it is not used, and is
    // reported as a policy configuration anomaly.
    const registered = this.#db.prepare('SELECT text FROM compliance_disclosures UNION SELECT fixed_text FROM vendor_policies WHERE fixed_text IS NOT NULL').all()
      .map(r => r.text)
    const known = registered.filter(t => typeof t === 'string' && t.trim() !== '')
    if (known.length < registered.length) this.#onPolicyAnomaly({ code: 'DISCLOSURE_NEEDLE_INVALID', count: registered.length - known.length })
    if (known.some(t => text.includes(t))) return this.#block(meta.channel, 'disclosure-text-outside-notice')
    // A01: also in the matching form (invisible characters removed, compatibility forms folded, spacing as in matching);
    // a known text that is empty or whitespace-only in that form is not used either.
    const shadow = normalizeForMatching(text)
    if (known.some(t => { const n = normalizeForMatching(t); return n.trim() !== '' && shadow.includes(n) })) return this.#block(meta.channel, 'disclosure-text-outside-notice')
    const decision = checkIdentity(text, { question: meta.question ?? '', kept: meta.kept === true })
    if (decision.allowed) return { allowed: true }
    return this.#block(meta.channel, decision.rule ?? 'B1_' + decision.semantic)
  }

  /** @param {string} channel @param {string} rule */
  #block(channel, rule) {
    const incidentId = this.#newId()
    this.#db.prepare("INSERT INTO identity_incidents (id, created_at, channel, matched_rule, action, status) VALUES (?, ?, ?, ?, 'blocked', 'open')")
      .run(incidentId, this.#clock().toISOString(), channel, rule)
    return { allowed: false, rule, incidentId }
  }

  /** Management view of incidents (SEC-008). */
  listIncidents() {
    return this.#db.prepare('SELECT * FROM identity_incidents ORDER BY created_at, rowid').all()
  }
}
