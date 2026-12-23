import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { existsSync,lstatSync,realpathSync,mkdirSync } from 'node:fs'
import { join,isAbsolute,resolve } from 'node:path'
import { requireWorld } from '../phase2/ledger.js'
import { allowed,snowflake } from './config.js'

export const digest = (...args) => createHash('sha256').update(JSON.stringify(args)).digest('hex')

// Routing only. No conversational data, tokens or authority to change
// configuration. Each conversation lives under its own complete F/M/W/S.
export function addressBook(directory,cfg,bot,live) {
  requireWorld(typeof directory==='string' && isAbsolute(directory),'DISCORD_DIRECTORY')
  const home = resolve(directory)
  requireWorld(!home.startsWith('\\\\') && realpathSync.native(resolve(home,'..'))===resolve(home,'..'),'DISCORD_DIRECTORY')
  if (!existsSync(home)) mkdirSync(home,{mode:0o700})
  requireWorld(realpathSync.native(home)===home && lstatSync(home).isDirectory(),'DISCORD_DIRECTORY')
  const domain = digest(live?'discord':'demo',bot,cfg.owner)
  const path = join(home,domain+'.sqlite')
  for (const suffix of ['','-journal','-wal','-shm']) {
    if (existsSync(path+suffix)) {
      const info = lstatSync(path+suffix)
      requireWorld(info.isFile() && info.nlink===1,'DISCORD_DIRECTORY')
    }
  }
  const db = new DatabaseSync(path,{timeout:4000})
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON')
  db.exec('CREATE TABLE IF NOT EXISTS routes (id TEXT PRIMARY KEY,peer TEXT,channel TEXT,guild TEXT,pending INTEGER) STRICT')
  db.exec('CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT')
  db.exec('CREATE TABLE IF NOT EXISTS arrivals (id TEXT PRIMARY KEY, peer TEXT NOT NULL, at INTEGER NOT NULL) STRICT')
  const key = r => digest(domain,r.peer,r.channel,r.guild)
  function rate(event,now) {
    if (event.peer===cfg.owner) return true
    db.prepare('DELETE FROM arrivals WHERE at<=?').run(now-60000)
    const peer = digest(event.peer)
    const id = digest(event.id,event.channel)
    const rows = db.prepare('SELECT id, peer FROM arrivals').all()
    if (rows.some(row=>row.id===id)) return true
    if (rows.length>=30 || rows.filter(row=>row.peer===peer).length>=5) return false
    db.prepare('INSERT INTO arrivals VALUES (?,?,?)').run(id,peer,now)
    return true
  }
  function save(route,pending) {
    db.prepare('INSERT INTO routes VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pending=excluded.pending')
      .run(key(route),route.peer,route.channel,route.guild,Number(pending))
  }
  function resume() {
    return db.prepare('SELECT * FROM routes WHERE pending=1 OR (guild IS NULL AND peer=?)').all(cfg.owner)
      .filter(r=>allowed(cfg,r.peer) && snowflake(r.channel) && key(r)===r.id &&
        (r.guild===null || snowflake(r.guild) && r.channel===cfg.chat))
  }
  function claim(id,at) {
    return db.prepare('INSERT OR IGNORE INTO claims VALUES(?,?)').run(digest(id),at).changes===1
  }
  const claimed = id => !!db.prepare('SELECT 1 FROM claims WHERE id=?').get(digest(id))
  return {key,save,resume,claim,claimed,rate,close:()=>db.close(),
    directory:r=>join(home,key(r)), publicPath:join(home,digest(domain,'life'))}
}
