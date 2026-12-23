import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Windows DPAPI (CurrentUser scope) through PowerShell's System.Security
 * ProtectedData. Data crosses the process boundary on stdin/stdout as base64;
 * it never appears in command-line arguments, environment variables or logs.
 * Approved for Windows development (D-60 CR-1/CR-2). Not available elsewhere.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$inp = [Console]::In.ReadToEnd().Trim()
$parts = $inp.Split(' ')
$mode = $parts[0]
$entropy = [Convert]::FromBase64String($parts[1])
$data = [Convert]::FromBase64String($parts[2])
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
if ($mode -eq 'protect') { $out = [System.Security.Cryptography.ProtectedData]::Protect($data, $entropy, $scope) }
else { $out = [System.Security.Cryptography.ProtectedData]::Unprotect($data, $entropy, $scope) }
[Console]::Out.Write([Convert]::ToBase64String($out))
`

/** Whether DPAPI can be used on this platform. */
export function dpapiAvailable() {
  return process.platform === 'win32'
}

/**
 * The trusted Windows PowerShell executable, `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` (A10).
 * Never the bare program name, which Windows would resolve through the current directory and PATH.
 * SystemRoot must be a drive-absolute path and the file must exist; otherwise this throws
 * `DPAPI_LAUNCHER_UNRESOLVED` and the caller spawns nothing (no fallback).
 * @returns {string}
 */
export function powershellPath() {
  const root = process.env.SystemRoot
  const exe = typeof root === 'string' && /^[A-Za-z]:[\\/]/.test(root) ? join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : undefined
  if (exe === undefined || !existsSync(exe)) {
    throw Object.assign(new Error('DPAPI launcher unresolved: %SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe is not available'), { code: 'DPAPI_LAUNCHER_UNRESOLVED' })
  }
  return exe
}

/**
 * @param {'protect' | 'unprotect'} mode
 * @param {Buffer} data
 * @param {Buffer} entropy
 * @returns {Promise<Buffer>}
 */
function run(mode, data, entropy) {
  if (!dpapiAvailable()) return Promise.reject(new Error('DPAPI is only available on Windows'))
  let exe
  try { exe = powershellPath() } catch (e) { return Promise.reject(e) }
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    let out = ''
    let err = ''
    child.stdout.setEncoding('ascii').on('data', c => { out += c })
    child.stderr.setEncoding('utf8').on('data', c => { err += c })
    child.on('error', reject)
    child.on('close', code => {
      // stderr never contains the payload; report only that DPAPI failed and a short reason.
      if (code !== 0) return reject(new Error(`DPAPI ${mode} failed (${String(err.split('\n')[0] ?? '').slice(0, 160)})`))
      resolve(Buffer.from(out.trim(), 'base64'))
    })
    child.stdin.end(`${mode} ${entropy.toString('base64')} ${data.toString('base64')}`)
  })
}

/**
 * Encrypt with DPAPI (CurrentUser).
 * @param {Buffer} plaintext
 * @param {Buffer} entropy - application-specific additional entropy.
 */
export function dpapiProtect(plaintext, entropy) {
  return run('protect', plaintext, entropy)
}

/**
 * Decrypt a DPAPI (CurrentUser) blob.
 * @param {Buffer} blob
 * @param {Buffer} entropy - must equal the entropy used to protect.
 */
export function dpapiUnprotect(blob, entropy) {
  return run('unprotect', blob, entropy)
}

/**
 * A protector over DPAPI with fixed entropy, the interface the vault and the
 * backup key store use. Other platforms supply their own protector (SEC-032:
 * Linux system credentials or a cloud secret manager, chosen after the server trial).
 * @param {string} purpose - label mixed into the entropy so blobs are not interchangeable.
 */
export function dpapiProtector(purpose) {
  const entropy = Buffer.from(`DSH-SoulWorld:${purpose}:v1`, 'utf8')
  return Object.freeze({
    kind: 'dpapi-currentuser',
    protect: (/** @type {Buffer} */ data) => dpapiProtect(data, entropy),
    unprotect: (/** @type {Buffer} */ data) => dpapiUnprotect(data, entropy),
  })
}
