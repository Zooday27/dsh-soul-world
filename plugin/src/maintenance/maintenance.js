import { createHash, randomUUID } from 'node:crypto'
import { transaction } from '../storage/database.js'
import { CORE_LAYERS, FIELD_CATALOG } from '../persona/catalog.js'
import { recordPersonaChange } from '../persona/changes.js'
import { stripPlaceholders } from '../persona/placeholders.js'

/** Finding categories that permit a restore (D-27, EVO-010). */
export const RESTORABLE_CATEGORIES = Object.freeze(new Set(['system_fault', 'malicious_tampering']))

/** A refused maintenance operation. */
export class MaintenanceError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'MaintenanceError'
    this.code = code
  }
}

const sha256 = (/** @type {string} */ text) => createHash('sha256').update(text, 'utf8').digest('hex')

/**
 * Independent system maintenance module (SYS-019, D-27).
 *
 * Permission boundary:
 * - It is the only component that may restore personality data, and it can
 *   only restore contents it captured itself in a snapshot — there is no API
 *   that accepts personality values, so it cannot be used to edit a personality.
 * - A restore requires an open finding of category `system_fault` or
 *   `malicious_tampering` recorded by its own checks; there is no cause-less restore.
 * - Unexplained changes are flagged and never rolled back (EVO-015).
 * - The character, the model and the user have no write path through it;
 *   the user only reads its audit trail (EVO-016).
 */
export class MaintenanceModule {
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

  #now() { return this.#clock().toISOString() }

  /**
   * Capture the current personality as a valid snapshot with a content hash (EVO-014).
   * @param {string} reason
   * @returns {string} snapshot id
   */
  snapshot(reason) {
    if (typeof reason !== 'string' || reason.trim() === '') throw new MaintenanceError('missing-reason', 'snapshot reason required')
    const rows = this.#db.prepare('SELECT layer, field, value_json, status, formed_at FROM persona_fields ORDER BY layer, field').all()
    const data = JSON.stringify(rows)
    const id = this.#newId()
    this.#db.prepare('INSERT INTO persona_snapshots (id, created_at, valid, reason, data_json, sha256) VALUES (?, ?, 1, ?, ?, ?)')
      .run(id, this.#now(), reason, data, sha256(data))
    this.#audit('snapshot', null, { snapshotId: id, reason })
    return id
  }

  /**
   * Snapshot only when no finding is open in the database, including any just recorded by
   * {@link runChecks} (A05, A06): a snapshot never captures a state that has an open finding.
   * A snapshot marked invalid without the finding that records why also blocks it (O-02), independently of the checks.
   * Otherwise nothing is captured and the skip is recorded with its reason. The check and the
   * snapshot share one transaction (the caller's, when one is open).
   * @param {string} reason
   * @returns {string | null} snapshot id, or null when skipped
   */
  snapshotIfClean(reason) {
    if (typeof reason !== 'string' || reason.trim() === '') throw new MaintenanceError('missing-reason', 'snapshot reason required')
    return this.#atomic(() => {
      const open = /** @type {number} */ (this.#db.prepare("SELECT count(*) AS n FROM maintenance_findings WHERE status = 'open'").get().n)
      const unexplained = this.#invalidWithoutFinding().length
      if (open > 0 || unexplained > 0) {
        this.#audit('snapshot_skipped', null, { reason, openFindings: open, ...(unexplained > 0 ? { invalidWithoutFinding: unexplained } : {}) })
        return null
      }
      return this.snapshot(reason)
    })
  }

  /** @returns {{ id: string, created_at: string } | null} the newest valid snapshot whose hash verifies. */
  lastValidSnapshot() {
    for (const s of this.#db.prepare('SELECT id, created_at, data_json, sha256 FROM persona_snapshots WHERE valid = 1 ORDER BY created_at DESC, rowid DESC').all()) {
      if (s.sha256 === sha256(/** @type {string} */ (s.data_json))) return { id: /** @type {string} */ (s.id), created_at: /** @type {string} */ (s.created_at) }
    }
    return null
  }

  /**
   * Run all integrity checks and record new findings (deduplicated against open ones).
   * The checks are one transaction (O-02): a snapshot invalidated here and the finding that records why are committed
   * together or not at all. Inside a caller's open transaction (formation completion, A06) they join it.
   * @returns {{ id: string, category: string, check: string, detail: object }[]} findings recorded by this run
   */
  runChecks() {
    return this.#atomic(() => this.#runChecks())
  }

  /** Run `fn` in its own transaction, or inside the caller's when one is open. @template T @param {() => T} fn @returns {T} */
  #atomic(fn) {
    return this.#db.isTransaction ? fn() : transaction(this.#db, fn)
  }

  /** Snapshots marked invalid with no snapshot_integrity finding recording why (any status). */
  #invalidWithoutFinding() {
    return this.#db.prepare(`SELECT id FROM persona_snapshots s WHERE valid = 0 AND NOT EXISTS (SELECT 1 FROM maintenance_findings f
      WHERE f.check_name = 'snapshot_integrity' AND json_extract(f.detail_json, '$.snapshotId') = s.id)`).all()
  }

  #runChecks() {
    /** @type {{ category: string, check: string, detail: object }[]} */
    const found = []
    // A snapshot left invalid without its finding (an interrupted check before O-02) is recorded now, so manual
    // handling has a finding to act on and no baseline replaces it automatically. Checked before this run invalidates.
    for (const s of this.#invalidWithoutFinding()) {
      found.push({ category: 'system_fault', check: 'snapshot_integrity', detail: { snapshotId: s.id, problem: 'invalidated-without-finding' } })
    }
    const integrity = this.#db.prepare('PRAGMA integrity_check').all().map(r => Object.values(r)[0])
    if (!(integrity.length === 1 && integrity[0] === 'ok')) {
      found.push({ category: 'system_fault', check: 'sqlite_integrity', detail: { messages: integrity.slice(0, 10) } })
    }
    const rows = this.#db.prepare('SELECT layer, field, value_json, status FROM persona_fields').all()
    const present = new Set(rows.map(r => `${r.layer}/${r.field}`))
    for (const [layer, fields] of Object.entries(FIELD_CATALOG)) {
      for (const field of fields) {
        if (!present.has(`${layer}/${field}`)) found.push({ category: 'system_fault', check: 'persona_catalog_complete', detail: { layer, field } })
      }
    }
    for (const r of rows) {
      const key = { layer: r.layer, field: r.field }
      if (r.status === 'formed' && r.value_json === null) found.push({ category: 'system_fault', check: 'persona_row_invariants', detail: { ...key, problem: 'formed-without-value' } })
      if (r.status === 'unknown' && r.value_json !== null) found.push({ category: 'system_fault', check: 'persona_row_invariants', detail: { ...key, problem: 'unknown-with-value' } })
      if (r.value_json !== null) {
        let parsed
        try { parsed = JSON.parse(/** @type {string} */ (r.value_json)) } catch { found.push({ category: 'system_fault', check: 'persona_row_invariants', detail: { ...key, problem: 'unparseable-value' } }) }
        if (parsed !== undefined && stripPlaceholders(parsed).removed > 0) {
          found.push({ category: 'system_fault', check: 'persona_placeholder_value', detail: { ...key, placeholders: stripPlaceholders(parsed).removed } })
        }
      }
      const last = this.#db.prepare('SELECT after_json FROM persona_changes WHERE layer = ? AND field = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(r.layer, r.field)
      if (last === undefined && r.status === 'formed') {
        found.push({ category: 'malicious_tampering', check: 'persona_change_consistency', detail: { ...key, problem: 'formed-without-change-record' } })
      } else if (last !== undefined && last.after_json !== r.value_json) {
        found.push({ category: 'malicious_tampering', check: 'persona_change_consistency', detail: { ...key, problem: 'value-differs-from-change-log' } })
      }
    }
    for (const c of this.#db.prepare("SELECT layer, field, id FROM persona_changes WHERE kind = 'evolution'").all()) {
      if (CORE_LAYERS.has(/** @type {string} */ (c.layer))) {
        found.push({ category: 'malicious_tampering', check: 'core_written_by_evolution', detail: { layer: c.layer, field: c.field, changeId: c.id } })
      }
    }
    for (const s of this.#db.prepare('SELECT id, data_json, sha256 FROM persona_snapshots WHERE valid = 1').all()) {
      if (s.sha256 !== sha256(/** @type {string} */ (s.data_json))) {
        this.#db.prepare('UPDATE persona_snapshots SET valid = 0 WHERE id = ?').run(s.id)
        found.push({ category: 'system_fault', check: 'snapshot_integrity', detail: { snapshotId: s.id } })
      }
    }
    const recorded = []
    for (const f of found) {
      const detailJson = JSON.stringify(f.detail)
      const dup = this.#db.prepare("SELECT id FROM maintenance_findings WHERE status = 'open' AND check_name = ? AND detail_json = ?").get(f.check, detailJson)
      if (dup !== undefined) continue
      const id = this.#newId()
      this.#db.prepare("INSERT INTO maintenance_findings (id, created_at, category, check_name, detail_json, status) VALUES (?, ?, ?, ?, ?, 'open')")
        .run(id, this.#now(), f.category, f.check, detailJson)
      recorded.push({ id, ...f })
    }
    if (recorded.length > 0) this.#audit('checks', null, { recorded: recorded.length })
    return recorded
  }

  /**
   * Record a change whose cause cannot be established; it is flagged, never rolled back (EVO-015).
   * @param {object} detail
   * @returns {string} finding id
   */
  flagUnexplained(detail) {
    const id = this.#newId()
    const now = this.#now()
    this.#db.prepare("INSERT INTO maintenance_findings (id, created_at, category, check_name, detail_json, status, resolved_at, resolution) VALUES (?, ?, 'unexplained_change', 'manual_flag', ?, 'flagged', ?, 'flagged without rollback (EVO-015)')")
      .run(id, now, JSON.stringify(detail ?? {}), now)
    this.#audit('flag_unexplained', 'unexplained_change', { findingId: id })
    return id
  }

  /**
   * Restore personality data to a snapshot, justified by one open finding (EVO-010) of a restorable category that
   * records persona damage; a snapshot_integrity finding does not (R2-03).
   * @param {string} snapshotId
   * @param {{ findingId: string, detail?: string }} justification
   * @returns {number} fields changed
   */
  restore(snapshotId, justification) {
    const finding = typeof justification?.findingId === 'string'
      ? this.#db.prepare('SELECT * FROM maintenance_findings WHERE id = ?').get(justification.findingId)
      : undefined
    if (finding === undefined) throw new MaintenanceError('no-finding', 'a restore requires a recorded finding; there is no cause-less restore')
    if (!RESTORABLE_CATEGORIES.has(/** @type {string} */ (finding.category))) {
      throw new MaintenanceError('cause-not-restorable', `findings of category ${finding.category} are flagged, not rolled back (EVO-015)`)
    }
    // R2-03: a snapshot_integrity finding (a snapshot failing its hash, or one left invalidated with
    // no finding recording why) is evidence about snapshot metadata, not that persona fields were damaged (D-27,
    // EVO-010); it never authorizes a restore. It stays open and blocks automatic baselines; dismissing it belongs to
    // the maintenance phase.
    if (finding.check_name === 'snapshot_integrity') {
      throw new MaintenanceError('cause-not-restorable', 'snapshot_integrity findings record snapshot metadata, not persona damage; they do not authorize a restore (D-27)')
    }
    if (finding.status !== 'open') throw new MaintenanceError('finding-closed', `finding ${finding.id} is ${finding.status}`)
    const snap = this.#db.prepare('SELECT * FROM persona_snapshots WHERE id = ?').get(snapshotId)
    if (snap === undefined || snap.valid !== 1 || snap.sha256 !== sha256(/** @type {string} */ (snap.data_json))) {
      throw new MaintenanceError('snapshot-invalid', `snapshot ${snapshotId} is missing, invalid or fails its hash`)
    }
    if (/** @type {string} */ (snap.created_at) > /** @type {string} */ (finding.created_at)) {
      throw new MaintenanceError('snapshot-after-finding', 'restore targets must predate the finding')
    }
    /** @type {{ layer: string, field: string, value_json: string | null, status: string, formed_at: string | null }[]} */
    const target = JSON.parse(/** @type {string} */ (snap.data_json))
    return transaction(this.#db, () => {
      const now = this.#now()
      const reason = `maintenance restore: ${finding.category} (${finding.id})`
      const source = `maintenance:${snapshotId}`
      let changed = 0
      const targetKeys = new Set(target.map(r => `${r.layer}\u0000${r.field}`))
      for (const row of target) {
        const current = this.#db.prepare('SELECT value_json, status FROM persona_fields WHERE layer = ? AND field = ?').get(row.layer, row.field)
        if (current !== undefined && current.value_json === row.value_json && current.status === row.status) continue
        this.#db.prepare(
          `INSERT INTO persona_fields (layer, field, value_json, status, formed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (layer, field) DO UPDATE SET value_json = excluded.value_json, status = excluded.status,
             formed_at = excluded.formed_at, updated_at = excluded.updated_at`,
        ).run(row.layer, row.field, row.value_json, row.status, row.formed_at, now)
        recordPersonaChange(this.#db, { id: this.#newId(), kind: 'maintenance_restore', layer: row.layer, field: row.field,
          beforeJson: /** @type {string | null} */ (current?.value_json ?? null), afterJson: row.value_json, reason, source,
          relatedExperience: justification.detail ?? null, createdAt: now })
        changed++
      }
      for (const row of this.#db.prepare('SELECT layer, field, value_json FROM persona_fields').all()) {
        if (targetKeys.has(`${row.layer}\u0000${row.field}`)) continue
        this.#db.prepare('DELETE FROM persona_fields WHERE layer = ? AND field = ?').run(row.layer, row.field)
        recordPersonaChange(this.#db, { id: this.#newId(), kind: 'maintenance_restore', layer: /** @type {string} */ (row.layer),
          field: /** @type {string} */ (row.field), beforeJson: /** @type {string | null} */ (row.value_json), afterJson: null,
          reason, source, relatedExperience: justification.detail ?? null, createdAt: now })
        changed++
      }
      this.#db.prepare("UPDATE maintenance_findings SET status = 'restored', resolved_at = ?, resolution = ? WHERE id = ?")
        .run(now, `restored to snapshot ${snapshotId}`, finding.id)
      this.#audit('persona_restore', /** @type {string} */ (finding.category), { snapshotId, findingId: finding.id, changed })
      return changed
    })
  }

  /**
   * Repair a placeholder defect (system fault, EVO-014): remove only the placeholder
   * items named by an open `persona_placeholder_value` finding. Nothing is added or
   * reworded; if nothing real remains the field returns to `unknown`. Recorded as a
   * `maintenance_restore` change plus an audit record.
   * @param {{ findingId: string }} justification
   * @returns {{ removed: number, status: 'formed' | 'unknown' }}
   */
  repairPlaceholders(justification) {
    const finding = typeof justification?.findingId === 'string'
      ? this.#db.prepare('SELECT * FROM maintenance_findings WHERE id = ?').get(justification.findingId) : undefined
    if (finding === undefined) throw new MaintenanceError('no-finding', 'a repair requires a recorded finding')
    if (finding.check_name !== 'persona_placeholder_value') throw new MaintenanceError('wrong-finding', 'only placeholder findings can be repaired this way')
    if (finding.status !== 'open') throw new MaintenanceError('finding-closed', `finding ${finding.id} is ${finding.status}`)
    const { layer, field } = JSON.parse(/** @type {string} */ (finding.detail_json))
    return transaction(this.#db, () => {
      const row = this.#db.prepare('SELECT value_json, status FROM persona_fields WHERE layer = ? AND field = ?').get(layer, field)
      if (row === undefined || row.value_json === null) throw new MaintenanceError('nothing-to-repair', `${layer}.${field} has no value`)
      const { value, removed } = stripPlaceholders(JSON.parse(/** @type {string} */ (row.value_json)))
      if (removed === 0) throw new MaintenanceError('nothing-to-repair', `${layer}.${field} holds no placeholder`)
      const now = this.#now()
      const afterJson = value === undefined ? null : JSON.stringify(value)
      const status = value === undefined ? 'unknown' : 'formed'
      this.#db.prepare('UPDATE persona_fields SET value_json = ?, status = ?, updated_at = ? WHERE layer = ? AND field = ?').run(afterJson, status, now, layer, field)
      recordPersonaChange(this.#db, { id: this.#newId(), kind: 'maintenance_restore', layer, field, beforeJson: /** @type {string} */ (row.value_json), afterJson,
        reason: `maintenance repair: ${removed} placeholder item(s) removed (system_fault ${finding.id})`, source: `maintenance:placeholder:${finding.id}`, createdAt: now })
      this.#db.prepare("UPDATE maintenance_findings SET status = 'restored', resolved_at = ?, resolution = ? WHERE id = ?")
        .run(now, `removed ${removed} placeholder item(s); no content added`, finding.id)
      this.#audit('placeholder_repair', 'system_fault', { findingId: finding.id, layer, field, removed })
      return { removed, status }
    })
  }

  /**
   * Read-only audit trail for the management entry (EVO-016, SEC-008).
   * @returns {{ records: object[], findings: object[] }}
   */
  audit() {
    return {
      records: this.#db.prepare('SELECT * FROM maintenance_records ORDER BY created_at, rowid').all(),
      findings: this.#db.prepare('SELECT * FROM maintenance_findings ORDER BY created_at, rowid').all(),
    }
  }

  /** @param {string} action @param {string | null} cause @param {object} detail */
  #audit(action, cause, detail) {
    this.#db.prepare('INSERT INTO maintenance_records (id, created_at, action, cause, detail_json) VALUES (?, ?, ?, ?, ?)')
      .run(this.#newId(), this.#now(), action, cause, JSON.stringify(detail))
  }
}
