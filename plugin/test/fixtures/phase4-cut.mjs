// Abrupt exit in a disposable test installation, after a real SQLite
// COMMIT. No production kill switches.
import { DatabaseSync } from 'node:sqlite'
import { basename } from 'node:path'
import { openPhase4 } from '../../src/index.js'
import { peer } from './phase3-lab.mjs'
import { epoch, day } from './phase4-lab.mjs'

const [directory, site, operation, id] = process.argv.slice(2)
let now = operation === 'tick' ? epoch : epoch + day
const api = openPhase4({ directory, peerId: peer, synthetic: true, clock: () => now, scheduler: false })
const exec = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) {
  const result = exec.call(this, sql)
  if (sql === 'COMMIT' && basename(this.prepare('PRAGMA database_list').get().file) === site + '.sqlite')
    process.exit(73)
  return result
}
if (operation === 'tick') { now += day; api.life.tick() }
else api[operation](Number(id))
throw new Error('missed cut')
