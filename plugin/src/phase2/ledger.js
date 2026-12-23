// One installation, one synthetic principal. Lock S before observing F/M/W.
// F receipts contain no bodies. An interrupted restriction is replayable from
// F alone. An interrupted positive write without its M commit has no payload
// to publish and is resolved as abandoned, never regenerated.
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, join, resolve } from 'node:path'
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { openDatabase, transaction } from '../storage/database.js'
import { installWriter } from './writer.js'

const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const files = ['f.sqlite', 'main.sqlite', 'w.sqlite', 's.sqlite']
const restrictions = new Set(['DELETE', 'ERASE', 'NO_CLOUD', 'VENDOR', 'FADE', 'ACCESS', 'LIFT'])
const positive = new Set(['PERSONA', 'NOTE', 'TURN', 'REPLY', 'IMPORT', 'REVISE'])
// Never guess provenance or silently retrofit writer authority on a v1
// installation. Synthetic only. Existing v1 directories remain untouched.
const format = 2

// For an installation with one owner that several windows open. Its own first
// binding is taken as it stands, and all four files still have to agree on it.
export const adopted = Symbol('adopted')

export class WorldError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}
export function requireWorld(ok, code = 'ISOLATE') {
  if (!ok) throw new WorldError(code)
}

const head = db => db.prepare('SELECT * FROM p2_head WHERE singleton=1').get()
function setHead(db, seq, link, digest) {
  db.prepare('UPDATE p2_head SET seq=?,link=?,digest=? WHERE singleton=1').run(seq, link, digest)
}

// Hash the actual projection, including the stable allocation and origin
// tombstones. W1 metadata (model accounting and incident codes) is not content.
function stateDigest(db) {
  const h = createHash('sha256')
  for (const table of ['p2_items', 'p2_marks', 'p2_publications', 'p2_origins', 'p2_writes']) {
    h.update(table)
    for (const row of db.prepare('SELECT * FROM ' + table + ' ORDER BY 1').iterate())
      h.update(JSON.stringify(row) + '\n')
  }
  return h.digest('hex')
}

function initialize(dbs, peer) {
  const store = randomUUID()
  const genesis = hash([format, store, peer])
  const [f, m, w, s] = dbs
  m.exec(`
    CREATE TABLE p2_items (
      id INTEGER PRIMARY KEY CHECK (id BETWEEN 1 AND 99999999),
      kind TEXT NOT NULL CHECK(kind IN ('persona','user','reply','memory','view','summary')),
      body TEXT, parents TEXT NOT NULL CHECK(json_valid(parents)),
      controls TEXT NOT NULL CHECK(json_valid(controls)),
      no_cloud INTEGER NOT NULL CHECK(no_cloud IN (0,1)),
      thread INTEGER NOT NULL, prior INTEGER REFERENCES p2_items(id),
      origin TEXT UNIQUE, created INTEGER NOT NULL, born INTEGER NOT NULL,
      material INTEGER NOT NULL DEFAULT 0, occurred INTEGER
    ) STRICT;
    CREATE INDEX p2_thread ON p2_items(thread,id);
    CREATE TABLE p2_origins (
      source INTEGER PRIMARY KEY, turn INTEGER NOT NULL, imported INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE p2_marks (
      seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, target INTEGER NOT NULL, ref INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE p2_publications (
      seq INTEGER PRIMARY KEY, operation TEXT NOT NULL UNIQUE, status TEXT NOT NULL
    ) STRICT;
  `)
  installWriter(m)
  f.exec(`CREATE TABLE receipts (
    seq INTEGER PRIMARY KEY, operation TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
    target INTEGER NOT NULL, ref INTEGER NOT NULL, link TEXT NOT NULL
  ) STRICT`)
  // Never infer "not sent" from a restored status DB. A content-free claim
  // survives independently of S, even if the process dies before handoff.
  f.exec(`CREATE TABLE spent (
    input TEXT NOT NULL, attempt INTEGER NOT NULL, epoch INTEGER NOT NULL,
    PRIMARY KEY(input,attempt)
  ) STRICT`)
  w.exec(`CREATE TABLE witnessed (
    seq INTEGER PRIMARY KEY, link TEXT NOT NULL, digest TEXT NOT NULL
  ) STRICT`)
  s.exec(`CREATE TABLE dispatches (
    id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, attempts INTEGER NOT NULL, status TEXT NOT NULL
      CHECK(status IN ('PENDING','COMPLETED','REJECTED','UNKNOWN'))
  ) STRICT`)
  const first = stateDigest(m)
  for (const [i, db] of dbs.entries()) {
    db.exec(`CREATE TABLE p2_head (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), format INTEGER, world TEXT,
      site INTEGER, seq INTEGER, link TEXT, digest TEXT, peer TEXT
    ) STRICT`)
    db.prepare('INSERT INTO p2_head VALUES(1,?,?,?,?,?,?,?)').run(format, store, i, 0, genesis, first, peer)
  }
  return store
}

function identity(path) {
  const info = lstatSync(path, { bigint: true })
  requireWorld(info.isFile() && info.nlink === 1n)
  return info.dev + '/' + info.ino
}

function projectRestriction(m, event) {
  const { seq, kind, target, ref } = event
  if (kind === 'ERASE') {
    // Synthetic logical erasure only. Never traverse directories or backups.
    m.prepare("INSERT INTO p2_marks VALUES(?,'DELETE',1,0)").run(seq)
    m.exec('UPDATE p2_items SET body=NULL WHERE body IS NOT NULL')
    if (m.prepare("SELECT 1 FROM sqlite_schema WHERE name='p4_ops'").get()) m.exec('DELETE FROM p4_ops')
    return
  }
  m.prepare('INSERT INTO p2_marks VALUES(?,?,?,?)').run(seq, kind, target, ref)
  if (kind !== 'DELETE') return
  // Edges are immutable and go to lower IDs. Clear descendants, including
  // control-only influences. Retain only structural IDs to prevent replay.
  const affected = new Set([target])
  const clear = m.prepare('UPDATE p2_items SET body=NULL WHERE id=?')
  const rows = m.prepare('SELECT id,parents,controls FROM p2_items WHERE id>=? ORDER BY id').all(target)
  requireWorld(rows[0]?.id === target)
  for (const row of rows) {
    if (row.id === target ||
        [...JSON.parse(row.parents), ...JSON.parse(row.controls)].some(id => affected.has(id))) {
      affected.add(row.id)
      clear.run(row.id)
    }
  }
}

function appendM(m, event, write) {
  return transaction(m, () => {
    const publish = m.prepare('INSERT INTO p2_publications VALUES(?,?,?)')
    if ((event.kind === 'SOCIAL' || event.kind === 'LIFE' || event.kind === 'INTERACT') && write) {
      // Only this M transaction sees the intermediate status. Recovery of
      // an F-only receipt never grants a journal writer or fabricates text.
      publish.run(event.seq, event.operation, 'SOCIAL')
      write(m, event.seq, event.operation)
      m.prepare("UPDATE p2_publications SET status='APPLIED' WHERE seq=?").run(event.seq)
    } else {
      if (restrictions.has(event.kind)) projectRestriction(m, event)
      else if (write) write(m, event.seq)
      publish.run(event.seq, event.operation, write || restrictions.has(event.kind) ? 'APPLIED' : 'ABANDONED')
    }
    const digest = stateDigest(m)
    setHead(m, event.seq, event.link, digest)
    return digest
  })
}

function witness(w, event, digest) {
  transaction(w, () => {
    w.prepare('INSERT INTO witnessed VALUES(?,?,?)').run(event.seq, event.link, digest)
    setHead(w, event.seq, event.link, digest)
  })
}

function nextLink(prev, { seq, operation, kind, target, ref }) {
  return hash([prev, seq, operation, kind, target, ref])
}

// Exactly one interrupted suffix is possible under the publication lock.
// Do not roll a store back to the shortest prefix or repair a missing site.
function recover([f, m, w, s], social, life, interaction) {
  const heads = [f, m, w, s].map(head)
  const [F, M, W, S] = heads
  requireWorld(heads.every((v, i) => v && v.site === i && v.format === format &&
    v.world === F.world && Number.isSafeInteger(v.seq) && v.seq >= 0))
  requireWorld(F.seq >= M.seq && M.seq >= W.seq && W.seq >= S.seq && F.seq - S.seq <= 1)
  let link = hash([format, F.world, F.peer])
  const receipts = f.prepare('SELECT * FROM receipts ORDER BY seq').all()
  const witnessed = w.prepare('SELECT * FROM witnessed ORDER BY seq').all()
  const published = m.prepare('SELECT * FROM p2_publications ORDER BY seq').all()
  const marks = m.prepare('SELECT * FROM p2_marks ORDER BY seq').all()
  requireWorld(receipts.length === F.seq && witnessed.length === W.seq && published.length === M.seq)
  let pos = 0
  const verifyAt = seq => {
    for (const site of heads) if (site.seq === seq) requireWorld(site.link === link)
  }
  verifyAt(0)
  for (const [i, e] of receipts.entries()) {
    requireWorld(e.seq === i + 1 && (positive.has(e.kind) || restrictions.has(e.kind) ||
      (social && e.kind === 'SOCIAL') || (life && e.kind === 'LIFE') || (interaction && e.kind === 'INTERACT')))
    link = nextLink(link, e)
    requireWorld(e.link === link)
    verifyAt(e.seq)
    if (i < W.seq) requireWorld(witnessed[i].seq === e.seq && witnessed[i].link === link)
    if (i >= M.seq) continue
    const p = published[i]
    requireWorld(p.seq === e.seq && p.operation === e.operation)
    if (restrictions.has(e.kind)) {
      const v = marks[pos++]
      requireWorld(p.status === 'APPLIED' && v?.seq === e.seq && v.kind === (e.kind === 'ERASE' ? 'DELETE' : e.kind) &&
        v.target === e.target && v.ref === e.ref)
    }
  }
  requireWorld(pos === marks.length && stateDigest(m) === M.digest)
  if (W.seq) requireWorld(witnessed.at(-1).digest === W.digest)
  if (W.seq === M.seq) requireWorld(W.digest === M.digest)
  if (S.seq === W.seq) requireWorld(S.digest === W.digest)
  else if (S.seq) requireWorld(witnessed[S.seq - 1].digest === S.digest)
  if (F.seq > S.seq) {
    const event = receipts.at(-1)
    const digest = F.seq > M.seq ? appendM(m, event) : M.digest
    if (F.seq > W.seq) witness(w, event, digest)
    if (event.kind === 'REPLY') {
      const status = M.seq === F.seq && published.at(-1).status === 'APPLIED' ? 'COMPLETED' : 'UNKNOWN'
      s.prepare("UPDATE dispatches SET status=? WHERE id=? AND status='PENDING'").run(status, String(event.target))
    }
    setHead(s, F.seq, event.link, digest)
  }
  return { world: F.world, epoch: F.seq }
}

// A store has an explicit creation operation. Opening never creates an absent
// ledger, witness or main database. No implicit DSH home, backup or adoption.
export function openLedger(directory, create = false, peer = null, social = false, life = false, interaction = false, legacyPeer) {
  requireWorld(typeof directory === 'string' && isAbsolute(directory) && typeof create === 'boolean', 'DIRECTORY')
  const root = resolve(directory)
  // Refuse an implicit home, network share, or a parent resolved through a link.
  requireWorld(!root.startsWith('\\\\') && realpathSync.native(resolve(root, '..')) === resolve(root, '..'), 'UNSAFE_ROOT')
  if (create) mkdirSync(root, { mode: 0o700 })
  requireWorld(lstatSync(root).isDirectory() && realpathSync.native(root) === root, 'UNSAFE_ROOT')
  const paths = files.map(file => join(root, file))
  const dbs = []
  let closed = false
  let active = false
  function close() {
    if (closed) return
    requireWorld(!active, 'BUSY')
    closed = true
    for (const db of dbs.reverse()) db.close()
  }
  try {
    const marker = join(root, 'synthetic-world.v2')
    let installation
    if (!create) {
      identity(marker)
      requireWorld(lstatSync(marker).size === 36)
      installation = readFileSync(marker, 'utf8')
      requireWorld(/^[0-9a-f-]{36}$/.test(installation))
      paths.forEach(identity)
    }
    for (const [i, path] of paths.entries()) {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        try { identity(path + suffix) } catch (e) { if (e.code !== 'ENOENT') throw e }
      }
      if (!create) {
        // Never run W1 migrations against an unrelated database on open.
        const check = new DatabaseSync(path, { readOnly: true, timeout: 5000 })
        try {
          check.exec('PRAGMA trusted_schema=OFF')
          const meta = head(check)
          requireWorld(meta?.world === installation && meta.site === i && meta.format === format)
          // F chooses one binding. M/W/S must match it, with the original
          // genesis and receipt chain intact. Never rewrite any binding.
          if (i===0 && (peer===adopted || legacyPeer && meta.peer===legacyPeer)) peer=meta.peer
          requireWorld(meta.peer === peer, 'PEER')
        } finally { check.close() }
      }
      const db = i === 1 ? openDatabase(path) : new DatabaseSync(path, { timeout: 5000 })
      dbs.push(db)
      db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA synchronous=FULL')
      if (i !== 1) db.exec('PRAGMA journal_mode=DELETE')
      requireWorld(db.prepare('PRAGMA synchronous').get().synchronous === 2)
    }
    const [f, main, w, s] = dbs
    if (create) {
      installation = initialize(dbs, peer)
      writeFileSync(marker, installation, { flag: 'wx', mode: 0o600 })
    }
    const markerId = identity(marker)
    const identities = paths.map(identity)
    // Cache only the verified epoch, never bodies or permissions. Recheck
    // after another connection writes, local publication or any failed lock.
    const counters = dbs.map(db => db.prepare('PRAGMA data_version'))
    let verified = null
    function lock(fn) {
      requireWorld(!closed && !active, closed ? 'CLOSED' : 'BUSY')
      active = true
      try {
        return transaction(s, () => {
          requireWorld(paths.every((path, i) => identity(path) === identities[i]))
          requireWorld(identity(marker) === markerId && readFileSync(marker, 'utf8') === installation)
          const stamp = counters.map(q => q.get().data_version).join('/')
          const cut = verified?.stamp === stamp ? verified.cut : recover(dbs, social, life, interaction)
          requireWorld(cut.world === installation)
          verified = { stamp, cut }
          const spent = key => f.prepare('SELECT COUNT(*) AS n FROM spent WHERE input=?').get(key).n
          function reserve(key, attempt) {
            const prior = s.prepare('SELECT * FROM dispatches WHERE id=?').get(key)
            if (spent(key) !== attempt - 1) return false
            if (attempt === 1 ? !!prior :
              prior?.status !== 'REJECTED' || prior.epoch !== cut.epoch || prior.attempts !== attempt - 1)
              return false
            // F commits first. A torn pair is a permanent refusal, never an
            // invitation to resend. Only a live, bounded retry may advance.
            f.prepare('INSERT INTO spent VALUES(?,?,?)').run(key, attempt, cut.epoch)
            s.prepare(`INSERT INTO dispatches VALUES(?,?,?,'PENDING')
              ON CONFLICT(id) DO UPDATE SET attempts=excluded.attempts,status='PENDING'`)
              .run(key, cut.epoch, attempt)
            return true
          }
          return fn({ ...cut, main, status: s, reserve, spent })
        })
      } catch (error) {
        verified = null
        throw error
      } finally { active = false }
    }
    lock(() => {})
    function change(kind, target, prepare, ref = 0) {
      requireWorld(kind !== 'ERASE' || (interaction && target === 1 && ref === 0), 'OPERATION')
      requireWorld(positive.has(kind) || restrictions.has(kind) || (social && kind === 'SOCIAL') || (life && kind === 'LIFE') || (interaction && kind === 'INTERACT'), 'OPERATION')
      return lock(cut => {
        const prepared = prepare(cut)
        if (prepared.skip) return prepared.result
        verified = null
        const event = { seq: cut.epoch + 1, operation: randomUUID(), kind, target, ref }
        event.link = nextLink(head(f).link, event)
        transaction(f, () => {
          f.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)')
            .run(event.seq, event.operation, kind, target, ref, event.link)
          setHead(f, event.seq, event.link, event.link)
        })
        const digest = appendM(main, event, prepared.write)
        witness(w, event, digest)
        setHead(s, event.seq, event.link, digest)
        return prepared.result
      })
    }
    return Object.freeze({ lock, change, main, close })
  } catch (err) {
    close()
    if (err instanceof WorldError) throw err
    throw new WorldError('ISOLATE')
  }
}
