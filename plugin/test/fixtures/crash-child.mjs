// Child process for the abnormal-exit test: commits one personality write,
// then leaves a second transaction open and waits to be killed.
import { openDatabase } from '../../src/storage/database.js'
import { PersonaStore } from '../../src/persona/store.js'

const [dbPath] = process.argv.slice(2)
const db = openDatabase(dbPath)
const store = new PersonaStore(db)
store.initialize()
store.formationWriter().fillUnknown('core_identity', 'name', 'Committed Name', { reason: 'crash test', source: 'test:crash' })
db.exec('BEGIN IMMEDIATE')
db.prepare("UPDATE persona_fields SET value_json = '\"UNCOMMITTED\"' WHERE layer = 'core_identity' AND field = 'name'").run()
db.prepare("INSERT INTO maintenance_records (id, created_at, action, cause, detail_json) VALUES ('uncommitted', 'now', 'x', NULL, NULL)").run()
process.stdout.write('in-transaction\n')
setInterval(() => {}, 1000)
