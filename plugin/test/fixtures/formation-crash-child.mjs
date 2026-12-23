// Child for the F-2 test: round 1 completes, round 2 hangs in the model call,
// then the parent kills this process, leaving the run `running`.
import { openDatabase } from '../../src/storage/database.js'
import { PersonaStore } from '../../src/persona/store.js'
import { OutputIdentityGuard } from '../../src/identity/output-guard.js'
import { ModelGateway } from '../../src/model/gateway.js'
import { FormationFlow } from '../../src/formation/flow.js'

const db = openDatabase(process.argv[2])
const persona = new PersonaStore(db)
persona.initialize()
let calls = 0
const llm = {
  listProviders: () => [{ id: 'deepseek-official' }],
  stream() {
    calls++
    return (async function* () {
      if (calls === 1) {
        yield { type: 'text-delta', text: '想了想。\n```json\n{"名字": "测试名", "年龄": null, "性别": null, "出身与现在的日子": null, "记得的经历": null}\n```' }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      process.stdout.write('hanging\n')
      await new Promise(() => {})
    })()
  },
}
const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db, attemptTimeoutMs: 600_000 }), guard: new OutputIdentityGuard(db) })
flow.run()
