import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pageOneFormatSupported, schemaVersion } from './database.js'
import { MIGRATIONS } from './migrations.js'

const MAGIC = Buffer.from('SWBK\u0001', 'latin1')
const IV_LEN = 12
const TAG_LEN = 16
const sha256 = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest('hex')
/** A12-c: the ids `diagnose` accepts. */
const DIAGNOSE_ID = /^[A-Za-z0-9_-]{1,128}$/
/** @param {any} e */
const codeOf = e => (typeof e?.errcode === 'number' ? `SQLITE_${e.errcode}` : typeof e?.code === 'string' ? e.code : e?.name ?? 'UNKNOWN')

/**
 * A14-a: snapshot size limits, checked before the copy is taken out of SQLite.
 * - `runtimeMaxBytes` (2^31-1-33): the sealed file (33 bytes of envelope) stays within the largest whole-buffer read and
 *   single AES-GCM update of the runtime. Above it: `snapshot-over-runtime-limit`.
 * - `budgetBytes` (1 GiB, provisional): a snapshot may use at most a quarter of it (a provisional x4 multiplier over the
 *   about 2 x snapshot the flow holds; not a measured peak). Above it: `snapshot-over-budget`.
 * At 80% of the smaller limit or more, `create` returns `warning: 'snapshot-near-limit'`.
 */
export const DEFAULT_SNAPSHOT_LIMITS = Object.freeze({ runtimeMaxBytes: 2 ** 31 - 1 - 33, budgetBytes: 2 ** 30 })

/**
 * AB-01: the backup coordinators of this process, one per data folder (by its real path). The backup and key
 * folders derive from the data folder, so every BackupService on it shares one coordinator: the epoch a purge
 * increments, the pending jobs whose keys and plaintext a purge zeroes, and the database the folder is bound to (the
 * database of the first service on it). Scope: one process. Exclusion across processes is not provided (owner exception
 * 2026-12-15: deferred to the AA-2 lifecycle ledger; backup jobs stay disabled until then).
 * @type {Map<string, { epoch: number, binding: string, pending: Set<{ buffers: Buffer[] }> }>}
 */
const COORDINATORS = new Map()

/** AB-01: a path's identity in this process: its real path (case-folded on Windows), or the resolved path if absent. @param {string} p */
function canonicalPath(p) {
  let real
  try { real = realpathSync.native(p) } catch { real = resolve(p) }
  return process.platform === 'win32' ? real.toLowerCase() : real
}

/** AB-01: connections to in-memory or temporary databases, each its own database. @type {WeakMap<object, string>} */
const UNNAMED = new WeakMap()

/** AB-01: the database a connection has open: the real path of its main file; an unnamed database is its own. @param {DatabaseSync} db */
function databaseKey(db) {
  const main = /** @type {{ file?: unknown } | undefined} */ (db.prepare('PRAGMA database_list').all().find(r => r.name === 'main'))
  if (typeof main?.file === 'string' && main.file !== '') return `file:${canonicalPath(main.file)}`
  let key = UNNAMED.get(db)
  if (key === undefined) {
    key = `unnamed:${randomUUID()}`
    UNNAMED.set(db, key)
  }
  return key
}

/** A refused or failed backup operation. */
export class BackupError extends Error {
  /** @param {string} code @param {string} message @param {{ cause?: unknown }} [options] - AB-06: the underlying error. */
  constructor(code, message, options) {
    super(message, options)
    this.name = 'BackupError'
    this.code = code
  }
}

/**
 * @typedef {object} KeyProtector
 * @property {string} kind
 * @property {(data: Buffer) => Promise<Buffer>} protect
 * @property {(data: Buffer) => Promise<Buffer>} unprotect
 */

/**
 * AB-06: the primary error, with the failure to remove a file this operation created attached (non-enumerable
 * `cleanupError`; several are kept together; an AggregateError for a primitive or frozen error), so neither is lost.
 * @param {unknown} error @param {unknown} cleanupError
 */
function withCleanupFailure(error, cleanupError) {
  if (error !== null && typeof error === 'object' && Object.isExtensible(error)) {
    const prior = /** @type {any} */ (error).cleanupError
    Object.defineProperty(error, 'cleanupError', { value: prior === undefined ? cleanupError : new AggregateError([prior, cleanupError]), configurable: true, writable: true })
    return error
  }
  return new AggregateError([error, cleanupError], 'an operation failed, and removing a file it had created failed too')
}

/** AB-06: remove `path`, which this operation created, after `error`; returns the error to throw. @param {string} path @param {unknown} error */
function removeOwned(path, error) {
  try {
    rmSync(path, { force: true })
  } catch (cleanupError) {
    return withCleanupFailure(error, cleanupError)
  }
  return error
}

/**
 * A21-b2: create `path` exclusively, write all of `data`, flush it to disk and close it; on failure it is closed
 * and removed. AB-06: a path the exclusive open could not create (it exists) is not this operation's and is never
 * removed; a failed removal is attached to the error ({@link withCleanupFailure}).
 * @param {string} path @param {Buffer} data
 */
function writeNewFile(path, data) {
  const fd = openSync(path, 'wx', 0o600)
  /** @type {number | undefined} */
  let open = fd
  try {
    for (let offset = 0; offset < data.length;) offset += writeSync(fd, data, offset, data.length - offset)
    fsyncSync(fd)
    open = undefined
    closeSync(fd)
  } catch (error) {
    if (open !== undefined) try { closeSync(open) } catch { /* the primary error is reported */ }
    throw removeOwned(path, error)
  }
}

/**
 * Write a file via a temporary sibling and rename, so readers never see a partial file. A21-b2: the sibling is
 * created exclusively and flushed before the rename, and removed if anything fails. The rename is not flushed (Node.js
 * cannot flush a directory on Windows; X8).
 * @param {string} path @param {Buffer} data
 */
function atomicWrite(path, data) {
  const tmp = `${path}.${randomUUID()}.tmp`
  writeNewFile(tmp, data)
  try {
    renameSync(tmp, path)
  } catch (error) {
    throw removeOwned(tmp, error)
  }
}

/**
 * A13 P3: publish `data` at `target` without replacing anything there. A temporary sibling is written and flushed,
 * hard-linked to the target and removed. AB-06, the outcomes:
 * - before the link: `target-exists` (a file is there; it is left untouched) or `publish-failed` (a file system without
 *   hard links fails here, not silently), each with the underlying error as `cause`; the sibling this operation created
 *   is removed (if that fails too, `cleanupError` says so and the sibling remains). An existing file at the sibling's
 *   name is not this operation's: it is never removed;
 * - after the link the target is published. If removing the plaintext sibling then fails: `published-cleanup-failed`,
 *   with `published: true` and `sibling` (its path), never a failed restore. Nothing is retried.
 * A process killed in between can leave the sibling (R-A21c-1).
 * @param {string} target @param {Buffer} data
 */
function publishNew(target, data) {
  const sibling = `${target}.${randomUUID()}.tmp`
  try {
    writeNewFile(sibling, data)
  } catch (error) {
    throw new BackupError('publish-failed', `the restored database could not be written beside its target (${codeOf(error)}); nothing was published`, { cause: error })
  }
  try {
    linkSync(sibling, target)
  } catch (error) {
    const failure = /** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST'
      ? new BackupError('target-exists', 'refusing to overwrite an existing file', { cause: error })
      : new BackupError('publish-failed', `the restored database could not be published (${codeOf(error)}); nothing was published`, { cause: error })
    throw removeOwned(sibling, failure)
  }
  try {
    rmSync(sibling, { force: true })
  } catch (error) {
    throw Object.assign(new BackupError('published-cleanup-failed', `the restored database was published at its target, but the plaintext copy written beside it could not be removed (${codeOf(error)}); remove it by hand`, { cause: error }), { published: true, sibling })
  }
}

/**
 * Encrypted, per-backup-key database backups (SEC-004, SEC-005, SEC-027, D-38).
 *
 * Each backup is a `VACUUM INTO` copy encrypted with AES-256-GCM under its own
 * random key; the backup id is bound as additional authenticated data. The key
 * is wrapped by a platform protector (DPAPI on Windows) and stored outside the
 * database and outside the backup, so destroying it makes that backup
 * unreadable wherever copies of the file live (crypto-shredding).
 *
 * A21-c: no plaintext file is written to make or check a backup: the copy is made into a named in-memory
 * database and checked deserialized in memory. The only plaintext file is the sibling `restoreTo` publishes from, next
 * to its target. `<dataDir>/backup-tmp` is still emptied on construction, for leftovers of earlier code (D-17).
 * AB-01: one coordinator per data folder in this process (see COORDINATORS). A purge (`purgeForDeletion`,
 * through any service on the folder) cancels every pending `create`, `exportCopy`, `restoreTo` and `verify` of that
 * folder: each job checks right after every protector wait, before it uses a key or writes, and between that check and
 * its last write or insert nothing awaits; no file is written before the last wait. A cancelled job rejects with
 * `cancelled-by-deletion` and leaves nothing; the keys and plaintext of pending jobs are zeroed when the purge runs.
 * The first service on a folder binds it to its database; a service on the same folder with another database is a
 * detached reader: it lists, verifies and diagnoses, and every method that writes is refused (`detached-reader`)
 * before it writes; its construction creates and removes nothing. Exclusion across processes is not provided.
 */
export class BackupService {
  /**
   * @param {{ db: DatabaseSync, dataDir: string, protector: KeyProtector, clock?: () => Date, newId?: () => string,
   *   limits?: Partial<typeof DEFAULT_SNAPSHOT_LIMITS>, supportedVersion?: number }} options - `limits`: A14-a snapshot
   *   limits; `supportedVersion` (A12-c): the newest schema version a backup may hold (default MIGRATIONS.length; a
   *   larger value only in fixture contexts).
   */
  constructor({ db, dataDir, protector, clock = () => new Date(), newId = randomUUID, limits, supportedVersion = MIGRATIONS.length }) {
    this.#db = db
    this.#protector = protector
    this.#clock = clock
    this.#newId = newId
    this.#limits = { ...DEFAULT_SNAPSHOT_LIMITS, ...(limits ?? {}) }
    this.#supportedVersion = supportedVersion
    this.#dir = join(dataDir, 'backups')
    this.#keyDir = join(dataDir, 'backup-keys')
    this.#tmpDir = join(dataDir, 'backup-tmp')
    // AB-01: the coordinator of this data folder; the first service binds the folder to its database.
    mkdirSync(dataDir, { recursive: true, mode: 0o700 }) // nothing to create when the folder exists (always, for a reader)
    const folder = canonicalPath(dataDir)
    const database = databaseKey(db)
    let coordinator = COORDINATORS.get(folder)
    if (coordinator === undefined) {
      coordinator = { epoch: 0, binding: database, pending: new Set() }
      COORDINATORS.set(folder, coordinator)
    }
    this.#coordinator = coordinator
    this.#owner = coordinator.binding === database
    if (!this.#owner) return // a detached reader: the backup folders and the scratch folder belong to the owner (D-17)
    for (const d of [this.#dir, this.#keyDir]) mkdirSync(d, { recursive: true, mode: 0o700 })
    rmSync(this.#tmpDir, { recursive: true, force: true })
    mkdirSync(this.#tmpDir, { recursive: true, mode: 0o700 })
  }

  #db
  #protector
  #clock
  #newId
  #limits
  #supportedVersion
  #dir
  #keyDir
  #tmpDir
  /** AB-01: the coordinator of this data folder (shared epoch and pending jobs). @type {{ epoch: number, binding: string, pending: Set<{ buffers: Buffer[] }> }} */
  #coordinator
  /** AB-01: whether this service is bound to the folder (it may write) or a detached reader. */
  #owner

  /** @param {string} id */
  #keyPath(id) { return join(this.#keyDir, `${id}.key`) }
  /** @param {string} id */
  #filePath(id) { return join(this.#dir, `${id}.swbk`) }

  /** A21-c, AB-01: a purge ran since `epoch` on this folder: the job stops. @param {number} epoch */
  #ensureNotPurged(epoch) {
    if (this.#coordinator.epoch !== epoch) throw new BackupError('cancelled-by-deletion', 'a deletion purge ran while this backup job was waiting; the job stopped and left nothing')
  }

  /** AB-01: only the service bound to this data folder writes; a detached reader is refused before it writes. */
  #mustOwn() {
    if (!this.#owner) throw new BackupError('detached-reader', 'this data folder is bound to another database in this process; this backup service can only read')
  }

  /** AB-01: a pending job of this folder; a purge zeroes its buffers. @param {...Buffer} buffers */
  #begin(...buffers) {
    const job = { buffers }
    this.#coordinator.pending.add(job)
    return job
  }

  /** AB-01: the job ended: it is no longer pending and its buffers are zeroed. @param {{ buffers: Buffer[] }} job */
  #end(job) {
    this.#coordinator.pending.delete(job)
    for (const b of job.buffers) b.fill(0)
  }

  /**
   * Encrypt plaintext database bytes under a fresh key and wrap the key with the protector. AB-01: nothing is
   * written here; the raw key is registered with the job (a purge zeroes it), and after the protector the job stops if
   * a purge ran since `epoch`.
   * @param {string} id @param {Buffer} plain @param {number} epoch @param {{ buffers: Buffer[] }} job
   * @returns {Promise<{ sealed: Buffer, wrapped: Buffer }>}
   */
  async #seal(id, plain, epoch, job) {
    const key = randomBytes(32)
    job.buffers.push(key)
    try {
      const iv = randomBytes(IV_LEN)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(id, 'utf8'))
      const body = Buffer.concat([cipher.update(plain), cipher.final()])
      const sealed = Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
      const wrapped = await this.#protector.protect(key)
      this.#ensureNotPurged(epoch)
      return { sealed, wrapped }
    } finally {
      key.fill(0)
    }
  }

  /**
   * Decrypt a sealed backup. AB-01: when the protector returns the key, the job stops before using it if a purge
   * ran since `epoch` (the key is zeroed); the plaintext is registered with the job, which zeroes it when it ends.
   * @param {string} id @param {Buffer} sealed @param {number} epoch @param {{ buffers: Buffer[] }} job
   * @returns {Promise<Buffer>}
   */
  async #open(id, sealed, epoch, job) {
    if (sealed.length < MAGIC.length + IV_LEN + TAG_LEN || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new BackupError('bad-format', `backup ${id} is not a Soul World backup`)
    }
    // A12-c: a missing key file is `key-missing`; `key-destroyed` is the catalogue's key_state.
    if (!existsSync(this.#keyPath(id))) throw new BackupError('key-missing', `the key file for backup ${id} is missing`)
    const key = await this.#protector.unprotect(readFileSync(this.#keyPath(id)))
    let plain
    try {
      this.#ensureNotPurged(epoch)
      const iv = sealed.subarray(MAGIC.length, MAGIC.length + IV_LEN)
      const tag = sealed.subarray(MAGIC.length + IV_LEN, MAGIC.length + IV_LEN + TAG_LEN)
      try {
        const d = createDecipheriv('aes-256-gcm', key, iv)
        d.setAAD(Buffer.from(id, 'utf8'))
        d.setAuthTag(tag)
        plain = Buffer.concat([d.update(sealed.subarray(MAGIC.length + IV_LEN + TAG_LEN)), d.final()])
      } catch {
        throw new BackupError('auth-failed', `backup ${id} failed authentication (modified, truncated or wrong key)`)
      }
    } finally {
      key.fill(0)
    }
    job.buffers.push(plain)
    return plain
  }

  /**
   * Inspect plaintext database bytes in memory (A21-c: deserialized, no file is written). The header bytes of a WAL-mode
   * image are read as rollback mode, as the A16 check does, and restored at once; the bytes are otherwise not changed.
   * A13: `foreign_key_check` runs apart from `integrity_check`. Bytes SQLite cannot read are an integrity failure
   * (`unreadable`) with no version.
   * @param {Buffer} plain
   * @returns {{ integrity: string[], foreignKeyViolations: number, schemaVersion: number | undefined }}
   */
  #inspect(plain) {
    // G-AB02: the format gate of the admission: header bytes 18 and 19 must be 1 or 2 (rollback or WAL).
    if (!pageOneFormatSupported(plain)) return { integrity: ['unconfirmed (main-format-version)'], foreignKeyViolations: 0, schemaVersion: undefined }
    const db = new DatabaseSync(':memory:')
    const walHeader = plain.length >= 100 && plain[18] === 2 && plain[19] === 2
    try {
      try {
        if (walHeader) { plain[18] = 1; plain[19] = 1 }
        db.deserialize(plain)
      } finally {
        if (walHeader) { plain[18] = 2; plain[19] = 2 }
      }
      db.exec('PRAGMA temp_store = MEMORY')
      return {
        integrity: db.prepare('PRAGMA integrity_check').all().map(r => String(Object.values(r)[0])),
        foreignKeyViolations: db.prepare('PRAGMA foreign_key_check').all().length,
        schemaVersion: schemaVersion(db),
      }
    } catch (error) {
      return { integrity: [`unreadable (${codeOf(error)})`], foreignKeyViolations: 0, schemaVersion: undefined }
    } finally {
      db.close()
    }
  }

  /**
   * A21-c, A14-a: the live database copied with VACUUM INTO into a named in-memory database (memdb VFS) that a
   * holder connection keeps open. Its size (page_count x page_size) is checked before the bytes are copied out with
   * serialize(). No plaintext file is written; the in-memory database is freed when the holder closes, also on refusal.
   * @returns {{ plain: Buffer, warning?: 'snapshot-near-limit' }}
   */
  #snapshot() {
    const uri = `file:/swbk-${randomUUID()}?vfs=memdb`
    const holder = new DatabaseSync(uri)
    try {
      this.#db.exec(`VACUUM INTO '${uri}'`)
      const pages = /** @type {{ page_count: number }} */ (holder.prepare('PRAGMA page_count').get()).page_count
      const pageSize = /** @type {{ page_size: number }} */ (holder.prepare('PRAGMA page_size').get()).page_size
      const bytes = pages * pageSize
      const { runtimeMaxBytes, budgetBytes } = this.#limits
      if (bytes > runtimeMaxBytes) {
        throw Object.assign(new BackupError('snapshot-over-runtime-limit', `the database copy is ${bytes} bytes, over the ${runtimeMaxBytes} bytes a backup can hold; backup refused`), { bytes, limit: runtimeMaxBytes })
      }
      const budgetMax = Math.floor(budgetBytes / 4)
      if (bytes > budgetMax) {
        throw Object.assign(new BackupError('snapshot-over-budget', `the database copy is ${bytes} bytes, over a quarter of the ${budgetBytes} byte memory budget; backup refused`), { bytes, limit: budgetMax })
      }
      const image = holder.serialize()
      const plain = Buffer.from(image.buffer, image.byteOffset, image.byteLength)
      return bytes >= 0.8 * Math.min(runtimeMaxBytes, budgetMax) ? { plain, warning: 'snapshot-near-limit' } : { plain }
    } finally {
      holder.close()
    }
  }

  /**
   * Create a managed encrypted backup of the live database.
   * @returns {Promise<{ id: string, location: string, plainSha256: string, warning?: 'snapshot-near-limit' }>}
   */
  async create() {
    this.#mustOwn()
    const epoch = this.#coordinator.epoch
    const id = this.#newId()
    const { plain, warning } = this.#snapshot()
    const job = this.#begin(plain)
    try {
      const info = this.#inspect(plain)
      if (!(info.integrity.length === 1 && info.integrity[0] === 'ok')) throw new BackupError('source-corrupt', 'the live database failed integrity_check; backup refused')
      const plainSha256 = sha256(plain)
      const { sealed, wrapped } = await this.#seal(id, plain, epoch, job)
      // AB-01: nothing was written before this last wait; from this check to the insert nothing awaits.
      this.#ensureNotPurged(epoch)
      const keyPath = this.#keyPath(id)
      const location = this.#filePath(id)
      /** @type {string[]} */
      const written = []
      try {
        atomicWrite(keyPath, wrapped)
        written.push(keyPath)
        atomicWrite(location, sealed)
        written.push(location)
        this.#db.prepare(`INSERT INTO backups (id, created_at, location, managed, schema_version, plain_sha256, cipher_sha256, key_state, status)
          VALUES (?, ?, ?, 1, ?, ?, ?, 'active', 'present')`).run(id, this.#clock().toISOString(), location, /** @type {number} */ (info.schemaVersion), plainSha256, sha256(sealed))
      } catch (error) {
        let failure = error
        for (const path of written) failure = removeOwned(path, failure)
        throw failure
      }
      return { id, location, plainSha256, ...(warning === undefined ? {} : { warning }) }
    } finally {
      this.#end(job)
    }
  }

  /**
   * Copy a backup to a user-controlled location under its own new key (SEC-027).
   * The copy is catalogued as unmanaged: the system cannot delete it later.
   * E-01 (not fixed): a file created at the destination while the job waits on the protector is replaced by the
   * final rename.
   * @param {string} id @param {string} destination - target file path (must not exist).
   */
  async exportCopy(id, destination) {
    this.#mustOwn()
    if (existsSync(destination)) throw new BackupError('target-exists', 'refusing to overwrite an existing file')
    const epoch = this.#coordinator.epoch
    const row = this.#row(id)
    if (row.key_state !== 'active') throw new BackupError('key-destroyed', `the key for backup ${id} was destroyed`)
    const job = this.#begin()
    try {
      // AB-01: two waits, each followed by the purge check: the source key (in #open) and the copy's key (in #seal).
      const plain = await this.#open(id, readFileSync(/** @type {string} */ (row.location)), epoch, job)
      const copyId = this.#newId()
      const { sealed, wrapped } = await this.#seal(copyId, plain, epoch, job)
      this.#ensureNotPurged(epoch)
      const keyPath = this.#keyPath(copyId)
      /** @type {string[]} */
      const written = []
      try {
        atomicWrite(keyPath, wrapped)
        written.push(keyPath)
        atomicWrite(destination, sealed) // E-01 (not fixed): a file created at the destination meanwhile is replaced
        written.push(destination)
        this.#db.prepare(`INSERT INTO backups (id, created_at, location, managed, schema_version, plain_sha256, cipher_sha256, key_state, status)
          VALUES (?, ?, ?, 0, ?, ?, ?, 'active', 'present')`).run(copyId, this.#clock().toISOString(), destination, row.schema_version, row.plain_sha256, sha256(sealed))
      } catch (error) {
        let failure = error
        for (const path of written) failure = removeOwned(path, failure)
        throw failure
      }
      return { id: copyId, location: destination }
    } finally {
      this.#end(job)
    }
  }

  /** @param {string} id */
  #row(id) {
    const row = this.#db.prepare('SELECT * FROM backups WHERE id = ?').get(id)
    if (row === undefined) throw new BackupError('unknown-backup', `no backup ${id}`)
    return row
  }

  /**
   * The checks of `verify`, in order (A12-c), on one read of the file and one decryption (A13 P1). Returns the plaintext
   * once decrypted (registered with the job, which zeroes it) and the hash of the bytes read. AB-01: a cancellation is
   * thrown, never reported as a failure.
   * @param {string} id @param {Record<string, any>} row @param {number} epoch @param {{ buffers: Buffer[] }} job
   * @returns {Promise<{ failures: string[], plain?: Buffer, sourceSha256?: string }>}
   */
  async #check(id, row, epoch, job) {
    if (row.key_state !== 'active') return { failures: ['key-destroyed'] }
    if (!existsSync(row.location)) return { failures: ['file-missing'] }
    const sealed = readFileSync(row.location)
    const sourceSha256 = sha256(sealed)
    const failures = []
    if (sourceSha256 !== row.cipher_sha256) failures.push('cipher-hash-mismatch')
    let plain
    try {
      plain = await this.#open(id, sealed, epoch, job)
    } catch (e) {
      if (e instanceof BackupError && e.code === 'cancelled-by-deletion') throw e // AB-01: a cancellation is no check result
      return { failures: [...failures, /** @type {BackupError} */ (e).code ?? 'decrypt-failed'] }
    }
    if (sha256(plain) !== row.plain_sha256) failures.push('plain-hash-mismatch')
    const info = this.#inspect(plain)
    if (!(info.integrity.length === 1 && info.integrity[0] === 'ok')) failures.push('integrity-check-failed')
    if (info.foreignKeyViolations > 0) failures.push('foreign-key-violations')
    if (info.schemaVersion !== undefined) {
      if (!(info.schemaVersion >= 1 && info.schemaVersion <= this.#supportedVersion)) failures.push('unsupported-version')
      if (info.schemaVersion !== row.schema_version) failures.push('schema-version-mismatch')
    }
    return { failures, plain, sourceSha256 }
  }

  /** AB-01: why a catalogued backup cannot be used now (`key-destroyed`, `key-missing`), or undefined. @param {string} id */
  #unusableNow(id) {
    const now = /** @type {{ key_state?: string, status?: string } | undefined} */ (this.#db.prepare('SELECT key_state, status FROM backups WHERE id = ?').get(id))
    if (now?.key_state !== 'active' || now?.status !== 'present') return 'key-destroyed'
    if (!existsSync(this.#keyPath(id))) return 'key-missing'
    return undefined
  }

  /**
   * Verify a backup end to end. A12-c: in this order, with no fallback: key_state active (`key-destroyed`), file
   * present (`file-missing`), ciphertext hash, authenticated decryption (`key-missing` for an active backup whose key file
   * is gone; `bad-format`; `auth-failed`), plaintext hash, `integrity_check`, `foreign_key_check` (A13), a supported schema
   * version (1..supportedVersion: `unsupported-version`) and the version recorded for the backup. In memory only (A21-c).
   * AB-01: the result is current when it is returned. A purge of this folder during the wait cancels the check
   * (`cancelled-by-deletion`, rejected); a success is reported only if the backup is still active, present and keyed
   * (otherwise `key-destroyed` or `key-missing`). A verification is never permission to restore.
   * @param {string} id
   * @returns {Promise<{ ok: boolean, failures: string[] }>}
   */
  async verify(id) {
    const epoch = this.#coordinator.epoch
    const row = this.#row(id)
    const job = this.#begin()
    try {
      const { failures } = await this.#check(id, row, epoch, job)
      this.#ensureNotPurged(epoch)
      if (failures.length === 0) {
        const unusable = this.#unusableNow(id)
        if (unusable !== undefined) failures.push(unusable)
      }
      return { ok: failures.length === 0, failures }
    } finally {
      this.#end(job)
    }
  }

  /**
   * Restore a verified backup to a new database file (never over an existing file).
   * Swapping it in as the live database is an offline operator step (stop, replace, start).
   * A13 policy (i): P1, the bytes published are exactly the plaintext that passed every check in this call (one read,
   * one decryption). P2, at the final observation after all checks and right before publication, the source file is read
   * again and must hash as the bytes checked (`source-replaced`), and the catalogue row must still be active and present
   * and its key file must exist (`key-destroyed`; the key's existence, not its contents). P3, publication never replaces a
   * file ({@link publishNew}). A change after the final observation is not seen; it cannot change the bytes published.
   * AB-01: a purge of this folder cancels the restore before the key is used; only the bound service restores.
   * @param {string} id @param {string} targetPath
   */
  async restoreTo(id, targetPath) {
    this.#mustOwn()
    if (existsSync(targetPath)) throw new BackupError('target-exists', 'refusing to overwrite an existing file')
    const epoch = this.#coordinator.epoch
    const row = this.#row(id)
    const job = this.#begin()
    try {
      const { failures, plain, sourceSha256 } = await this.#check(id, row, epoch, job)
      this.#ensureNotPurged(epoch)
      if (failures.length > 0 || plain === undefined) throw new BackupError('verify-failed', `backup ${id} failed verification: ${failures.join(', ')}`)
      let now
      try { now = readFileSync(/** @type {string} */ (row.location)) } catch { now = undefined }
      if (now === undefined || sha256(now) !== sourceSha256) throw new BackupError('source-replaced', `backup ${id} was replaced or removed while it was being restored; nothing was written`)
      const current = this.#db.prepare('SELECT key_state, status FROM backups WHERE id = ?').get(id)
      if (current?.key_state !== 'active' || current?.status !== 'present' || !existsSync(this.#keyPath(id))) {
        throw new BackupError('key-destroyed', `the key for backup ${id} was destroyed while it was being restored; nothing was written`)
      }
      publishNew(targetPath, plain)
      return { id, targetPath, schemaVersion: /** @type {number} */ (row.schema_version) }
    } finally {
      this.#end(job)
    }
  }

  /**
   * A12-c, restricted R-a, narrowed (AB-02): classify a backup id by the catalogue alone. A managed row is
   * `catalogued` (use verify; there is no fallback); an export row is `out-of-scope`; an id without a row is
   * `ambiguous-origin`, also for a once-valid original: without its row nothing proves a managed origin (an export copy
   * has the same envelope and a locally stored key), so no backup file, key or folder is looked up, no protector is
   * called and nothing is decrypted or written. A catalogue that cannot be read fails closed (`catalogue-unavailable`).
   * `restorable` is always false. This supersedes the row-less diagnosis of AB (6a6cac21), which is withdrawn.
   * @param {string} id
   * @returns {Promise<{ id: string, result: 'invalid-id' | 'catalogued' | 'out-of-scope' | 'ambiguous-origin', restorable: false }>}
   */
  async diagnose(id) {
    const out = (/** @type {'invalid-id' | 'catalogued' | 'out-of-scope' | 'ambiguous-origin'} */ result) => ({ id, result, restorable: /** @type {const} */ (false) })
    if (typeof id !== 'string' || !DIAGNOSE_ID.test(id)) return out('invalid-id')
    let row
    try {
      row = /** @type {{ managed: number } | undefined} */ (this.#db.prepare('SELECT managed FROM backups WHERE id = ?').get(id))
    } catch (error) {
      throw new BackupError('catalogue-unavailable', `the backup catalogue could not be read (${codeOf(error)}); nothing was classified`)
    }
    if (row === undefined) return out('ambiguous-origin')
    return out(row.managed === 1 ? 'catalogued' : 'out-of-scope')
  }

  /** @returns {object[]} catalogue rows, oldest first. */
  list() {
    return this.#db.prepare('SELECT * FROM backups ORDER BY created_at, rowid').all()
  }

  /**
   * Destroy a backup's key; the ciphertext becomes unreadable everywhere (SEC-027).
   * @param {string} id
   */
  destroyKey(id) {
    this.#mustOwn()
    this.#row(id)
    rmSync(this.#keyPath(id), { force: true })
    this.#db.prepare("UPDATE backups SET key_state = 'destroyed' WHERE id = ?").run(id)
  }

  /**
   * The backup half of "delete all data" and credential purge (D-38, SEC-007, SEC-022, SEC-026):
   * managed backups are deleted with their keys; unmanaged copies have their keys destroyed
   * and are listed as pending user deletion. Status is `partial` while any are pending.
   * A21-c, AB-01: a purge also cancels every backup job of this data folder pending at that moment, through any
   * service on it, and zeroes their keys and plaintext (see the class); what it deletes and reports is unchanged.
   * @returns {{ status: 'complete' | 'partial', deleted: string[], pendingUserDeletion: { id: string, location: string }[] }}
   */
  purgeForDeletion() {
    this.#mustOwn()
    const coordinator = this.#coordinator
    coordinator.epoch++
    for (const job of coordinator.pending) for (const b of job.buffers) b.fill(0)
    const deleted = []
    for (const row of this.#db.prepare("SELECT id, location, managed FROM backups WHERE status = 'present'").all()) {
      const id = /** @type {string} */ (row.id)
      this.destroyKey(id)
      if (row.managed === 1) {
        rmSync(/** @type {string} */ (row.location), { force: true })
        this.#db.prepare("UPDATE backups SET status = 'deleted' WHERE id = ?").run(id)
        deleted.push(id)
      } else {
        this.#db.prepare("UPDATE backups SET status = 'pending_user_deletion' WHERE id = ?").run(id)
      }
    }
    const pendingUserDeletion = this.pendingUserDeletion()
    return { status: pendingUserDeletion.length > 0 ? 'partial' : 'complete', deleted, pendingUserDeletion }
  }

  /** @returns {{ id: string, location: string }[]} */
  pendingUserDeletion() {
    return this.#db.prepare("SELECT id, location FROM backups WHERE status = 'pending_user_deletion' ORDER BY created_at, rowid").all()
      .map(r => ({ id: /** @type {string} */ (r.id), location: /** @type {string} */ (r.location) }))
  }

  /**
   * Record that the user deleted an offline copy. Refused if the file is still visible at its location.
   * @param {string} id
   */
  confirmUserDeleted(id) {
    this.#mustOwn()
    const row = this.#row(id)
    if (row.status !== 'pending_user_deletion') throw new BackupError('not-pending', `backup ${id} is ${row.status}`)
    if (existsSync(/** @type {string} */ (row.location))) throw new BackupError('still-present', 'the offline copy is still at its recorded location')
    this.#db.prepare("UPDATE backups SET status = 'deleted' WHERE id = ?").run(id)
  }

  /**
   * Check that the catalogue, the backup files and the key files agree with the deletion rules.
   * @returns {{ ok: boolean, issues: { id: string, problem: string }[] }}
   */
  checkConsistency() {
    /** @type {{ id: string, problem: string }[]} */
    const issues = []
    const rows = this.list()
    const ids = new Set(rows.map(r => /** @type {string} */ (r.id)))
    for (const r of rows) {
      const id = /** @type {string} */ (r.id)
      const fileThere = existsSync(/** @type {string} */ (r.location))
      const keyThere = existsSync(this.#keyPath(id))
      if (r.key_state === 'active' && !keyThere) issues.push({ id, problem: 'active-key-missing' })
      if (r.key_state === 'destroyed' && keyThere) issues.push({ id, problem: 'destroyed-key-still-present' })
      if (r.status === 'present' && r.key_state !== 'active') issues.push({ id, problem: 'present-without-key' })
      if (r.status !== 'present' && r.key_state !== 'destroyed') issues.push({ id, problem: 'removed-but-key-active' })
      if (r.managed === 1 && r.status === 'present' && !fileThere) issues.push({ id, problem: 'managed-file-missing' })
      if (r.managed === 1 && r.status === 'deleted' && fileThere) issues.push({ id, problem: 'deleted-file-still-present' })
      if (r.managed === 1 && r.status === 'pending_user_deletion') issues.push({ id, problem: 'managed-backup-pending-user' })
    }
    for (const f of readdirSync(this.#dir)) {
      if (f.endsWith('.swbk') && !ids.has(f.slice(0, -5))) issues.push({ id: f.slice(0, -5), problem: 'uncatalogued-backup-file' })
    }
    for (const f of readdirSync(this.#keyDir)) {
      if (f.endsWith('.key') && !ids.has(f.slice(0, -4))) issues.push({ id: f.slice(0, -4), problem: 'uncatalogued-key-file' })
    }
    return { ok: issues.length === 0, issues }
  }
}
