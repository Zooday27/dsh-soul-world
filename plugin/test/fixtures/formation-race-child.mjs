// F-2 multi-process child: waits for a start signal (a file), then tries to claim a
// formation run on the shared database. Prints `claimed` (and hangs in the model
// call, heartbeating) or `refused`.
import { existsSync } from 'node:fs'
import { openDatabase } from '../../src/storage/database.js'
import { PersonaStore } from '../../src/persona/store.js'
import { OutputIdentityGuard } from '../../src/identity/output-guard.js'
import { ModelGateway } from '../../src/model/gateway.js'
import { FormationFlow } from '../../src/formation/flow.js'

const [dbPath, goFile, heartbeatMs] = process.argv.slice(2)
const db = openDatabase(dbPath)
const persona = new PersonaStore(db)
persona.initialize()
const llm = {
  listProviders: () => [{ id: 'deepseek-official' }],
  stream() { process.stdout.write('claimed\n'); return (async function* () { await new Promise(() => {}) })() },
}
const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db, attemptTimeoutMs: 600_000 }), guard: new OutputIdentityGuard(db), heartbeatMs: Number(heartbeatMs ?? 200) })
process.stdout.write('ready\n')
const wait = setInterval(() => {
  if (!existsSync(goFile)) return
  clearInterval(wait)
  flow.run().catch(e => { process.stdout.write(/already in progress/.test(e.message) ? 'refused\n' : `error ${e.message}\n`) })
}, 5)
