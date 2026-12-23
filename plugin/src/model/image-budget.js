import { DatabaseSync } from 'node:sqlite'
import { existsSync,lstatSync,mkdirSync,realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join,resolve } from 'node:path'

const installation = fileURLToPath(new URL('../../data',import.meta.url))
const day = now => new Date(now + 8*3600000).toISOString().slice(0,10)
// Tries that came to nothing have a limit of their own. The service may have
// charged for one that never arrived here, so it cannot go on all day.
export const mostFailed = 6
const kept = 60
const details = ['stage','status','code','waited','reading','bytes']

// One shared high-water day for all roles, hosts, endpoints and destinations
// in the installation. No keys, prompts, images, URLs or user IDs in SQLite.
// Row 1 counts pictures, with the one that is just being drawn. Older versions
// know only this row. Row 2 counts the failed tries. attempt says how the last
// tries went: when, how far each one came and how long that took.
export function imageBudget(cap, directory=installation, clock=Date.now) {
  const root = resolve(directory)
  function open(job) {
    const today = day(clock())
    let db
    try {
      if (!existsSync(root)) mkdirSync(root,{mode:0o700})
      if (!lstatSync(root).isDirectory() || realpathSync.native(root)!==root) throw Error()
      const path = join(root,'seedream-budget.sqlite')
      for (const suffix of ['','-journal','-wal','-shm']) {
        if (!existsSync(path+suffix)) continue
        const file = lstatSync(path+suffix)
        if (!file.isFile() || file.nlink!==1) throw Error()
      }
      db = new DatabaseSync(path,{timeout:3000})
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL')
      db.exec('CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, day TEXT NOT NULL, used INTEGER NOT NULL) STRICT')
      db.exec("CREATE TABLE IF NOT EXISTS attempt (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, result TEXT NOT NULL DEFAULT 'OPEN', "+
        'stage TEXT, status INTEGER, code TEXT, waited INTEGER, reading INTEGER, bytes INTEGER) STRICT')
      return job(db,today)
    } catch { throw Error('IMAGE_BUDGET_UNAVAILABLE') }
    finally { db?.close() }
  }
  function look(db,today) {
    const [done,failed] = [1,2].map(id=>db.prepare('SELECT day,used FROM budget WHERE id=?').get(id))
      .map(row=>row && row.day>=today ? row : {used:0})
    // A clock that was set back earns nothing.
    const early = [done,failed].some(row=>row.day>today)
    return {day:today,cap,used:done.used,failed:failed.used,
      remaining:early || failed.used>=mostFailed ? 0 : Math.max(0,cap-done.used)}
  }
  const add = (db,id,date)=>db.prepare('INSERT INTO budget VALUES (?,?,1) ON CONFLICT(id) DO UPDATE SET '+
    'used=CASE WHEN day=excluded.day THEN used+1 ELSE 1 END, day=excluded.day WHERE day<=excluded.day').run(id,date)

  // Taken before any network I/O, in one transaction. If this process ends
  // before settle, the picture stays counted and its attempt stays OPEN.
  function reserve() {
    const ticket = cap ? open((db,today)=>{
      db.exec('BEGIN IMMEDIATE')
      const {remaining,failed} = look(db,today)
      if (!remaining) return failed>=mostFailed ? 'IMAGE_DAILY_TRIES' : 'IMAGE_DAILY_CAP'
      add(db,1,today)
      const {lastInsertRowid:id} = db.prepare('INSERT INTO attempt (at) VALUES (?)').run(clock())
      db.prepare('DELETE FROM attempt WHERE id<=?').run(Number(id)-kept)
      db.exec('COMMIT')
      return {id,day:today}
    }) : 'IMAGE_DAILY_CAP'
    if (typeof ticket==='string') throw Error(ticket)
    return ticket
  }
  // Only a picture that arrived costs one of the day. A request that never left
  // this machine costs nothing at all.
  function settle(ticket,record) {
    open(db=>{
      db.exec('BEGIN IMMEDIATE')
      if (record.result!=='OK') {
        db.prepare('UPDATE budget SET used=used-1 WHERE id=1 AND day=? AND used>0').run(ticket.day)
        if (record.result!=='IMAGE_TRANSPORT') add(db,2,ticket.day)
      }
      db.prepare('UPDATE attempt SET result=?,'+details.map(k=>k+'=?').join()+' WHERE id=?')
        .run(record.result,...details.map(k=>record[k] ?? null),ticket.id)
      db.exec('COMMIT')
    })
  }
  // The last ones first.
  const recent = ()=>open(db=>db.prepare('SELECT * FROM attempt ORDER BY id DESC LIMIT 12').all().map(row=>({...row})))
  return {status:()=>open(look),reserve,settle,recent}
}
