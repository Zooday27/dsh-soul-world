import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const KEY_PATTERN = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/
const FORMAT = 'dsh-soulworld-credential-vault'
const VERSION = 1
/** Fixed mask: never derived from the value, so it reveals neither length nor any character. */
export const MASK = '••••••••'
/** A17: after a failed load the next attempt waits 1 s, doubling per consecutive failure, capped at 60 s. */
export const VAULT_RETRY_BASE_MS = 1000
const VAULT_RETRY_MAX_MS = 60_000
/** Reads of a file that keeps changing while it is decrypted, before a call gives up. */
const VAULT_MAX_READS = 5
const UNREADABLE = 'the credential vault could not be decrypted (different user, machine or a damaged file)'

/** A refused or failed vault operation. Messages never contain secret values. */
export class VaultError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'VaultError'
    this.code = code
  }
}

/**
 * @typedef {object} Protector
 * @property {string} kind
 * @property {(data: Buffer) => Promise<Buffer>} protect
 * @property {(data: Buffer) => Promise<Buffer>} unprotect
 */

/**
 * @typedef {object} VaultDocument
 * @property {string} format
 * @property {number} version
 * @property {Record<string, { value: string, updatedAt: string }>} refs
 * @property {Record<string, { record: object, updatedAt: string }>} records
 */

const emptyDocument = () => /** @type {VaultDocument} */ ({ format: FORMAT, version: VERSION, refs: {}, records: {} })

/** @param {string} ref */
export function assertRef(ref) {
  if (typeof ref !== 'string' || !REF_PATTERN.test(ref)) throw new VaultError('bad-ref', 'credential reference must match ^[A-Za-z_][A-Za-z0-9_]*$')
}

/** @param {string} key */
export function assertKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new VaultError('bad-key', 'credential key must be <scope>/<id>, lowercase hyphenated')
}

/**
 * Soul World's own encrypted credential store (SEC-032, D-59, D-60).
 *
 * The whole document (references and records) is one protector-encrypted blob
 * (DPAPI CurrentUser on Windows); there is no plaintext form on disk. Writes are
 * atomic (temp file + rename) and serialized across processes by an exclusive
 * lock file, so the management CLI and a running DSH instance can both write.
 * Readers reload when the file's exact stamp (mtime in ns, size, 64-bit file id)
 * changes, which is how an update or removal made by another process invalidates
 * a running instance's cache. Concurrent readers share one decryption, and every call
 * checks the stamp again after that shared work: what was read before another
 * process's commit is dropped and read again, so a call made after a revocation or a
 * rotation never gets the old value.
 *
 * A failed load (A17) is an error state, not "not configured": every read
 * rejects with its code (`unreadable`, `bad-format`, `read-error`) and no cached
 * value is served. While the file is unchanged, the next read or decryption waits
 * for a backoff (1 s, doubling, at most 60 s); a changed file is tried at once.
 *
 * No method returns a value except {@link resolve} and {@link readRecord}, which
 * exist for the credential seam; nothing here logs.
 */
export class CredentialVault {
  /**
   * @param {{ path: string, protector: Protector, clock?: () => Date, lockWaitMs?: number }} options
   */
  constructor({ path, protector, clock = () => new Date(), lockWaitMs = 10_000 }) {
    this.#path = path
    this.#protector = protector
    this.#clock = clock
    this.#lockWaitMs = lockWaitMs
  }

  #path
  #protector
  #clock
  #lockWaitMs
  /** @type {VaultDocument | undefined} */
  #doc
  /** @type {string | undefined} exact stamp of the loaded file (mtimeNs:size:ino); 'absent' when none */
  #stamp
  /** @type {number | undefined} clock time of the last successful load */
  #loadedAt
  /**
   * The latest load failed (A17); cleared by the next successful load.
   * @type {{ code: string, message: string, stamp: string, failures: number, lastAttempt: number, nextAttempt: number } | undefined}
   */
  #error
  #chain = Promise.resolve()

  get path() { return this.#path }

  /** Exact stamp: BigInt stat fields, so file ids above 2^53 and nanosecond mtimes are never rounded together. */
  #currentStamp() {
    try {
      const s = statSync(this.#path, { bigint: true })
      return `${s.mtimeNs}:${s.size}:${s.ino}`
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return 'absent'
      throw e
    }
  }

  /** The stamp as {@link #load} records it: a failed stat is `stat-error:<code>`. */
  #observe() {
    try { return this.#currentStamp() } catch (e) { return `stat-error:${/** @type {any} */ (e)?.code ?? 'error'}` }
  }

  /** @type {Promise<void> | undefined} */
  #refreshing
  /** @type {((refs: string[], keys: string[]) => void) | undefined} */
  #onChange

  /**
   * Register the single change observer (the DSH adapter uses it to emit
   * `credentials/reference-updated` / `record-updated`). Called with names only.
   * @param {(refs: string[], keys: string[]) => void} fn
   */
  onChange(fn) { this.#onChange = fn }

  /**
   * Load the document if the file changed since the last load (cache invalidation).
   * Concurrent callers share one decryption.
   * @returns {Promise<void>}
   */
  async refresh() { await this.#current() }

  /**
   * The document of the file as it is now, or the error of its load. A shared load may have started before
   * this call, so its result counts only if the file still has that load's stamp afterwards; otherwise the file is
   * read again, at most {@link VAULT_MAX_READS} times.
   * @returns {Promise<VaultDocument>}
   */
  async #current() {
    for (let i = 0; i < VAULT_MAX_READS; i++) {
      this.#refreshing ??= this.#load().finally(() => { this.#refreshing = undefined })
      try { await this.#refreshing } catch (e) { if (!(e instanceof VaultError)) throw e } // recorded in #error with its stamp
      const now = this.#observe()
      if (this.#error !== undefined) {
        if (this.#error.stamp === now) throw new VaultError(this.#error.code, this.#error.message)
      } else if (this.#doc !== undefined && this.#stamp === now) {
        return this.#doc
      }
    }
    throw new VaultError('superseded', 'the credential vault kept changing while it was being read; try again')
  }

  /** @param {VaultDocument | undefined} before @param {VaultDocument} after */
  #emitDiff(before, after) {
    if (before === undefined || this.#onChange === undefined) return
    const diff = (/** @type {Record<string, any>} */ a, /** @type {Record<string, any>} */ b) =>
      [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    const refs = diff(before.refs, after.refs)
    const keys = diff(before.records, after.records)
    if (refs.length + keys.length > 0) {
      try { this.#onChange(refs, keys) } catch { /* observers cannot fail a committed change */ }
    }
  }

  /**
   * Record a failed load (A17) and return the error to throw. Consecutive failures double the wait.
   * @param {string} code @param {string} message @param {string} stamp @param {number} now
   */
  #fail(code, message, stamp, now) {
    const failures = (this.#error?.failures ?? 0) + 1
    const wait = Math.min(VAULT_RETRY_BASE_MS * 2 ** Math.min(failures - 1, 16), VAULT_RETRY_MAX_MS)
    this.#error = { code, message, stamp, failures, lastAttempt: now, nextAttempt: now + wait }
    return new VaultError(code, message)
  }

  /** One load. A result for bytes that were replaced meanwhile is dropped: not published, not recorded as a failure. */
  async #load() {
    const now = this.#clock().getTime()
    /** @type {string} */
    let stamp
    /** @type {any} */
    let statError
    try { stamp = this.#currentStamp() } catch (e) { statError = e; stamp = `stat-error:${/** @type {any} */ (e)?.code ?? 'error'}` }
    const failed = this.#error
    if (failed !== undefined) {
      // Unchanged file before the retry time: the same error again, without reading or decrypting.
      if (stamp === failed.stamp && now < failed.nextAttempt) throw new VaultError(failed.code, failed.message)
    } else if (this.#doc !== undefined && stamp === this.#stamp) {
      return
    }
    if (statError !== undefined) throw this.#fail('read-error', `the credential vault could not be read (${statError?.code ?? 'error'})`, stamp, now)
    const previous = this.#doc
    /** @type {VaultDocument} */
    let next
    if (stamp === 'absent') {
      next = emptyDocument()
    } else {
      let raw
      try { raw = readFileSync(this.#path) } catch (e) {
        throw this.#fail('read-error', `the credential vault could not be read (${/** @type {any} */ (e)?.code ?? 'error'})`, stamp, now)
      }
      let plain
      try {
        plain = await this.#protector.unprotect(raw)
      } catch {
        if (this.#observe() !== stamp) return
        throw this.#fail('unreadable', UNREADABLE, stamp, now)
      }
      if (this.#observe() !== stamp) { plain.fill(0); return }
      let doc
      try { doc = JSON.parse(plain.toString('utf8')) } catch { doc = undefined } finally { plain.fill(0) }
      if (doc?.format !== FORMAT || doc?.version !== VERSION || typeof doc.refs !== 'object' || typeof doc.records !== 'object') {
        throw this.#fail('bad-format', 'the credential vault has an unexpected format', stamp, now)
      }
      next = doc
    }
    this.#doc = next
    this.#error = undefined
    this.#stamp = stamp
    this.#loadedAt = now
    this.#emitDiff(previous, next)
  }

  /**
   * The vault's load state, without values (A17).
   * `missing`: no vault file (not configured); `ok`: loaded; `error`: the latest load failed, so every read
   * rejects with `code` until a later load succeeds; `unloaded`: nothing loaded yet. Times are ISO strings.
   * @returns {{ state: 'unloaded' | 'missing' | 'ok' | 'error', code?: string, failures: number, lastAttemptAt?: string, nextAttemptAt?: string }}
   */
  status() {
    const iso = (/** @type {number | undefined} */ t) => (t === undefined ? undefined : new Date(t).toISOString())
    const e = this.#error
    if (e !== undefined) return { state: 'error', code: e.code, failures: e.failures, lastAttemptAt: iso(e.lastAttempt), nextAttemptAt: iso(e.nextAttempt) }
    if (this.#doc === undefined) return { state: 'unloaded', failures: 0 }
    return { state: this.#stamp === 'absent' ? 'missing' : 'ok', failures: 0, lastAttemptAt: iso(this.#loadedAt) }
  }

  /**
   * Run one read-modify-write under the in-process chain and the cross-process lock.
   * @template T
   * @param {(doc: VaultDocument) => Promise<{ result: T, dirty: boolean }>} op
   * @returns {Promise<T>}
   */
  #mutate(op) {
    const task = this.#chain.then(() => this.#withLock(async () => {
      try { await this.#refreshing } catch { /* a shared load that began earlier; the read below decides */ }
      this.#stamp = undefined // under the lock: always re-read what another process may have written
      const doc = structuredClone(await this.#current())
      const { result, dirty } = await op(doc)
      if (dirty) await this.#persist(doc)
      return result
    }))
    this.#chain = task.then(() => undefined, () => undefined)
    return task
  }

  /** @param {VaultDocument} doc */
  async #persist(doc) {
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 })
    const plain = Buffer.from(JSON.stringify(doc), 'utf8')
    let blob
    try { blob = await this.#protector.protect(plain) } finally { plain.fill(0) }
    const tmp = join(dirname(this.#path), `.vault-${randomUUID()}.tmp`)
    // A21-b1: the new blob is flushed to disk before it replaces the old file, so the rename never
    // publishes a file whose contents are still only in the cache. On any failure the temp file is removed,
    // the old file and the in-memory state stay as they were, and no change is notified.
    // (Durability across a power loss is verified separately, X8.)
    /** @type {number | undefined} */
    let fd
    try {
      fd = openSync(tmp, 'wx', 0o600)
      for (let off = 0; off < blob.length;) off += writeSync(fd, blob, off, blob.length - off)
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      renameSync(tmp, this.#path)
    } catch (e) {
      if (fd !== undefined) { try { closeSync(fd) } catch { /* the write already failed */ } }
      try { rmSync(tmp, { force: true }) } catch { /* reported below */ }
      throw new VaultError('write-failed', `the credential vault could not be written (${/** @type {NodeJS.ErrnoException} */ (e)?.code ?? 'error'}); the stored vault is unchanged`)
    }
    const before = this.#doc
    this.#doc = doc
    // The write is committed; if the new file cannot be stat'ed, the next read reloads it (no stamp).
    try { this.#stamp = this.#currentStamp() } catch { this.#stamp = undefined }
    this.#emitDiff(before, doc)
  }

  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async #withLock(fn) {
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 })
    const lock = `${this.#path}.lock`
    const deadline = Date.now() + this.#lockWaitMs
    for (;;) {
      try {
        closeSync(openSync(lock, 'wx', 0o600))
        break
      } catch (e) {
        if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e
        // A lock older than the wait budget is left from a crashed writer.
        try { if (Date.now() - statSync(lock).mtimeMs > this.#lockWaitMs) { rmSync(lock, { force: true }); continue } } catch { continue }
        if (Date.now() > deadline) throw new VaultError('locked', 'the credential vault is locked by another writer')
        await new Promise(r => setTimeout(r, 25))
      }
    }
    try { return await fn() } finally { rmSync(lock, { force: true }) }
  }

  /**
   * The stored value for a reference, or undefined. For the credential seam only.
   * @param {string} ref
   * @returns {Promise<string | undefined>}
   */
  async resolve(ref) {
    assertRef(ref)
    const v = (await this.#current()).refs[ref]?.value
    return typeof v === 'string' && v.length > 0 ? v : undefined
  }

  /**
   * Describe a reference without revealing its value.
   * @param {string} ref
   * @returns {Promise<{ configured: boolean, updatedAt?: string, masked?: string }>}
   */
  async describe(ref) {
    assertRef(ref)
    const e = (await this.#current()).refs[ref]
    return e === undefined ? { configured: false } : { configured: true, updatedAt: e.updatedAt, masked: MASK }
  }

  /**
   * Store or rotate a reference's value; the previous value is not retained.
   * @param {string} ref @param {string} value
   */
  async set(ref, value) {
    assertRef(ref)
    if (typeof value !== 'string' || value.length === 0) throw new VaultError('empty-value', 'an empty value cannot be stored; use unset')
    if (/[\r\n\0]/.test(value)) throw new VaultError('bad-value', 'a credential value cannot contain line breaks or NUL')
    await this.#mutate(async doc => {
      doc.refs[ref] = { value, updatedAt: this.#clock().toISOString() }
      return { result: undefined, dirty: true }
    })
  }

  /** @param {string} ref @returns {Promise<boolean>} whether something was removed */
  async unset(ref) {
    assertRef(ref)
    return this.#mutate(async doc => {
      if (!(ref in doc.refs)) return { result: false, dirty: false }
      delete doc.refs[ref]
      return { result: true, dirty: true }
    })
  }

  /** @returns {Promise<{ ref: string, updatedAt: string }[]>} names and timestamps only */
  async listRefs() {
    return Object.entries((await this.#current()).refs).map(([ref, e]) => ({ ref, updatedAt: e.updatedAt }))
  }

  /** @param {string} key @returns {Promise<object | undefined>} */
  async readRecord(key) {
    assertKey(key)
    const r = (await this.#current()).records[key]?.record
    return r === undefined ? undefined : structuredClone(r)
  }

  /** @returns {Promise<{ key: string, kind: string }[]>} */
  async listRecords() {
    return Object.entries((await this.#current()).records).map(([key, e]) => ({ key, kind: /** @type {{ kind: string }} */ (e.record).kind }))
  }

  /**
   * Serialized read-decide-replace of one record (the seam's only record write path).
   * @param {string} key
   * @param {(current: object | undefined) => Promise<object | undefined>} mutate
   */
  async modifyRecord(key, mutate) {
    assertKey(key)
    return this.#mutate(async doc => {
      const current = doc.records[key]?.record
      const next = await mutate(current === undefined ? undefined : structuredClone(current))
      if (next === undefined) return { result: current, dirty: false }
      const kind = /** @type {{ kind?: unknown }} */ (next).kind
      if (kind !== 'api-key' && kind !== 'grant') throw new VaultError('bad-record', 'record kind must be api-key or grant')
      doc.records[key] = { record: structuredClone(next), updatedAt: this.#clock().toISOString() }
      return { result: next, dirty: true }
    })
  }

  /** @param {string} key */
  async deleteRecord(key) {
    assertKey(key)
    await this.#mutate(async doc => {
      if (!(key in doc.records)) return { result: undefined, dirty: false }
      delete doc.records[key]
      return { result: undefined, dirty: true }
    })
  }

  /** Whether a vault file exists (without decrypting it). */
  exists() { return existsSync(this.#path) }
}
