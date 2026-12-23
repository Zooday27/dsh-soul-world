import { dpapiAvailable, dpapiProtector } from './dpapi.js'

/**
 * The at-rest protector for this platform (SEC-032).
 * - Windows (development, D-60 CR-1): DPAPI CurrentUser.
 * - Linux (production): intentionally not implemented yet. The choice between
 *   the system credential facility (e.g. systemd-creds / kernel keyring) and a
 *   cloud secret manager is made against the real server after the trial
 *   (SEC-032, D-30); until then the provider refuses to start rather than
 *   falling back to a plaintext file.
 * @param {string} purpose
 */
export function platformProtector(purpose) {
  if (dpapiAvailable()) return dpapiProtector(purpose)
  throw new Error(`soulworld: no approved credential protector for platform ${process.platform} yet (SEC-032 Linux pending server verification)`)
}
