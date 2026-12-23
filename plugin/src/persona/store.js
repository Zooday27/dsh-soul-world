import { randomUUID } from 'node:crypto'
import { transaction } from '../storage/database.js'
import { EVOLVABLE_LAYERS, FIELD_CATALOG, LAYERS, PERSISTED_LAYERS, isKnownField } from './catalog.js'
import { recordPersonaChange } from './changes.js'

/** A refused personality write. `code` names the violated rule. */
export class PersonaPermissionError extends Error {
  /**
   * @param {string} code - stable reason code.
   * @param {string} message - human-readable detail.
   */
  constructor(code, message) {
    super(message)
    this.name = 'PersonaPermissionError'
    this.code = code
  }
}

/**
 * @typedef {object} ChangeContext
 * @property {string} reason - why the change happens (IDN-009).
 * @property {string} source - originating process, e.g. `formation:<runId>` (IDN-009).
 * @property {string} [relatedExperience] - experience or event reference (EVO-007).
 * @property {number} [confidence] - 0..1 (EVO-007).
 * @property {() => boolean} [precondition] - checked inside the write transaction; unless it returns true the
 *   write is refused (`precondition-failed`) and nothing is written (A21-a2: formation run ownership).
 */

/**
 * Personality store over the six-layer model (IDN-005).
 *
 * There is deliberately no general setter. The only write paths are the two
 * capability objects returned by {@link formationWriter} and {@link evolutionWriter},
 * held by the formation flow and the evolution engine. Snapshots and restores
 * belong to the independent maintenance module (SYS-019), not to this store.
 * No path accepts a user command or configuration as a personality edit (IDN-016, IDN-017).
 */
export class PersonaStore {
  /**
   * @param {import('node:sqlite').DatabaseSync} db - migrated database.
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

  /** Insert an `unknown` row for every catalogued field that has none. Idempotent. */
  initialize() {
    const now = this.#now()
    const insert = this.#db.prepare(
      `INSERT OR IGNORE INTO persona_fields (layer, field, value_json, status, formed_at, updated_at)
       VALUES (?, ?, NULL, 'unknown', NULL, ?)`)
    transaction(this.#db, () => {
      for (const [layer, fields] of Object.entries(FIELD_CATALOG)) {
        for (const field of fields) insert.run(layer, field, now)
      }
    })
  }

  /**
   * Read the persisted personality.
   * @returns {Record<string, Record<string, { value: unknown, status: 'unknown' | 'formed' }>>}
   */
  read() {
    /** @type {Record<string, Record<string, { value: unknown, status: 'unknown' | 'formed' }>>} */
    const out = {}
    for (const row of this.#db.prepare('SELECT layer, field, value_json, status FROM persona_fields ORDER BY layer, field').all()) {
      const layer = /** @type {string} */ (row.layer)
      out[layer] ??= {}
      out[layer][/** @type {string} */ (row.field)] = {
        value: row.value_json === null ? null : JSON.parse(/** @type {string} */ (row.value_json)),
        status: /** @type {'unknown' | 'formed'} */ (row.status),
      }
    }
    return out
  }

  /**
   * List personality change records, oldest first (read-only; IDN-011, EVO-008).
   * @returns {object[]}
   */
  listChanges() {
    return this.#db.prepare('SELECT * FROM persona_changes ORDER BY created_at, rowid').all()
  }

  /**
   * Capability for the formation flow: first fill of fields still unknown (IDN-015, IDN-018).
   * @returns {{ fillUnknown: (layer: string, field: string, value: unknown, ctx: ChangeContext) => void }}
   */
  formationWriter() {
    return Object.freeze({
      fillUnknown: (layer, field, value, ctx) => this.#audited('first_fill', layer, field, value, ctx),
    })
  }

  /**
   * Capability for the evolution engine: evolvable layers only (EVO-001~005).
   * @returns {{ apply: (layer: string, field: string, value: unknown, ctx: ChangeContext) => void }}
   */
  evolutionWriter() {
    return Object.freeze({
      apply: (layer, field, value, ctx) => this.#audited('evolution', layer, field, value, ctx),
    })
  }

  /**
   * Refused write attempts, newest last (EVO-002 "rejected and recorded"; management audit).
   * Rows hold the reason code, writer, target, source and the stated reason — never the refused value.
   * @returns {object[]}
   */
  listRefusals() {
    return this.#db.prepare('SELECT * FROM persona_write_refusals ORDER BY created_at, rowid').all()
  }

  #now() {
    return this.#clock().toISOString()
  }

  /**
   * Perform a write; if it is refused, record the refusal (after any rollback, so the
   * refused value can never be committed) and rethrow.
   * @param {'first_fill' | 'evolution'} kind @param {string} layer @param {string} field @param {unknown} value @param {ChangeContext} ctx
   */
  #audited(kind, layer, field, value, ctx) {
    try {
      this.#write(kind, layer, field, value, ctx)
    } catch (e) {
      if (e instanceof PersonaPermissionError) {
        const clip = (/** @type {unknown} */ v, n) => (typeof v === 'string' ? v.slice(0, n) : v === undefined || v === null ? null : String(v).slice(0, n))
        this.#db.prepare('INSERT INTO persona_write_refusals (id, created_at, writer, layer, field, code, source, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(this.#newId(), this.#now(), kind === 'first_fill' ? 'formation' : 'evolution', clip(layer, 64) ?? '', clip(field, 64) ?? '', e.code,
            clip(ctx?.source, 200), clip(ctx?.reason, 200))
      }
      throw e
    }
  }

  /**
   * @param {'first_fill' | 'evolution'} kind
   * @param {string} layer
   * @param {string} field
   * @param {unknown} value
   * @param {ChangeContext} ctx
   */
  #write(kind, layer, field, value, ctx) {
    this.#checkTarget(layer, field)
    if (kind === 'evolution' && !EVOLVABLE_LAYERS.has(layer)) {
      throw new PersonaPermissionError('core-layer-protected', `evolution cannot write ${layer}.${field}`)
    }
    if (value === undefined || value === null) {
      throw new PersonaPermissionError('empty-value', 'a personality value must be present; unknown is the initial state')
    }
    if (typeof ctx?.reason !== 'string' || ctx.reason.trim() === '' || typeof ctx?.source !== 'string' || ctx.source.trim() === '') {
      throw new PersonaPermissionError('missing-provenance', 'reason and source are required (IDN-009)')
    }
    if (kind === 'evolution') {
      if (typeof ctx.relatedExperience !== 'string' || ctx.relatedExperience.trim() === '') {
        throw new PersonaPermissionError('missing-experience', 'evolution requires a related experience (EVO-006, EVO-007)')
      }
      if (typeof ctx.confidence !== 'number' || !(ctx.confidence >= 0 && ctx.confidence <= 1)) {
        throw new PersonaPermissionError('invalid-confidence', 'evolution requires confidence in [0, 1] (EVO-007)')
      }
    }
    const valueJson = JSON.stringify(value)
    transaction(this.#db, () => {
      if (ctx.precondition !== undefined && ctx.precondition() !== true) {
        throw new PersonaPermissionError('precondition-failed', 'the writer no longer meets its precondition; nothing was written (A21-a2)')
      }
      const current = this.#db.prepare('SELECT value_json, status FROM persona_fields WHERE layer = ? AND field = ?').get(layer, field)
      if (kind === 'first_fill' && current !== undefined && current.status === 'formed') {
        throw new PersonaPermissionError('field-already-formed', `${layer}.${field} is already formed and protected (IDN-018)`)
      }
      const now = this.#now()
      this.#db.prepare(
        `INSERT INTO persona_fields (layer, field, value_json, status, formed_at, updated_at)
         VALUES (?, ?, ?, 'formed', ?, ?)
         ON CONFLICT (layer, field) DO UPDATE SET
           value_json = excluded.value_json, status = 'formed',
           formed_at = COALESCE(persona_fields.formed_at, excluded.formed_at),
           updated_at = excluded.updated_at`,
      ).run(layer, field, valueJson, now, now)
      recordPersonaChange(this.#db, {
        id: this.#newId(), kind, layer, field, beforeJson: /** @type {string | null} */ (current?.value_json ?? null),
        afterJson: valueJson, reason: ctx.reason, source: ctx.source, relatedExperience: ctx.relatedExperience,
        confidence: typeof ctx.confidence === 'number' ? ctx.confidence : null, createdAt: now,
      })
    })
  }

  /** @param {string} layer @param {string} field */
  #checkTarget(layer, field) {
    if (layer === LAYERS.TEMPORARY_BEHAVIOR) {
      throw new PersonaPermissionError('temporary-not-persisted', 'temporary behavior is never persisted (EVO-005)')
    }
    if (!PERSISTED_LAYERS.has(layer)) {
      throw new PersonaPermissionError('layer-not-writable', `${layer} is not written by the personality store`)
    }
    if (!isKnownField(layer, field)) {
      throw new PersonaPermissionError('unknown-field', `${layer}.${field} is not a catalogued field`)
    }
  }
}
