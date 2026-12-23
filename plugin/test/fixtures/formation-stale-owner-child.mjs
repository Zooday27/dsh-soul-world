// A21-a2 child: claims a formation run and forms round 1, then blocks in the round-2
// model call until a release file appears (standing in for a process suspended past its
// lease). The reply it then receives must not be written once the run has been taken
// over. Prints `waiting` when blocked and `done <status>` (or `error <message>`) at the end.
import { existsSync } from 'node:fs'
import { openDatabase } from '../../src/storage/database.js'
import { PersonaStore } from '../../src/persona/store.js'
import { MaintenanceModule } from '../../src/maintenance/maintenance.js'
import { OutputIdentityGuard } from '../../src/identity/output-guard.js'
import { ModelGateway } from '../../src/model/gateway.js'
import { FormationFlow } from '../../src/formation/flow.js'

const [dbPath, releaseFile] = process.argv.slice(2)
const db = openDatabase(dbPath)
const persona = new PersonaStore(db)
persona.initialize()
const note = obj => `想了想。\n\`\`\`json\n${JSON.stringify(obj)}\n\`\`\``
const ROUND1 = { 名字: '先前名', 年龄: null, 性别: null, 出身与现在的日子: null, 记得的经历: null }
const ROUND2 = { 性情: '迟到的性情', 最看重的东西: ['迟到的看重'], 做人的原则: ['迟到的原则'], 我眼中的世界: '迟到的世界' }
let calls = 0
const llm = {
  listProviders: () => [{ id: 'deepseek-official' }],
  stream() {
    calls++
    const n = calls
    return (async function* () {
      if (n === 2) {
        process.stdout.write('waiting\n')
        while (!existsSync(releaseFile)) await new Promise(resolve => setTimeout(resolve, 20))
      }
      yield { type: 'text-delta', text: note(n === 1 ? ROUND1 : ROUND2) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  },
}
// heartbeatMs is long: after the claim this process sends no heartbeat, as if suspended.
const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db, attemptTimeoutMs: 600_000 }), guard: new OutputIdentityGuard(db),
  maintenance: new MaintenanceModule(db), heartbeatMs: 600_000 })
flow.run()
  .then(r => process.stdout.write(`done ${r.status}\n`), e => process.stdout.write(`error ${e?.message ?? e}\n`))
  .finally(() => db.close())
