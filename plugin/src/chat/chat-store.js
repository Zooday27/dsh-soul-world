import { randomUUID } from 'node:crypto'
import { transaction } from '../storage/database.js'

/**
 * Raw chat record (MEM-021 layer) with explicit message kinds (D-63, C-37, C-38).
 *
 * `service_notice` rows are compliance disclosures sent by the control layer;
 * they are kept only as compliance records. Every view handed to character
 * cognition — reply context, memory extraction, diary, emotion, relationship
 * and evolution inputs — is built from {@link cognitionView} or
 * {@link memoryExtractionView}, which exclude them by construction.
 */
export class ChatStore {
  /**
   * @param {import('node:sqlite').DatabaseSync} db
   * @param {{ clock?: () => Date, newId?: () => string }} [options]
   */
  constructor(db, { clock = () => new Date(), newId = randomUUID } = {}) {
    this.#db = db
    this.#clock = clock
    this.#newId = newId
  }

  #db
  #clock
  #newId

  /** @param {'user' | 'character' | 'service_notice'} kind @param {string} text @param {string | null} disclosureId */
  #append(kind, text, disclosureId) {
    if (typeof text !== 'string' || text === '') throw new TypeError('message text required')
    return transaction(this.#db, () => {
      const seq = /** @type {number} */ (this.#db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM chat_messages').get().n)
      const id = this.#newId()
      this.#db.prepare('INSERT INTO chat_messages (id, seq, kind, text, created_at, disclosure_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, seq, kind, text, this.#clock().toISOString(), disclosureId)
      return { id, seq }
    })
  }

  /** @param {string} text */
  appendUser(text) { return this.#append('user', text, null) }

  /** @param {string} text - an output that already passed the identity guard. */
  appendCharacter(text) { return this.#append('character', text, null) }

  /**
   * Record a compliance service notice. Only valid for an audited disclosure whose text matches.
   * @param {string} disclosureId @param {string} text
   */
  appendServiceNotice(disclosureId, text) {
    const d = this.#db.prepare('SELECT text FROM compliance_disclosures WHERE id = ?').get(disclosureId)
    if (d === undefined || d.text !== text) throw new Error('service notices must match an audited compliance disclosure')
    return this.#append('service_notice', text, disclosureId)
  }

  /**
   * Messages visible to character cognition (A-class context). Never includes service notices.
   * @param {{ limit?: number }} [options]
   * @returns {{ seq: number, kind: 'user' | 'character', text: string, created_at: string }[]}
   */
  cognitionView({ limit = 200 } = {}) {
    return /** @type {any} */ (this.#db.prepare(
      "SELECT seq, kind, text, created_at FROM chat_messages WHERE kind IN ('user', 'character') ORDER BY seq DESC LIMIT ?",
    ).all(limit).reverse())
  }

  /**
   * Input for long-term memory extraction (A13). Never includes service notices.
   * @param {{ afterSeq?: number }} [options]
   */
  memoryExtractionView({ afterSeq = 0 } = {}) {
    return /** @type {{ seq: number, kind: 'user' | 'character', text: string, created_at: string }[]} */ (/** @type {any} */ (this.#db.prepare(
      "SELECT seq, kind, text, created_at FROM chat_messages WHERE kind IN ('user', 'character') AND seq > ? ORDER BY seq",
    ).all(afterSeq)))
  }

  /** Full record for the management entry, including service notices (audit). */
  managementView() {
    return this.#db.prepare('SELECT * FROM chat_messages ORDER BY seq').all()
  }
}
