// Read-only summary of a Soul World database (counts only, no contents).
// Usage: node inspect-db.mjs <path-to-soulworld.db>
import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync(process.argv[2], { readOnly: true })
const count = sql => db.prepare(sql).get().n
console.log(JSON.stringify({
  schemaVersion: db.prepare('PRAGMA user_version').get().user_version,
  personaFields: count('SELECT count(*) AS n FROM persona_fields'),
  unknownFields: count("SELECT count(*) AS n FROM persona_fields WHERE status = 'unknown'"),
  personaChanges: count('SELECT count(*) AS n FROM persona_changes'),
  snapshots: count('SELECT count(*) AS n FROM persona_snapshots'),
  modelCalls: count('SELECT count(*) AS n FROM model_calls'),
  ...(db.prepare('PRAGMA user_version').get().user_version >= 2 ? {
    maintenanceFindings: count('SELECT count(*) AS n FROM maintenance_findings'),
    maintenanceRecords: count('SELECT count(*) AS n FROM maintenance_records'),
    chatMessages: count('SELECT count(*) AS n FROM chat_messages'),
    backups: count('SELECT count(*) AS n FROM backups'),
  } : {}),
}, null, 2))
db.close()
