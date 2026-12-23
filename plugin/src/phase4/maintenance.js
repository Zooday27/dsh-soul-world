// M stores only rebuildable ID pointers in this auxiliary index. The
// authoritative snapshots and service receipts are append-only journal
// records under F/M/W/S. Neither chat nor a maintenance caller chooses
// a target, replacement value or restore point.
import { facets } from './evolution.js'

export function createIndex(db) {
  db.exec('CREATE TABLE p4_index(facet TEXT PRIMARY KEY, item INTEGER NOT NULL) STRICT')
  const set = db.prepare('INSERT INTO p4_index VALUES(?,0)')
  for (const facet of facets) set.run(facet)
}

export function updateIndex(db, changes) {
  if (!changes.size) return
  const set = db.prepare('INSERT INTO p4_index VALUES(?,?) ON CONFLICT(facet) DO UPDATE SET item=excluded.item')
  for (const [facet, id] of changes) set.run(facet, id)
}

export function diagnose(db, records, view) {
  const index = new Map(db.prepare('SELECT facet,item FROM p4_index').all().map(r => [r.facet,r.item]))
  const reports = []
  for (const facet of facets) {
    const current = records.findLast(r => r.type === 'p4-snapshot' && r.facet === facet)?.id ?? 0
    const actual = index.get(facet)
    if (current === actual) continue
    // An older real pointer is ambiguous. Flag only; never silently roll
    // forward/back or allow the suspect value into cognition.
    const known = actual === 0 || records.some(r => r.type === 'p4-snapshot' &&
      r.facet === facet && r.id === actual)
    const old = view.rows.get(actual)
    if (old?.origin?.startsWith('p3:p4-snapshot:')) {
      if (old.flags.faded) continue
      if (old.flags.lost) {
        reports.push({ facet, current, reason: 'INVALID_SOURCE', action: 'RETIRE' })
        continue
      }
    }
    const reason = actual === undefined ? 'INDEX_LOSS' : known ? 'UNKNOWN' : 'FOREIGN_POINTER'
    reports.push({ facet, current, reason, action: known ? 'FLAG' : 'REBUILD' })
  }
  return reports
}
