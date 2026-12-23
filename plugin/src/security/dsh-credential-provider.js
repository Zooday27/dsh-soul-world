import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CredentialVault, MASK, VAULT_RETRY_BASE_MS } from './vault.js'
import { platformProtector } from './protector.js'

/**
 * DSH `ctx.credentials` provider backed by the Soul World credential vault (SEC-032).
 *
 * Mounted in place of `@deepseek-ai/dsh-credentials-local` in the soulworld
 * profile's `credentials` row. Differences from the local provider, on purpose:
 * - the only source is the encrypted vault: no process-environment, project
 *   `.env` or `$DSH_HOME/.env` fallback, so no plaintext file can supply a key;
 * - `describe` returns a fixed mask, never characters of the value;
 * - nothing here logs values or includes them in errors;
 * - a vault that cannot be loaded is an error (A17): `resolve` and `describe`
 *   reject with the vault's code instead of answering "not configured", and no
 *   earlier value is served. A missing vault is still "not configured".
 *
 * The abstract base class must be the host's own copy (service identity), so it
 * is resolved from the running DSH CLI rather than bundled.
 */
const hostRequire = createRequire(process.env.SOULWORLD_DSH_ENTRY ?? process.argv[1])
const seam = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-credentials')).href)
const { CredentialProvider, parseCredentialKey } = seam
const Service = Object.getPrototypeOf(CredentialProvider)

/** Default vault location for a DSH home. */
export function defaultVaultPath(dshHome = process.env.DSH_HOME) {
  if (!dshHome) throw new Error('soulworld-credentials: DSH_HOME is not set and no vaultPath was configured')
  return join(dshHome, 'soulworld', 'secrets', 'credentials.vault')
}

export default class SoulWorldCredentialProvider extends CredentialProvider {
  /**
   * @param {any} ctx - Cordis context.
   * @param {{ vaultPath?: string, pollMs?: number }} [config]
   */
  constructor(ctx, config = {}) {
    super(ctx)
    this.vault = new CredentialVault({ path: config.vaultPath ?? defaultVaultPath(), protector: platformProtector('credential-vault') })
    this.pollMs = config.pollMs ?? 2000
    this.vault.onChange((refs, keys) => {
      for (const r of refs) this.notifyUpdated(r)
      for (const k of keys) this.notifyRecordUpdated(k)
    })
    // DSH calls a service through a tracing proxy, so `this` in a method is not this instance and a
    // private (#) member throws. The two helpers below are closures for that reason.
    /** @type {string | undefined} the last vault state reported (`ok`, `missing`, `error:<code>`) */
    let reported
    /** Log vault state transitions with `ctx.logger.warn`: state names and error codes only, never values. */
    this.track = () => {
      const s = this.vault.status()
      if (s.state === 'unloaded') return
      const now = s.state === 'error' ? `error:${s.code}` : s.state
      const before = reported
      if (now === before) return
      reported = now
      if (before === undefined && s.state !== 'error') return // the state found at start is not a transition
      try { this.ctx.logger.warn('soulworld-credentials: vault state %s -> %s', before ?? 'unloaded', now) } catch { /* logging cannot fail a call */ }
    }
    /** Next poll: `pollMs` while ok or missing; the vault's retry time while in error (A17). */
    this.pollDelay = () => {
      const s = this.vault.status()
      if (s.state !== 'error' || s.nextAttemptAt === undefined) return this.pollMs
      return Math.max(VAULT_RETRY_BASE_MS, Date.parse(s.nextAttemptAt) - Date.now())
    }
  }

  async *[Service.init]() {
    /** @type {NodeJS.Timeout | undefined} */
    let timer
    let stopped = false
    yield () => { stopped = true; if (timer) clearTimeout(timer) }
    // Invalidation of a running instance: pick up updates/removals written by the management CLI.
    // A failure is reported by track (codes only); callers then get the vault's error, not "not configured".
    const poll = async () => {
      try { await this.vault.refresh() } catch { /* error state; reported below */ }
      this.track()
      if (stopped) return
      timer = setTimeout(() => { void poll() }, this.pollDelay())
      timer.unref?.()
    }
    await poll()
  }

  /** The vault's load state, without values: `{ state, code?, failures, lastAttemptAt?, nextAttemptAt? }`. */
  status() { return this.vault.status() }

  async resolve(ref) {
    try {
      const value = await this.vault.resolve(ref)
      return value === undefined ? undefined : { value, source: 'vault' }
    } catch (e) {
      // A reference the vault cannot hold (bad name) is simply not stored here, as before; vault errors reject.
      if (/** @type {any} */ (e)?.code === 'bad-ref') return undefined
      throw e
    } finally {
      this.track()
    }
  }

  async describe(ref) {
    try {
      const d = await this.vault.describe(ref)
      return d.configured ? { configured: true, source: 'vault', writable: true, masked: MASK } : { configured: false, writable: true }
    } catch (e) {
      if (/** @type {any} */ (e)?.code === 'bad-ref') return { configured: false, writable: true }
      throw e
    } finally {
      this.track()
    }
  }

  async set(ref, value) { await this.vault.set(ref, value) }

  async unset(ref) { await this.vault.unset(ref) }

  readRecord(key) { return this.vault.readRecord(key) }

  async describeRecord(key) {
    const r = await this.vault.readRecord(key)
    return r === undefined ? { configured: false, writable: true } : { configured: true, kind: /** @type {any} */ (r).kind, writable: true }
  }

  async listRecords() {
    return (await this.vault.listRecords()).map(({ key, kind }) => ({ key: parseCredentialKey(key), kind }))
  }

  modifyRecord(key, mutate) { return this.vault.modifyRecord(key, mutate) }

  deleteRecord(key) { return this.vault.deleteRecord(key) }
}
