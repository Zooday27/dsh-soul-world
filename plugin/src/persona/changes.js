/**
 * Append one personality change record (EVO-007 fields). Shared by the
 * personality store (first fill, evolution) and the maintenance module (restore).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ id: string, kind: 'first_fill' | 'evolution' | 'maintenance_restore', layer: string, field: string,
 *   beforeJson: string | null, afterJson: string | null, reason: string, source: string,
 *   relatedExperience?: string | null, confidence?: number | null, createdAt: string }} change
 */
export function recordPersonaChange(db, change) {
  db.prepare(
    `INSERT INTO persona_changes
       (id, layer, field, kind, before_json, after_json, reason, related_experience, source, confidence, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(change.id, change.layer, change.field, change.kind, change.beforeJson, change.afterJson, change.reason,
    change.relatedExperience ?? null, change.source, change.confidence ?? null, change.createdAt)
}
