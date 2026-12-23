export const REQUIREMENTS = Object.freeze(['initial_disclosure', 'direct_question_disclosure', 'repeat_disclosure', 'per_output_labeling'])

/** A refused compliance-policy operation. */
export class PolicyError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'PolicyError'
    this.code = code
  }
}

/**
 * Per-vendor AI-identity disclosure policy (MOD-016, MOD-017, MOD-018, D-62, D-63).
 *
 * - Each requirement is stored per provider with its official source and the
 *   date and person that confirmed it; nothing is assumed.
 * - A provider's policy can be enabled only when all four requirements are
 *   confirmed. An unconfirmed provider cannot be used for real-user exchange.
 * - A mandatory per-output label is a vendor adaptation risk: enabling is
 *   refused and the provider must be re-evaluated (MOD-018).
 */
export class VendorPolicyRegistry {
  /** @param {import('node:sqlite').DatabaseSync} db @param {{ clock?: () => Date }} [options] */
  constructor(db, { clock = () => new Date() } = {}) {
    this.#db = db
    this.#clock = clock
  }

  #db
  #clock

  /**
   * Record one requirement as confirmed from an official source.
   * @param {string} provider
   * @param {string} requirement
   * @param {{ required: boolean, method?: string, fixedText?: string, evidence: string, confirmedAt: string, confirmedBy: string }} entry
   */
  confirm(provider, requirement, entry) {
    if (!REQUIREMENTS.includes(requirement)) throw new PolicyError('unknown-requirement', requirement)
    if (typeof entry?.required !== 'boolean') throw new PolicyError('required-unset', 'required must be true or false')
    for (const k of /** @type {const} */ (['evidence', 'confirmedAt', 'confirmedBy'])) {
      if (typeof entry[k] !== 'string' || entry[k].trim() === '') throw new PolicyError('missing-evidence', `${k} is required (MOD-017)`)
    }
    if (requirement === 'direct_question_disclosure' && entry.required && !(typeof entry.fixedText === 'string' && entry.fixedText.trim())) {
      throw new PolicyError('missing-fixed-text', 'a required direct-question disclosure needs its fixed text (INT-039)')
    }
    this.#db.prepare(`INSERT INTO vendor_policies (provider, requirement, required, method, fixed_text, evidence, confirmed_at, confirmed_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (provider, requirement) DO UPDATE SET required = excluded.required, method = excluded.method,
        fixed_text = excluded.fixed_text, evidence = excluded.evidence, confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by`)
      .run(provider, requirement, entry.required ? 1 : 0, entry.method ?? null, entry.fixedText ?? null, entry.evidence, entry.confirmedAt, entry.confirmedBy)
    // Any change to a confirmed policy disables it until re-enabled deliberately.
    this.#setEnabled(provider, false)
  }

  /** @param {string} provider @returns {Record<string, any>} requirement -> row */
  get(provider) {
    return Object.fromEntries(this.#db.prepare('SELECT * FROM vendor_policies WHERE provider = ?').all(provider).map(r => [r.requirement, r]))
  }

  /** @param {string} provider @returns {string[]} requirements not yet confirmed */
  missing(provider) {
    const p = this.get(provider)
    return REQUIREMENTS.filter(r => !(p[r] && p[r].required !== null && p[r].evidence && p[r].confirmed_at && p[r].confirmed_by))
  }

  /** @param {string} provider */
  enable(provider) {
    const missing = this.missing(provider)
    if (missing.length > 0) throw new PolicyError('policy-unconfirmed', `${provider}: unconfirmed requirements: ${missing.join(', ')} (MOD-017)`)
    if (this.get(provider).per_output_labeling.required === 1) {
      throw new PolicyError('vendor-adaptation-risk', `${provider} mandates per-output labeling; re-evaluate the vendor (MOD-018)`)
    }
    this.#setEnabled(provider, true)
  }

  /** @param {string} provider */
  disable(provider) { this.#setEnabled(provider, false) }

  /** @param {string} provider */
  isEnabled(provider) {
    return this.#db.prepare('SELECT enabled FROM vendor_policy_state WHERE provider = ?').get(provider)?.enabled === 1
  }

  /** Gate for real-user exchange (MOD-017). @param {string} provider */
  assertUsableForRealUsers(provider) {
    if (!this.isEnabled(provider)) throw new PolicyError('policy-unconfirmed', `${provider} has no confirmed, enabled compliance policy; real-user exchange refused (MOD-017)`)
  }

  /** @param {string} provider @param {boolean} on */
  #setEnabled(provider, on) {
    this.#db.prepare(`INSERT INTO vendor_policy_state (provider, enabled, changed_at) VALUES (?, ?, ?)
      ON CONFLICT (provider) DO UPDATE SET enabled = excluded.enabled, changed_at = excluded.changed_at`)
      .run(provider, on ? 1 : 0, this.#clock().toISOString())
  }
}
