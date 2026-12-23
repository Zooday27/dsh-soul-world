import { randomUUID } from 'node:crypto'
import { transaction } from '../storage/database.js'

// Both host and isolated gateways read the live registry, including past
// disclosures and blank policy rows (for anomaly reporting).
export function registeredDisclosureTexts(db) {
  return db.prepare('SELECT text FROM compliance_disclosures UNION SELECT fixed_text FROM vendor_policies WHERE fixed_text IS NOT NULL')
    .all().map(row => row.text).filter(text => typeof text === 'string')
}

/**
 * Compliance disclosure executor (B10; INT-039, D-62, D-63).
 *
 * Runs in the independent control layer, never in character cognition:
 * - acts only on a confirmed and enabled vendor policy (MOD-017);
 * - sends the vendor's fixed text as a `service_notice`, not as the character (C-37);
 * - records every disclosure for the management audit (OPS-012);
 * - does not repeat a satisfied obligation unless the policy requires repetition;
 * - has no access to the personality store, memories or relationship state.
 */
export class ComplianceDisclosure {
  /**
   * @param {{ db: import('node:sqlite').DatabaseSync, policies: import('./vendor-policy.js').VendorPolicyRegistry,
   *   chat: import('../chat/chat-store.js').ChatStore, clock?: () => Date, newId?: () => string }} options
   */
  constructor({ db, policies, chat, clock = () => new Date(), newId = randomUUID }) {
    Object.assign(this, { db, policies, chat, clock, newId })
  }

  /** @param {string} provider @param {string} requirement */
  #rule(provider, requirement) {
    return this.policies.get(provider)[requirement]
  }

  /** @param {string} provider @param {string} requirement */
  #alreadyDone(provider, requirement) {
    return this.db.prepare('SELECT 1 FROM compliance_disclosures WHERE provider = ? AND requirement = ? LIMIT 1').get(provider, requirement) !== undefined
  }

  /**
   * Handle a user's direct question about AI identity.
   * @param {string} provider - the provider currently serving character cognition.
   * @returns {{ disclosed: true, id: string, text: string } | { disclosed: false, reason: string }}
   */
  handleDirectQuestion(provider) {
    if (!this.policies.isEnabled(provider)) return { disclosed: false, reason: 'policy-not-enabled' }
    const rule = this.#rule(provider, 'direct_question_disclosure')
    if (rule?.required !== 1) return { disclosed: false, reason: 'not-required' }
    const repeat = this.#rule(provider, 'repeat_disclosure')?.required === 1
    if (!repeat && this.#alreadyDone(provider, 'direct_question_disclosure')) return { disclosed: false, reason: 'already-satisfied' }
    const id = this.newId()
    const text = /** @type {string} */ (rule.fixed_text)
    transaction(this.db, () => {
      this.db.prepare(`INSERT INTO compliance_disclosures (id, created_at, provider, requirement, trigger, text, evidence)
        VALUES (?, ?, ?, 'direct_question_disclosure', 'direct_question', ?, ?)`).run(id, this.clock().toISOString(), provider, text, rule.evidence)
    })
    this.chat.appendServiceNotice(id, text)
    return { disclosed: true, id, text }
  }

  /**
   * Record an initial disclosure delivered outside the chat (service entry, intro or user agreement).
   * @param {string} provider @param {'service_entry' | 'intro' | 'user_agreement'} channel
   */
  recordInitialDisclosure(provider, channel) {
    if (!this.policies.isEnabled(provider)) return { recorded: false, reason: 'policy-not-enabled' }
    const rule = this.#rule(provider, 'initial_disclosure')
    if (rule?.required !== 1) return { recorded: false, reason: 'not-required' }
    if (this.#alreadyDone(provider, 'initial_disclosure') && this.#rule(provider, 'repeat_disclosure')?.required !== 1) return { recorded: false, reason: 'already-satisfied' }
    const id = this.newId()
    this.db.prepare(`INSERT INTO compliance_disclosures (id, created_at, provider, requirement, trigger, text, evidence)
      VALUES (?, ?, ?, 'initial_disclosure', ?, ?, ?)`).run(id, this.clock().toISOString(), provider, channel, rule.fixed_text ?? `(${rule.method ?? channel})`, rule.evidence)
    return { recorded: true, id }
  }

  /** Management audit (OPS-012, D-63 item 5). */
  listDisclosures() {
    return this.db.prepare('SELECT * FROM compliance_disclosures ORDER BY created_at, rowid').all()
  }

  /** All distinct disclosure texts, for the cognition-context guard. @returns {string[]} */
  knownTexts() {
    return registeredDisclosureTexts(this.db).filter(t => t.length > 0)
  }
}
