// Run only against a new test-owned installation. Stop after the actual
// SQLite commit or exactly as the adapter accepts responsibility.
import { DatabaseSync } from 'node:sqlite'
import { basename } from 'node:path'
import { openPhase5 } from '../../src/index.js'
const [directory, site, instant] = process.argv.slice(2)
const api = openPhase5({ directory, peerId:'demo', synthetic:true, clock:() => Number(instant),
  scheduler:false,send:() => process.exit(74) })
const exec = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) {
  const result = exec.call(this, sql)
  if (sql === 'COMMIT' && site === basename(this.prepare('PRAGMA database_list').get().file,'.sqlite')) {
    if (site !== 's' || this.prepare('SELECT seq FROM p2_head').get().seq === 5) process.exit(73)
  }
  return result
}
await api.interaction.poll()
throw Error('missing handoff')
