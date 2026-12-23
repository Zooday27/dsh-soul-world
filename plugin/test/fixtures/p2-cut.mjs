// Synthetic process-crash fixture. Exit immediately after a specific physical
// SQLite commit. No injection hooks in the application.
import { DatabaseSync } from 'node:sqlite'
import { basename } from 'node:path'
import { openPhase2 } from '../../src/phase2/runtime.js'

const [directory, phase, command] = process.argv.slice(2)
const world = openPhase2({ directory, synthetic: true })
const exec = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) {
  const result = exec.call(this, sql)
  if (sql === 'COMMIT' && basename(this.prepare('PRAGMA database_list').get().file) === phase + '.sqlite') {
    process.exit(73)
  }
  return result
}
if (command === 'DELETE') world.forget(2)
else if (command === 'VENDOR') world.revokeVendor()
else if (command === 'NO_CLOUD') world.forbidCloud(2)
else if (command === 'TURN') world.say('事务中断')
else throw new Error('unknown fixture')
throw new Error('missed cut')
