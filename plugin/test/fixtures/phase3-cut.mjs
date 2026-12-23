// Shut down this test process immediately after the selected SQLite commit.
// The test parent owns the temporary store. No fault branch in application code.
import { DatabaseSync } from 'node:sqlite'
import { basename } from 'node:path'
import { openPhase3 } from '../../src/index.js'
import { peer, t0 } from './phase3-lab.mjs'

const [directory, site, command] = process.argv.slice(2)
const world = openPhase3({ directory, peerId: peer, synthetic: true, clock: () => t0 })
const exec = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) {
  const result = exec.call(this, sql)
  if (sql === 'COMMIT' && basename(this.prepare('PRAGMA database_list').get().file) === site + '.sqlite')
    process.exit(73)
  return result
}
if (command === 'DELETE') world.forget(2)
if (command === 'NO_CLOUD') world.forbidCloud(2)
if (command === 'VENDOR') world.revokeVendor()
if (command === 'EVENT') world.say('我们一起完成了山间画卷')
throw new Error('unreached commit')
