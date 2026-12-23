import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readSync } from 'node:fs'
import { dirname } from 'node:path'
import { MIGRATIONS } from './migrations.js'

/**
 * Read the schema version stamped in `PRAGMA user_version`.
 * @param {DatabaseSync} db - open database.
 * @returns {number} current schema version.
 */
export function schemaVersion(db) {
  return /** @type {{ user_version: number }} */ (db.prepare('PRAGMA user_version').get()).user_version
}

/**
 * A15-b: the error a failed unit of work throws when its rollback failed too. The original error is always the one
 * thrown; the rollback's error is attached as `rollbackError` (a thrown primitive, which cannot carry it, becomes an
 * AggregateError of both, the original first). Without a rollback failure the original is returned unchanged.
 * @param {unknown} error @param {unknown} rollbackError
 */
function withRollbackFailure(error, rollbackError) {
  if (rollbackError === undefined) return error
  if ((typeof error === 'object' && error !== null) || typeof error === 'function') {
    try {
      Object.defineProperty(error, 'rollbackError', { value: rollbackError, enumerable: false, configurable: true, writable: true })
      return error
    } catch { /* a frozen error: keep both below */ }
  }
  return new AggregateError([error, rollbackError], 'soulworld: the work failed and its rollback failed too')
}

/**
 * Apply every pending migration, each in its own transaction (SYS-017).
 * A database stamped newer than this code supports is refused, never downgraded.
 * @param {DatabaseSync} db - open database.
 * @param {ReadonlyArray<(db: DatabaseSync) => void>} [migrations] - ordered migrations.
 * @returns {number} the schema version after migration.
 */
export function migrate(db, migrations = MIGRATIONS) {
  const current = schemaVersion(db)
  if (current > migrations.length) {
    throw new Error(`soulworld: database schema version ${current} is newer than supported (${migrations.length})`)
  }
  // R2-01: inside an open transaction (openDatabase holds the write lock from the A16 binding) each migration is a
  // savepoint of it and commits with it; otherwise each migration is its own transaction.
  const nested = db.isTransaction
  for (let version = current; version < migrations.length; version++) {
    db.exec(nested ? 'SAVEPOINT soulworld_migration' : 'BEGIN IMMEDIATE')
    try {
      migrations[version](db)
      db.exec(`PRAGMA user_version = ${version + 1}`)
      db.exec(nested ? 'RELEASE soulworld_migration' : 'COMMIT')
    } catch (error) {
      // A15-b: the migration's error is the one thrown. The rollback runs only while the transaction is still open (SQLite
      // ends it itself after some errors); a rollback that fails is attached to that error, never thrown in its place.
      let rollbackError
      if (db.isTransaction) {
        try {
          if (nested) { db.exec('ROLLBACK TO soulworld_migration'); db.exec('RELEASE soulworld_migration') } else db.exec('ROLLBACK')
        } catch (e) { rollbackError = e }
      }
      throw withRollbackFailure(error, rollbackError)
    }
  }
  return schemaVersion(db)
}

/**
 * The database could not be opened safely. `wrote` (R2-06) tells whether the database file may have been written
 * before the refusal (the journal mode switch of a rollback-mode file; R2-01 commits nothing else before the open
 * completes); when it is false nothing was written to it. A
 * `create-failed` refusal after the exclusive creation leaves the new file empty; a later start admits an empty file
 * and initializes it like a new database.
 * R3-04: {@link openDatabase} also records what it did before the refusal: `phase`, where it stopped; `created`, it
 * created the database file (exclusively, empty), which remains; `startupRan`, `initialize` (the startup steps, after the
 * migrations) had run and returned; `transaction`, the outcome of the open's transaction that holds the migrations and
 * startup writes: `none` (nothing was written in it),
 * `rolled-back` (a ROLLBACK of the still-open transaction completed) or `uncertain` (SQLite had already ended it, as it
 * does after some errors, including in COMMIT, or the rollback failed: whether any of it was committed is not known).
 * `transactionCause` says which of the two an `uncertain` outcome was (`rollback-failed` or `ended-by-sqlite`);
 * `observedJournalMode` is the journal mode SQLite last reported during the open (only what was read). Codes added in
 * `too-new` (A15-a: refused before anything is opened, or, without an admission, before the writable connection
 * exists), `busy` (SR-10: still locked by another connection after the bounded wait; temporary, distinct from
 * `unreadable` and `corrupt`), `too-large`, `over-budget` (with `need` and `limit`) and `exhausted` (SR-11).
 */
export class DatabaseOpenError extends Error {
  /** @param {string} code @param {string} message @param {unknown} [cause] @param {boolean} [wrote] */
  constructor(code, message, cause, wrote = false) {
    super(message, { cause })
    this.name = 'DatabaseOpenError'
    this.code = code
    this.wrote = wrote
    /** @type {OpenPhase | undefined} */
    this.phase = undefined
    this.created = false
    this.startupRan = false
    /** @type {'none' | 'rolled-back' | 'uncertain'} */
    this.transaction = 'none'
    /** @type {'rollback-failed' | 'ended-by-sqlite' | undefined} */
    this.transactionCause = undefined
    /** @type {string | undefined} */
    this.observedJournalMode = undefined
    /** @type {number | undefined} */
    this.need = undefined
    /** @type {number | undefined} */
    this.limit = undefined
  }
}

/**
 * Where an open stopped (R3-04): the runtime check, the pre-open admission check, the data directory, the exclusive
 * creation, the guard's first read, the writable open and quick_check, the connection settings, the A16 binding, the
 * journal mode switch (with the guard's second read and the re-admission), the WAL mode confirmation, the migrations,
 * the startup steps, the final commit.
 * @typedef {'runtime' | 'admission' | 'directory' | 'create' | 'guard' | 'open' | 'configure' | 'bind' | 'switch' | 'confirm'
 *   | 'migrate' | 'initialize' | 'commit'} OpenPhase
 */

/**
 * @typedef {{ exists: false } | { exists: true, size: number, sha256: string }} FileIdentity
 * @typedef {{ main: FileIdentity, wal: FileIdentity, journal: FileIdentity }} Identity
 */

const HASH_CHUNK = 1 << 16
const EMPTY_SHA256 = createHash('sha256').digest('hex')

/** Identity of one file, streamed through SHA-256 with a fixed buffer (the file is not held in memory). @param {string} p @returns {FileIdentity} */
function hashFile(p) {
  let fd
  try { fd = openSync(p, 'r') } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return { exists: false }; throw e }
  try {
    const hash = createHash('sha256')
    const buf = Buffer.allocUnsafe(HASH_CHUNK)
    let size = 0
    for (let n = readSync(fd, buf, 0, HASH_CHUNK, null); n > 0; n = readSync(fd, buf, 0, HASH_CHUNK, null)) { hash.update(buf.subarray(0, n)); size += n }
    return { exists: true, size, sha256: hash.digest('hex') }
  } finally { closeSync(fd) }
}

/**
 * A file's bytes, read once, with the identity of exactly those bytes. AB-04: the read is bounded by `size`, the
 * size already approved (from the streamed identity, or the admitted identity after a journal mode switch); a one-byte
 * probe at that offset reports growth (`grew`) without reading it. A file that shrank gives fewer bytes (a short read,
 * another identity). No fresh size is taken here, so nothing read can exceed the approved size.
 * @param {string} p @param {number} size
 * @returns {{ id: FileIdentity, bytes?: Buffer, grew?: boolean }}
 */
function readBounded(p, size) {
  let fd
  try { fd = openSync(p, 'r') } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return { id: { exists: false } }; throw e }
  try {
    const bytes = Buffer.alloc(size)
    let got = 0
    while (got < size) {
      const n = readSync(fd, bytes, got, size - got, got)
      if (n === 0) break
      got += n
    }
    const grew = readSync(fd, Buffer.alloc(1), 0, 1, size) > 0
    const data = got === size ? bytes : bytes.subarray(0, got)
    return { id: { exists: true, size: got, sha256: createHash('sha256').update(data).digest('hex') }, bytes: data, grew }
  } finally { closeSync(fd) }
}

/** An absent WAL and an empty one are the same view (SQLite creates an empty WAL when it opens a WAL database). @param {FileIdentity} id @returns {FileIdentity} */
const walView = id => (id.exists && id.size > 0 ? id : { exists: false })

/**
 * The identity an admission binds to: the main file, its WAL (absent = empty) and its rollback journal, each by size and SHA-256.
 * @param {string} path
 * @returns {Identity}
 */
export const databaseIdentity = path => ({ main: hashFile(path), wal: walView(hashFile(`${path}-wal`)), journal: hashFile(`${path}-journal`) })
const sameIdentity = (/** @type {object} */ a, /** @type {object} */ b) => JSON.stringify(a) === JSON.stringify(b)

/** An error's code for reports (never its message, which may carry a path). @param {any} e */
const errorCode = e => (typeof e?.errcode === 'number' ? `SQLITE_${e.errcode}` : typeof e?.code === 'string' ? e.code : 'UNKNOWN')

/** SR-10: SQLite still reports the database busy or locked (primary result codes 5, 6) after the connection's bounded wait. @param {any} e */
const isBusy = e => [5, 6].includes(e?.errcode & 0xff)

/**
 * SR-11: named limits of the open path's in-memory checks (the A16 admission, the re-admission after a journal
 * mode switch, and the A20 snapshot). The values are estimates, not measured peaks, and provisional until measured
 * before Phase 2 import.
 * - `maxFileBytes` (2^31-1, the largest file Node.js reads whole): a main file or WAL above it is `too-large` before any
 *   whole read; so is an image whose committed page count exceeds it.
 * - `memoryBudgetBytes` (1 GiB) with `marginBytes` (64 MiB for SQLite's own use): the first stage needs about
 *   3 x (main + WAL) + margin (the files read whole, the image built from them, which is at most their sum since each
 *   WAL frame adds at most one page, and SQLite's deserialized copy); the image stage, once the WAL's committed page
 *   count is known and before the image is allocated, (main + WAL) + 2 x image + margin; the re-admission after a switch
 *   2 x main + margin. Above the budget: `over-budget`, with `need` and `limit`.
 * - An allocation failure or read limit that Node.js or SQLite reports as an error is `exhausted` (`too-large` for
 *   ERR_FS_FILE_TOO_LARGE). Exhausting memory can still end the process without an error this code can catch.
 */
export const DEFAULT_LIMITS = Object.freeze({ maxFileBytes: 2 ** 31 - 1, memoryBudgetBytes: 2 ** 30, marginBytes: 64 * 2 ** 20 })
/** @typedef {{ maxFileBytes: number, memoryBudgetBytes: number, marginBytes: number }} Limits */
/** @param {Partial<Limits> | undefined} limits @returns {Limits} */
const limitsOf = limits => ({ ...DEFAULT_LIMITS, ...(limits ?? {}) })

/** SR-11: a refusal by a named limit. */
class ResourceRefusal extends Error {
  /** @param {'too-large' | 'over-budget'} state @param {string} stage @param {number} need @param {number} limit */
  constructor(state, stage, need, limit) { super(state); this.state = state; this.stage = stage; this.need = need; this.limit = limit }
}
/** SR-11: the image stage's check, run with the image size once the committed page count is known, before allocation. @param {Limits} limits @param {number} inputs */
const imageBudget = (limits, inputs) => (/** @type {number} */ bytes) => {
  if (bytes > limits.maxFileBytes) throw new ResourceRefusal('too-large', 'image', bytes, limits.maxFileBytes)
  const need = inputs + 2 * bytes + limits.marginBytes
  if (need > limits.memoryBudgetBytes) throw new ResourceRefusal('over-budget', 'image', need, limits.memoryBudgetBytes)
}
/** SR-11: the state for an error raised while reading or allocating (`too-large`, `exhausted`), or undefined. @param {any} e */
function resourceState(e) {
  if (e?.code === 'ERR_FS_FILE_TOO_LARGE') return 'too-large'
  if (e instanceof RangeError && (e.code === undefined || e.code === 'ERR_BUFFER_TOO_LARGE' || e.code === 'ERR_MEMORY_ALLOCATION_FAILED')) return 'exhausted'
  if (e?.code === 'ENOMEM' || (e?.errcode & 0xff) === 7) return 'exhausted'
  return undefined
}
/** The code reported with a resource state (a RangeError without a code: its name). @param {any} e */
const resourceCode = e => (typeof e?.code === 'string' ? e.code : typeof e?.errcode === 'number' ? `SQLITE_${e.errcode}` : e?.name ?? 'UNKNOWN')

/** @param {DatabaseSync} db */
const integrityOf = db => db.prepare('PRAGMA integrity_check').all().map(r => String(Object.values(r)[0]))

/** The WAL format version SQLite writes and reads (WAL header bytes 4-7). */
const WAL_FORMAT_VERSION = 3007000
const SQLITE_HEADER = Buffer.from('SQLite format 3\u0000', 'latin1')

/** An on-disk format this check does not establish (R2-07); admission is `unconfirmed`, with the reason as `code`. */
class FormatUnconfirmed extends Error {
  /** @param {string} code */
  constructor(code) { super(code); this.code = code }
}

/**
 * R2-07 (R3-02): the database header's format versions must be ones SQLite reads and writes (header bytes 18 and 19:
 * 1 rollback, 2 WAL) before the image is converted for the check; otherwise the check would not show what SQLite would
 * do. They are read from the effective committed image, as SQLite reads page one: from the last committed WAL frame
 * that holds it, otherwise from the main file (a WAL frame after the last commit frame is not read).
 * @param {Buffer} image - from {@link walImage}, before {@link checkImage} rewrites those bytes.
 */
function checkPageOneFormat(image) {
  if (image.length < 100 || !image.subarray(0, 16).equals(SQLITE_HEADER)) return // not a database header: the check itself refuses it
  if (![1, 2].includes(image[18]) || ![1, 2].includes(image[19])) throw new FormatUnconfirmed('main-format-version')
}

/**
 * G-AB02: whether page one's format versions (header bytes 18 and 19) are ones SQLite reads and writes, by the
 * same rule as the admission ({@link checkPageOneFormat}); bytes that are not a database header are left to the
 * integrity check. For a caller that checks a database image held in memory (the backup checks).
 * @param {Buffer} image
 */
export function pageOneFormatSupported(image) {
  try {
    checkPageOneFormat(image)
    return true
  } catch (error) {
    if (error instanceof FormatUnconfirmed) return false
    throw error
  }
}

/**
 * The database as SQLite reads it in WAL mode, built in memory from the main file and WAL bytes the way SQLite's WAL
 * recovery reads them: frames are taken in order while their salts and cumulative checksums are valid, and only up to
 * the last commit frame, whose page count is the database size. A WAL with an invalid header contributes nothing; a
 * valid header with an unsupported format version is not read (`FormatUnconfirmed`).
 * @param {Buffer} main @param {Buffer | undefined} wal
 * @param {(bytes: number) => void} [beforeAlloc] - SR-11: called with the image size before it is allocated; may refuse.
 * @returns {Buffer}
 */
function walImage(main, wal, beforeAlloc) {
  if (wal === undefined || wal.length < 32) return main
  const magic = wal.readUInt32BE(0)
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return main
  const bigEndian = (magic & 1) === 1
  const pageSize = wal.readUInt32BE(8)
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return main
  const word = (/** @type {number} */ o) => (bigEndian ? wal.readUInt32BE(o) : wal.readUInt32LE(o))
  /** @param {number} start @param {number} end @param {number[]} s */
  const checksum = (start, end, [s0, s1]) => {
    for (let o = start; o < end; o += 8) { s0 = (s0 + word(o) + s1) >>> 0; s1 = (s1 + word(o + 4) + s0) >>> 0 }
    return [s0, s1]
  }
  let s = checksum(0, 24, [0, 0])
  if (s[0] !== wal.readUInt32BE(24) || s[1] !== wal.readUInt32BE(28)) return main
  // R2-07: a valid header with another format version is refused by SQLite's WAL recovery (it does not open the
  // database); it is not read here either.
  if (wal.readUInt32BE(4) !== WAL_FORMAT_VERSION) throw new FormatUnconfirmed('wal-format-version')
  const salt1 = wal.readUInt32BE(16)
  const salt2 = wal.readUInt32BE(20)
  const frameSize = 24 + pageSize
  /** @type {Map<number, number>} page -> offset of its latest committed content */
  const committed = new Map()
  /** @type {Map<number, number>} */
  const pending = new Map()
  let pages = 0
  for (let off = 32; off + frameSize <= wal.length; off += frameSize) {
    const pgno = wal.readUInt32BE(off)
    const commit = wal.readUInt32BE(off + 4)
    if (pgno === 0 || wal.readUInt32BE(off + 8) !== salt1 || wal.readUInt32BE(off + 12) !== salt2) break
    s = checksum(off, off + 8, s)
    s = checksum(off + 24, off + frameSize, s)
    if (s[0] !== wal.readUInt32BE(off + 16) || s[1] !== wal.readUInt32BE(off + 20)) break
    pending.set(pgno, off + 24)
    if (commit !== 0) { for (const [p, o] of pending) committed.set(p, o); pending.clear(); pages = commit }
  }
  if (pages === 0) return main
  beforeAlloc?.(pages * pageSize)
  const image = Buffer.alloc(pages * pageSize)
  main.copy(image, 0, 0, Math.min(main.length, image.length))
  for (const [p, o] of committed) if (p <= pages) wal.copy(image, (p - 1) * pageSize, o, o + pageSize)
  return image
}

/**
 * `integrity_check` on an image held in memory: nothing is written to disk (no copy, and temporary storage is memory).
 * Header bytes 18/19 of the image (2 = WAL) are set to 1 so that the in-memory database opens in rollback mode.
 * @param {Buffer} image
 */
function checkImage(image) {
  return inspectImage(image).messages
}

/** {@link checkImage}, also returning the image's user_version (A15-a: the effective version of the checked bytes). @param {Buffer} image */
function inspectImage(image) {
  image[18] = 1
  image[19] = 1
  const db = new DatabaseSync(':memory:')
  try {
    db.deserialize(image)
    db.exec('PRAGMA temp_store = MEMORY')
    const messages = integrityOf(db)
    return { messages, version: schemaVersion(db) }
  } finally { db.close() }
}

/** The Node.js versions whose node:sqlite has `DatabaseSync.prototype.deserialize` (24.16.0 on the 24.x line, 26.1.0). */
export const REQUIRED_NODE = '^24.16.0 || >=26.1.0'

/**
 * Whether this runtime can check a database in memory (R2-09). Without it nothing is read, opened or created: admission
 * returns `runtime-unsupported` and {@link openDatabase} throws it, distinct from `unreadable` (a storage problem).
 */
export const runtimeSupported = () => typeof DatabaseSync.prototype.deserialize === 'function'

/**
 * @typedef {{ admitted: boolean, state: 'new' | 'ok' | 'corrupt' | 'unreadable' | 'unconfirmed' | 'wal-without-main' | 'journal-present'
 *   | 'runtime-unsupported' | 'too-large' | 'over-budget' | 'exhausted', identity?: Identity, code?: string, messages?: string[],
 *   maskedMain?: string, version?: number, stage?: string, need?: number, limit?: number }} Admission
 * `version` (A15-a): user_version of the image the check read (`new`: 0). `stage`, `need`, `limit`: SR-11 refusals.
 * `maskedMain` (R2-01): SHA-256 of an admitted non-empty main file without the header bytes a journal mode switch rewrites.
 */

/** @param {unknown} error @param {Identity} [identity] @returns {Admission} */
const unreadable = (error, identity) => ({ admitted: false, state: 'unreadable', code: errorCode(error), ...(identity === undefined ? {} : { identity }) })

/**
 * Admission check before the first possible write (A16): `integrity_check` over the view the database will be opened
 * with (the main file plus the committed WAL frames), computed in memory from one read of each file, so the identity
 * (sizes and SHA-256) is that of exactly the bytes checked. Nothing is created, changed, removed or copied to disk.
 * The identity is read again after the check; if it changed, the result is `unconfirmed`.
 * Not admitted: a rollback journal beside the database (`journal-present`: opening could roll it back into the main
 * file); a WAL beside a missing or empty main file (`wal-without-main`: opening would delete it); any read error
 * (`unreadable`, with the error code); damage (`corrupt`); format versions this check does not establish (`unconfirmed`
 * with `code` `main-format-version`: the database header as SQLite reads it, from the main file or a committed WAL
 * frame of page one; or `wal-format-version`; R2-07, R3-02). A missing database without side files is `new`. On a runtime
 * without the in-memory check (see {@link runtimeSupported}) the result is `runtime-unsupported`, before any file is read.
 * {@link openDatabase} with `{ admission }` binds the open to this identity.
 * The journal, and a WAL beside a missing or empty main file, are decided from identities streamed through a fixed
 * buffer; only the check itself reads the main file and WAL whole (R2-06).
 * Memory (resource boundary: unknown, R2-06): during the check the main file and WAL are held in memory, with the
 * image built from them and SQLite's deserialized copy; about three times their size plus SQLite's own use is an
 * estimate, not a measured ceiling. A file over 2 GiB (Node.js reads no larger file whole) is `unreadable` with
 * ERR_FS_FILE_TOO_LARGE; an allocation failure that Node.js reports as an error is `unreadable`; exhausting memory can
 * end the process without an error this code can catch. SR-11: named limits
 * ({@link DEFAULT_LIMITS}) are applied before any whole read (`too-large`, `over-budget` with stage `read`) and before the
 * image is allocated (stage `image`); a reported allocation failure is `exhausted`. AB-04: the whole reads are
 * bounded by the streamed sizes the limits approved; a file that grew in between is `unconfirmed` with `code`
 * `grew-during-read` and is not read past its approved size.
 * @param {string} path
 * @param {{ limits?: Partial<Limits> }} [options] - SR-11 limits (defaults: {@link DEFAULT_LIMITS}).
 * @returns {Admission}
 */
export function admitDatabase(path, options = {}) {
  return admit(path, limitsOf(options?.limits))
}

/**
 * The admission ({@link admitDatabase}). `sink` (A20; {@link openSnapshot} only) receives the checked image of a
 * database admitted as `ok`, so that copies are made from exactly the bytes checked; without it nothing keeps the image.
 * @param {string} path @param {Limits} limits @param {{ image?: Buffer }} [sink]
 * @returns {Admission}
 */
function admit(path, limits, sink) {
  if (!runtimeSupported()) return { admitted: false, state: 'runtime-unsupported' }
  let streamed
  try {
    streamed = { main: hashFile(path), wal: hashFile(`${path}-wal`), journal: hashFile(`${path}-journal`) }
  } catch (error) {
    return unreadable(error)
  }
  /** @type {Identity} */
  const seen = { main: streamed.main, wal: walView(streamed.wal), journal: streamed.journal }
  if (streamed.journal.exists) return { admitted: false, state: 'journal-present', identity: seen }
  if (!streamed.main.exists || streamed.main.size === 0) {
    if (streamed.wal.exists) return { admitted: false, state: 'wal-without-main', identity: seen }
    if (!streamed.main.exists) return { admitted: true, state: 'new', identity: seen, version: 0 }
  }
  // SR-11: the named limits, before anything is read whole (sizes from the streamed identities).
  const sizes = { main: streamed.main.exists ? streamed.main.size : 0, wal: streamed.wal.exists ? streamed.wal.size : 0 }
  const largest = Math.max(sizes.main, sizes.wal)
  if (largest > limits.maxFileBytes) return { admitted: false, state: 'too-large', stage: 'read', identity: seen, need: largest, limit: limits.maxFileBytes }
  const need = 3 * (sizes.main + sizes.wal) + limits.marginBytes
  if (need > limits.memoryBudgetBytes) return { admitted: false, state: 'over-budget', stage: 'read', identity: seen, need, limit: limits.memoryBudgetBytes }
  let main, wal
  try {
    // AB-04: at most the approved sizes are read; growth since the streamed identity is refused below.
    main = readBounded(path, sizes.main)
    wal = readBounded(`${path}-wal`, sizes.wal)
  } catch (error) {
    const state = resourceState(error)
    if (state !== undefined) return { admitted: false, state, stage: 'read', identity: seen, code: resourceCode(error) }
    return unreadable(error)
  }
  // AB-04: a file that grew after its size was approved is not checked (and was not read past that size).
  if (main.grew === true || wal.grew === true) return { admitted: false, state: 'unconfirmed', identity: seen, code: 'grew-during-read' }
  /** @type {Identity} */
  const identity = { main: main.id, wal: walView(wal.id), journal: streamed.journal }
  // The decisions above were made on the streamed identities; files that changed before the whole read are not checked.
  if (!sameIdentity(identity, seen)) return { admitted: false, state: 'unconfirmed', identity }
  let messages
  let version = 0
  /** @type {Buffer | undefined} */
  let image
  /** @type {string | undefined} */
  let maskedMain
  try {
    // R2-01: bound before the check (which may set the image's header bytes 18-19 in place); used if the open switches a
    // rollback-mode file to WAL.
    if (main.id.size > 0) maskedMain = switchMaskedSha256(/** @type {Buffer} */ (main.bytes))
    if (main.id.size === 0) {
      messages = ['ok']
    } else {
      image = walImage(/** @type {Buffer} */ (main.bytes), wal.bytes, imageBudget(limits, sizes.main + sizes.wal))
      checkPageOneFormat(image) // R3-02: the effective page one, before the conversion
      const checked = inspectImage(image)
      messages = checked.messages
      version = checked.version
    }
  } catch (error) {
    if (error instanceof FormatUnconfirmed) return { admitted: false, state: 'unconfirmed', identity, code: error.code }
    if (error instanceof ResourceRefusal) return { admitted: false, state: error.state, stage: error.stage, identity, need: error.need, limit: error.limit }
    const state = resourceState(error)
    if (state !== undefined) return { admitted: false, state, stage: 'image', identity, code: resourceCode(error) }
    return unreadable(error, identity)
  }
  let after
  try { after = databaseIdentity(path) } catch (error) { return unreadable(error, identity) }
  if (!sameIdentity(identity, after)) return { admitted: false, state: 'unconfirmed', identity: after }
  if (messages.length === 1 && messages[0] === 'ok') {
    if (sink !== undefined) sink.image = image
    return { admitted: true, state: 'ok', identity, version, ...(maskedMain === undefined ? {} : { maskedMain }) }
  }
  return { admitted: false, state: 'corrupt', identity, messages: messages.slice(0, 10) }
}

/**
 * A20: in-memory copies of an admitted database, for a reader that must not write it (the offline formation
 * verifier). One admission ({@link admitDatabase}, with the SR-11 limits) reads the main file and WAL once; every copy is
 * deserialized from the image that admission checked (the main file plus the committed WAL frames). SQLite never opens
 * the files, so nothing on disk is created, changed, checkpointed or recovered (a read-only SQLite connection may create
 * an absent WAL and -shm, D3). Each copy is a separate writable in-memory database (temp_store MEMORY): its writes change
 * neither the files nor any other copy. One copy is open at a time (SR-11: the budget is the image plus one copy):
 * `copy` throws while the previous copy is open. Boundary: the copies hold the state at admission; later changes by
 * other processes are not seen.
 * @param {string} path
 * @param {{ limits?: Partial<Limits> }} [options] - SR-11 limits (defaults: {@link DEFAULT_LIMITS}).
 * @returns {{ admission: Admission, copy?: () => DatabaseSync }} `copy` only for a database admitted as `ok` (an empty
 *   main file gives empty copies).
 */
export function openSnapshot(path, options = {}) {
  const limits = limitsOf(options?.limits)
  /** @type {{ image?: Buffer }} */
  const sink = {}
  const admission = admit(path, limits, sink)
  if (!admission.admitted || admission.state !== 'ok') return { admission }
  const { image } = sink
  const bytes = image?.length ?? 0
  const need = 2 * bytes + limits.marginBytes
  if (need > limits.memoryBudgetBytes) {
    return { admission: { admitted: false, state: 'over-budget', stage: 'snapshot', identity: admission.identity, need, limit: limits.memoryBudgetBytes } }
  }
  /** @type {DatabaseSync | undefined} */
  let previous
  const copy = () => {
    if (previous?.isOpen === true) throw new Error('soulworld: the previous snapshot copy is still open (one copy at a time, SR-11)')
    const db = new DatabaseSync(':memory:')
    try {
      if (image !== undefined && bytes > 0) db.deserialize(image)
      db.exec('PRAGMA temp_store = MEMORY')
    } catch (error) {
      db.close()
      throw error
    }
    previous = db
    return db
  }
  return { admission, copy }
}

/**
 * The read-only guard connection (R2-02): opened, and read, before the writable connection and held until the open
 * completes. Only the last connection to close a WAL database checkpoints the WAL into the main file and deletes it,
 * and a read-only connection does neither when it closes; so while the guard is open, closing the writable connection
 * after a refusal writes nothing. Its read may create an absent WAL (empty) and -shm.
 * SR-10: the bounded busy wait is set when the connection is constructed, before its first read. A15-a: that read
 * returns user_version, the first version check of an open without an admission.
 * @param {string} path @param {number} timeout - busy wait in milliseconds.
 * @returns {{ guard: DatabaseSync, version: number }}
 */
function openGuard(path, timeout) {
  const guard = new DatabaseSync(path, { readOnly: true, timeout })
  let version
  try {
    version = /** @type {{ user_version: number }} */ (guard.prepare('PRAGMA user_version').get()).user_version
  } catch (error) {
    try { guard.close() } catch { /* unusable */ }
    throw error
  }
  return { guard, version }
}

/**
 * Close the writable connection while the guard is still open, then the guard (R2-02); neither close writes to the
 * database. Without a guard (`:memory:`, or a file this open created) the connection just closes.
 * @param {DatabaseSync | undefined} db @param {DatabaseSync | undefined} guard
 */
function closeGuarded(db, guard) {
  try { db?.close() } catch { /* already unusable */ }
  try { guard?.close() } catch { /* nothing to do */ }
}

/**
 * A database admitted as `new` is created here, exclusively; if a file appeared since the admission, nothing is opened.
 * @param {string} path @param {{ created: boolean }} done - R3-04: `created` is set once the file exists.
 * @param {boolean} [admitted] - false (R4-01: an open without an admission, which checked that the file was absent):
 *   a file that appeared meanwhile is refused as `create-raced` (AB-05: as the gate plan says), nothing is opened and
 *   `created` stays false; the peer's file is not touched.
 */
function createExclusively(path, done, admitted = true) {
  let fd
  try {
    fd = openSync(path, 'wx', 0o600)
    done.created = true
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') {
      if (!admitted) throw new DatabaseOpenError('create-raced', 'soulworld: a database file appeared before this open could create it; nothing was opened', error)
      throw new DatabaseOpenError('admission-stale', 'soulworld: a database file appeared after its admission check; nothing was opened', error)
    }
    throw new DatabaseOpenError('create-failed', `soulworld: the database file could not be created (${errorCode(error)})`, error)
  }
  try {
    closeSync(fd)
  } catch (error) {
    // R2-06: an empty file was created and nothing was written to it; nothing is opened.
    throw new DatabaseOpenError('create-failed', `soulworld: the new, empty database file could not be closed (${errorCode(error)}); nothing was opened`, error)
  }
}

/**
 * A16 binding, under the write lock (no other connection can commit while it is held): the main file and WAL this
 * connection has open must still be the admitted bytes (a database admitted as new or empty: still empty; that file is
 * in rollback mode, where this connection's own lock may create the journal, so the journal is compared only for a
 * non-empty file). Returns holding the write lock with nothing written (R2-01: {@link openDatabase} keeps it through the
 * migrations and startup steps); otherwise rolls back and throws `admission-stale`, `admission-busy` (another writer
 * held the lock past the busy timeout) or `admission-unreadable`; {@link openDatabase} then closes the connection while
 * its guard is open (R2-02).
 * @param {DatabaseSync} db @param {string} path @param {Admission} admission @param {(() => void) | undefined} beforeWriteLock
 */
function bindUnderWriteLock(db, path, admission, beforeWriteLock) {
  const admitted = /** @type {Identity} */ (admission.identity)
  /** @type {DatabaseOpenError | undefined} */
  let refusal
  let locked = false
  try {
    if (typeof beforeWriteLock === 'function') beforeWriteLock()
    db.exec('BEGIN IMMEDIATE')
    locked = true
    const now = databaseIdentity(path)
    const empty = !admitted.main.exists || admitted.main.size === 0
    const expected = empty ? { main: { exists: true, size: 0, sha256: EMPTY_SHA256 }, wal: { exists: false } } : admitted
    const actual = empty ? { main: now.main, wal: now.wal } : now
    if (!sameIdentity(expected, actual)) {
      refusal = new DatabaseOpenError('admission-stale', 'soulworld: the database changed after its admission check; nothing was written')
    }
  } catch (error) {
    refusal = !locked && (/** @type {any} */ (error)?.errcode & 0xff) === 5
      ? new DatabaseOpenError('admission-busy', 'soulworld: another connection holds the write lock; nothing was written', error)
      : new DatabaseOpenError('admission-unreadable', `soulworld: the open database could not be compared with its admission (${errorCode(error)}); nothing was written`, error)
  }
  if (refusal === undefined) return
  if (locked) { try { db.exec('ROLLBACK') } catch { /* nothing to roll back */ } }
  throw refusal
}

/** The journal mode a `PRAGMA journal_mode` row reports (a SQLite mode name; anything else is reported as `no mode`). @param {any} row */
const journalModeOf = row => (typeof row?.journal_mode === 'string' && /^[a-z]+$/.test(row.journal_mode) ? row.journal_mode : 'no mode')

/** Header bytes a journal mode switch rewrites: format versions (18-19), change counter (24-27), version-valid-for and SQLite version (92-99). */
const SWITCH_HEADER_BYTES = [18, 19, 24, 25, 26, 27, 92, 93, 94, 95, 96, 97, 98, 99]

/** SHA-256 of a main file with the header bytes a journal mode switch rewrites zeroed (R2-01). @param {Buffer} bytes */
function switchMaskedSha256(bytes) {
  const head = Buffer.from(bytes.subarray(0, 100))
  for (const i of SWITCH_HEADER_BYTES) if (i < head.length) head[i] = 0
  return createHash('sha256').update(head).update(bytes.subarray(100)).digest('hex')
}

/**
 * R2-01 re-admission after the journal mode switch of a rollback-mode file, under the write lock
 * taken right after the switch and before anything else is written. The switch needs the binding's lock released and
 * rewrites only the header, so the files must still hold the admitted state: no journal and no WAL frames; a file
 * admitted as new or empty holds only the page the switch wrote (no schema; user_version, application_id and schema
 * cookie 0); a non-empty file equals the admitted bytes outside the switched header fields and passes the in-memory
 * integrity check again. Otherwise `admission-stale` (or `admission-unreadable`), with `wrote` (the switch).
 * SR-11: the named limits apply before the main file is read whole again (`too-large`, `over-budget`, `exhausted`,
 * all with `wrote`).
 * @param {DatabaseSync} db @param {string} path @param {Admission} admission @param {Limits} limits
 */
function readmitAfterSwitch(db, path, admission, limits) {
  const admitted = /** @type {Identity} */ (admission.identity)
  const stale = (/** @type {string} */ what) => new DatabaseOpenError('admission-stale', `soulworld: the database changed while its journal mode was switched (${what}); only the switch was written`, undefined, true)
  const unreadableNow = (/** @type {unknown} */ error) => new DatabaseOpenError('admission-unreadable', `soulworld: the database could not be checked again after the journal mode switch (${errorCode(error)}); only the switch was written`, error, true)
  let now
  let main
  try {
    now = databaseIdentity(path)
    if (admitted.main.exists && admitted.main.size > 0) {
      // AB-04: the admitted size bounds this read; a larger size now never extends it (the switch rewrites only
      // the header, so the size cannot legitimately change).
      if (now.main.exists && now.main.size > admitted.main.size) throw stale('main file grew')
      const size = admitted.main.size
      if (size > limits.maxFileBytes) {
        throw Object.assign(new DatabaseOpenError('too-large', `soulworld: the database file is over ${limits.maxFileBytes} bytes, the limit for a whole read; only the switch was written`, undefined, true), { need: size, limit: limits.maxFileBytes })
      }
      const need = 2 * size + limits.marginBytes
      if (need > limits.memoryBudgetBytes) {
        throw Object.assign(new DatabaseOpenError('over-budget', `soulworld: checking the database again after the journal mode switch needs about ${need} bytes, over the ${limits.memoryBudgetBytes} byte budget; only the switch was written`, undefined, true), { need, limit: limits.memoryBudgetBytes })
      }
      main = readBounded(path, size)
      if (main.grew === true) throw stale('main file grew')
    }
  } catch (error) {
    if (error instanceof DatabaseOpenError) throw error
    const state = resourceState(error)
    if (state !== undefined) throw new DatabaseOpenError(state, `soulworld: the database could not be read again after the journal mode switch (${resourceCode(error)}); only the switch was written`, error, true)
    throw unreadableNow(error)
  }
  if (now.journal.exists || now.wal.exists) throw stale('journal or WAL frames')
  if (main === undefined) {
    const value = (/** @type {string} */ sql) => Object.values(/** @type {object} */ (db.prepare(sql).get()))[0]
    const fresh = now.main.exists && now.main.size === value('PRAGMA page_size') && value('PRAGMA page_count') === 1
      && value('PRAGMA freelist_count') === 0 && value('SELECT count(*) FROM sqlite_master') === 0 && value('PRAGMA user_version') === 0
      && value('PRAGMA application_id') === 0 && value('PRAGMA schema_version') === 0
    if (!fresh) throw stale('the new database is not empty')
    return
  }
  if (main.bytes === undefined || admission.maskedMain === undefined || switchMaskedSha256(main.bytes) !== admission.maskedMain) throw stale('main file')
  let messages
  try {
    messages = checkImage(main.bytes)
  } catch (error) {
    const state = resourceState(error)
    if (state !== undefined) throw new DatabaseOpenError(state, `soulworld: the database could not be checked again after the journal mode switch (${resourceCode(error)}); only the switch was written`, error, true)
    throw unreadableNow(error)
  }
  if (!(messages.length === 1 && messages[0] === 'ok')) throw stale('integrity check')
}

/**
 * Open (creating if needed) the Soul World database and bring its schema current.
 * Parent directories are created owner-only where the platform supports modes.
 *
 * Durability: WAL with `synchronous = FULL`, so a committed transaction survives
 * process and power loss; an uncommitted one is rolled back on the next open.
 * A file that is not a valid database or fails `quick_check` is refused with
 * {@link DatabaseOpenError} before any write, so a damaged file is never
 * overwritten or migrated (restore from backup instead); the refusing close does not checkpoint.
 * R2-02: for a file that exists, a read-only guard connection is opened and read before anything is opened for writing
 * (`guard-unavailable` if it cannot be: nothing written) and held until the open completes; every refusal closes the
 * writable connection first, so no refusal changes the main file or committed WAL bytes. A refusal after the open may
 * leave an absent WAL created empty and an absent -shm created. After the journal mode switch of a
 * rollback-mode file the guard reads again, so that it holds the WAL open as well.
 * On a runtime without the in-memory admission check ({@link runtimeSupported}) it throws `runtime-unsupported` before
 * anything is opened or created, with or without `admission` (R2-09).
 *
 * With `admission` (A16), nothing is opened unless that admission admitted the database, and the open is bound to it:
 * - before opening, the files must still have the admitted identity (`admission-stale`); a database admitted as `new`
 *   is created exclusively (a file that appeared meanwhile: `admission-stale`, nothing opened);
 * - after opening and before anything is written, under the write lock, the open files must still be the admitted
 *   bytes (see bindUnderWriteLock); a refused open writes nothing.
 * R2-01: the write lock the binding takes is held through the migrations and `initialize` (the caller's startup writes)
 * and released by one commit before this returns (a returned connection is never inside a transaction); a failure
 * rolls all of it back (`initialize`'s own error is rethrown as is). A rollback-mode file is the exception the owner
 * accepted: SQLite switches it to WAL only outside a transaction, so the lock is released for
 * that header-only switch and the files are re-admitted under the write lock before any other write (see
 * readmitAfterSwitch; a change in that interval is `admission-stale` with `wrote`).
 * R3-03: the switch counts only if SQLite reports `wal` (otherwise `journal-mode-unconfirmed`: SQLite did not switch,
 * nothing was written); and under the write lock, before the migrations and `initialize`, an on-disk database must be in
 * WAL mode (otherwise `journal-mode-unconfirmed`, with `wrote` if the switch had been written).
 * Invariant: startup writes (migrations and `initialize`) apply to the admitted state, in one transaction. Boundaries (not
 * excluded): plain file writes, replacements or deletions by other processes outside SQLite's locking (the files are
 * shared for writing on Windows), and their effect through SQLite's own open-time handling of side files that appear
 * between the pre-open check and the open.
 * @param {string} path - database file path, or `:memory:` for tests.
 * A15-a refuses a schema newer than `migrations` before anything is opened (with an admission: its `version`) or,
 * without one, at the guard's first read, before the writable connection exists. SR-10: both connections are built with
 * the bounded busy wait `busyTimeoutMs` (5000), so it applies before their first reads (the guard's read, quick_check);
 * still locked after it: `busy`. SR-11: `limits` apply to the re-admission after a switch. R4-01: without an admission an
 * absent file is created exclusively (`created` only when this open created it).
 * @param {{ migrations?: ReadonlyArray<(db: DatabaseSync) => void>, admission?: Admission, beforeWriteLock?: () => void,
 *   initialize?: (db: DatabaseSync) => void, busyTimeoutMs?: number, limits?: Partial<Limits> }} [options] - migrations override (tests); admission result; `beforeWriteLock`,
 *   a test seam run after the open and before the binding takes the write lock; `initialize`, startup writes run inside
 *   the open's transaction after the migrations (R2-01).
 * R3-04: a refusal records what the open did before it (phase, file created, startup steps run, transaction outcome;
 * see {@link DatabaseOpenError}).
 * @returns {DatabaseSync} the open, migrated (and initialized) database, outside any transaction.
 */
export function openDatabase(path, options = {}) {
  /** R3-04: what this open has done so far, recorded on its refusal. */
  const done = {
    phase: /** @type {OpenPhase} */ ('runtime'), created: false, startupRan: false, transaction: /** @type {'none' | 'rolled-back' | 'uncertain'} */ ('none'),
    transactionCause: /** @type {'rollback-failed' | 'ended-by-sqlite' | undefined} */ (undefined), observedJournalMode: /** @type {string | undefined} */ (undefined),
  }
  try {
    return openSteps(path, options, done)
  } catch (error) {
    if (error instanceof DatabaseOpenError) Object.assign(error, done)
    throw error
  }
}

/**
 * The steps of {@link openDatabase}, recording in `done` where they are and what they did.
 * @param {string} path @param {Parameters<typeof openDatabase>[1]} options
 * @param {{ phase: OpenPhase, created: boolean, startupRan: boolean, transaction: 'none' | 'rolled-back' | 'uncertain' }} done
 * @returns {DatabaseSync}
 */
function openSteps(path, options, done) {
  const { migrations = MIGRATIONS, admission, beforeWriteLock, initialize, busyTimeoutMs = 5000, limits } = options ?? {}
  /** SR-10: still busy or locked after the bounded wait: temporary, distinct from damage. */
  const busyRefusal = (/** @type {string} */ where, /** @type {unknown} */ error, wrote = false) => new DatabaseOpenError('busy', `soulworld: the database stayed locked by another connection beyond the ${busyTimeoutMs} ms wait (${where}, ${errorCode(error)}); nothing was written${wrote ? ' except the journal mode switch' : ''}; the open can be retried`, error, wrote)
  if (!runtimeSupported()) {
    throw new DatabaseOpenError('runtime-unsupported', `soulworld: this Node.js runtime cannot check a database in memory (node:sqlite DatabaseSync.deserialize is missing; Node.js ${REQUIRED_NODE} is required); nothing was opened`)
  }
  done.phase = 'admission'
  if (admission !== undefined) {
    if (path === ':memory:' || admission.admitted !== true || admission.identity === undefined) {
      throw new DatabaseOpenError('not-admitted', `soulworld: database not admitted (${admission.state}); nothing was opened`)
    }
    let current
    try {
      current = databaseIdentity(path)
    } catch (error) {
      throw new DatabaseOpenError('admission-unreadable', `soulworld: the database files could not be read again (${errorCode(error)}); nothing was opened`, error)
    }
    if (!sameIdentity(admission.identity, current)) {
      throw new DatabaseOpenError('admission-stale', 'soulworld: the database changed after its admission check; nothing was opened')
    }
    // A15-a: the version of the admitted bytes (the same bytes, by the identity just compared), before anything is opened.
    if (typeof admission.version === 'number' && admission.version > migrations.length) {
      throw new DatabaseOpenError('too-new', `soulworld: database schema version ${admission.version} is newer than supported (${migrations.length}); nothing was opened or written`)
    }
  }
  done.phase = 'directory'
  if (path !== ':memory:') {
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    } catch (error) {
      throw new DatabaseOpenError('directory-failed', `soulworld: the data directory could not be prepared (${errorCode(error)}); nothing was opened`, error)
    }
  }
  if (admission?.identity?.main.exists === false) {
    done.phase = 'create'
    createExclusively(path, done)
  } else if (admission === undefined && path !== ':memory:' && !existsSync(path)) {
    done.phase = 'create' // R4-01: created exclusively, so that `created` is proven
    createExclusively(path, done, false)
  }
  /** @type {DatabaseSync | undefined} */
  let guard
  const guardOrRefuse = () => {
    let opened
    try {
      opened = openGuard(path, busyTimeoutMs)
    } catch (error) {
      // A file SQLite cannot read as a database is refused as before (the writable open would fail the same way).
      if ([11, 26].includes(/** @type {any} */ (error)?.errcode & 0xff)) {
        throw new DatabaseOpenError('unreadable', `soulworld: database file cannot be read as SQLite: ${/** @type {Error} */ (error).message}`, error)
      }
      if (isBusy(error)) throw busyRefusal('guard', error)
      throw new DatabaseOpenError('guard-unavailable', `soulworld: the read-only guard connection could not be opened and read (${errorCode(error)}); nothing was written`, error)
    }
    // A15-a: a newer schema is refused here, before the writable connection exists. Without an admission this read is
    // the first version check (a WAL file's absent -wal and -shm may have been created by it, D3).
    if (opened.version > migrations.length) {
      closeGuarded(undefined, opened.guard)
      throw new DatabaseOpenError('too-new', `soulworld: database schema version ${opened.version} is newer than supported (${migrations.length}); nothing was written`)
    }
    return opened.guard
  }
  // R2-02: an existing file gets its guard before anything is opened for writing.
  done.phase = 'guard'
  if (path !== ':memory:' && existsSync(path)) guard = guardOrRefuse()
  done.phase = 'open'
  let db
  try {
    db = new DatabaseSync(path, { timeout: busyTimeoutMs }) // SR-10: the bounded wait applies before quick_check
    if (path !== ':memory:' && guard === undefined) { // a file this open created (no admission)
      done.phase = 'guard'
      guard = guardOrRefuse()
      done.phase = 'open'
    }
    const check = db.prepare('PRAGMA quick_check').all().map(r => String(Object.values(r)[0]))
    if (!(check.length === 1 && check[0] === 'ok')) {
      throw new DatabaseOpenError('corrupt', `soulworld: database failed quick_check: ${check.slice(0, 3).join('; ')}`)
    }
  } catch (error) {
    closeGuarded(db, guard)
    if (error instanceof DatabaseOpenError) throw error
    if (isBusy(error)) throw busyRefusal('open', error)
    throw new DatabaseOpenError('unreadable', `soulworld: database file cannot be read as SQLite: ${/** @type {Error} */ (error).message}`, error)
  }
  // R2-06: whether the file may have been written before a refusal below; with the write lock held from the binding to
  // the commit (R2-01), only the journal mode switch of a rollback-mode file can have been written.
  let wrote = false
  done.phase = 'configure'
  try {
    db.exec('PRAGMA foreign_keys = ON') // SR-10: the busy wait was set when the connection was constructed
    if (path !== ':memory:') db.exec('PRAGMA synchronous = FULL') // R2-01: before the write lock; SQLite refuses it inside a transaction
    const initialMode = journalModeOf(db.prepare('PRAGMA journal_mode').get())
    done.observedJournalMode = initialMode // R4-01: only what SQLite reported
    const switching = path !== ':memory:' && initialMode !== 'wal'
    done.phase = 'bind'
    if (admission !== undefined) bindUnderWriteLock(db, path, admission, beforeWriteLock) // returns holding the write lock
    if (switching) {
      // R2-01: SQLite switches a rollback-mode file to WAL only outside a transaction, so the
      // binding's lock is released for the switch (it rewrites only the header); the files are then re-admitted under
      // the write lock before anything else is written.
      done.phase = 'switch'
      if (db.isTransaction) db.exec('COMMIT') // the binding's transaction: nothing was written
      // R3-03: SQLite returns the journal mode in effect after the assignment; when it could not switch, the old mode
      // (then it wrote nothing). Only `wal` shows that the header was switched.
      const switched = journalModeOf(db.prepare('PRAGMA journal_mode = WAL').get())
      done.observedJournalMode = switched
      if (switched !== 'wal') {
        throw new DatabaseOpenError('journal-mode-unconfirmed', `soulworld: SQLite did not switch the database to WAL journal mode (it reported ${switched}); nothing was written`)
      }
      wrote = true // switching the journal mode writes the database header
      // R3-05: nothing on this connection reads or writes between the switch and the guard's read. The switch writes the
      // header in rollback mode and leaves this connection without the WAL open (SQLite opens it, creating -wal and
      // -shm, when a transaction next reads page one), and only a connection with the WAL open checkpoints when it
      // closes; so if the guard cannot read, closing this connection writes nothing, whatever another writer committed
      // to the WAL in the interval.
      try {
        guard?.prepare('PRAGMA user_version').get() // R2-02: the guard reads again, so that it holds the WAL open too
      } catch (error) {
        throw new DatabaseOpenError('guard-unavailable', `soulworld: the read-only guard connection could not read the database after the journal mode switch (${errorCode(error)})`, error, true)
      }
      db.exec('BEGIN IMMEDIATE')
      if (admission !== undefined) readmitAfterSwitch(db, path, admission, limitsOf(limits))
    } else if (!db.isTransaction) {
      db.exec('BEGIN IMMEDIATE')
    }
    // R3-03: positive evidence, under the write lock and before the migrations and startup writes, that an on-disk
    // database is in WAL mode (another connection can switch it back in the switch interval, D3; this connection then
    // finds no WAL and continues in rollback mode).
    done.phase = 'confirm'
    if (path !== ':memory:') {
      const mode = journalModeOf(db.prepare('PRAGMA journal_mode').get())
      done.observedJournalMode = mode
      if (mode !== 'wal') {
        throw new DatabaseOpenError('journal-mode-unconfirmed', `soulworld: the database is not in WAL journal mode under the write lock (${mode}); nothing was written${wrote ? ' except the journal mode switch' : ''}`, undefined, wrote)
      }
    }
    done.phase = 'migrate'
    migrate(db, migrations)
    done.phase = 'initialize'
    if (typeof initialize === 'function') {
      initialize(db)
      done.startupRan = true
    }
    done.phase = 'commit'
    db.exec('COMMIT')
  } catch (error) {
    // R3-04: the outcome of the open's transaction once the migrations began (before them nothing is written in it).
    const working = done.phase === 'migrate' || done.phase === 'initialize' || done.phase === 'commit'
    if (db.isTransaction) {
      try {
        db.exec('ROLLBACK')
        if (working) done.transaction = 'rolled-back'
      } catch {
        if (working) { done.transaction = 'uncertain'; done.transactionCause = 'rollback-failed' } // R4-01
      }
    } else if (working) {
      done.transaction = 'uncertain' // SQLite had already ended it (after a failed COMMIT, or after an error inside it)
      done.transactionCause = 'ended-by-sqlite'
    }
    closeGuarded(db, guard)
    if (error instanceof DatabaseOpenError) throw error // refused by the binding, the re-admission, the guard or the mode check
    if (!working && isBusy(error)) throw busyRefusal(done.phase, error, wrote) // SR-10
    // A startup step failed: its own error is rethrown (R2-01); the transaction was rolled back above unless SQLite had
    // already ended it (this error does not carry that outcome).
    if (done.phase === 'initialize') throw error
    const message = /** @type {Error} */ (error).message
    const outcome = done.transaction === 'rolled-back' ? 'rolled back, nothing was committed'
      : done.transactionCause === 'rollback-failed' ? "the rollback of the open's transaction failed, so whether any of it was committed is uncertain"
        : 'SQLite had ended the transaction itself, so whether any of it was committed is uncertain'
    if (done.phase === 'migrate') {
      if (/newer than supported/.test(message)) throw new DatabaseOpenError('too-new', message, error, wrote)
      throw new DatabaseOpenError('migration-failed', `soulworld: migration failed (${outcome}): ${message}`, error, wrote)
    }
    if (done.phase === 'commit') {
      throw new DatabaseOpenError('commit-failed', `soulworld: the database open's final commit failed (${errorCode(error)}); ${outcome}`, error, wrote)
    }
    throw new DatabaseOpenError('setup-failed', `soulworld: the database open failed before its commit (${done.phase}, ${errorCode(error)}); nothing was committed`, error, wrote)
  }
  try { guard?.close() } catch { /* nothing to do */ }
  return db
}

let savepoints = 0

/**
 * Run `fn` inside one transaction; roll back on any throw. Inside an open transaction (R2-01: the startup steps run in
 * the one {@link openDatabase} holds from the A16 binding) it is a savepoint of that transaction: a failure rolls back
 * only `fn`'s work, and the work commits with the enclosing transaction.
 * @template T
 * @param {DatabaseSync} db - open database.
 * @param {() => T} fn - synchronous work.
 * @returns {T} the value returned by `fn`.
 */
export function transaction(db, fn) {
  if (db.isTransaction) {
    const name = `soulworld_tx_${++savepoints}`
    db.exec(`SAVEPOINT ${name}`)
    try {
      const result = fn()
      db.exec(`RELEASE ${name}`)
      return result
    } catch (error) {
      // A15-b: `fn`'s error is the one thrown; a failed rollback is attached to it. No rollback once the enclosing
      // transaction has ended.
      let rollbackError
      if (db.isTransaction) {
        try { db.exec(`ROLLBACK TO ${name}`); db.exec(`RELEASE ${name}`) } catch (e) { rollbackError = e }
      }
      throw withRollbackFailure(error, rollbackError)
    }
  }
  db.exec('BEGIN IMMEDIATE') // A15-b: a failing BEGIN throws its own error; `fn` does not run and nothing is rolled back
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    let rollbackError
    if (db.isTransaction) { // SQLite may already have ended it
      try { db.exec('ROLLBACK') } catch (e) { rollbackError = e }
    }
    throw withRollbackFailure(error, rollbackError)
  }
}
