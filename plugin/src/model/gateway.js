import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { PURPOSES, isCognitionPurpose } from './purposes.js'
import { containsSecret, requestParts } from '../security/secret-scan.js'
import { flash, officialModel } from './official.js'

/** Provider failure codes worth another attempt (llm-deepseek README "Failures and recovery"). */
export const RETRYABLE_CODES = Object.freeze(new Set([
  'RATE_LIMIT', 'SERVER', 'TRANSPORT', 'TIMEOUT', 'EMPTY_RESPONSE', 'STREAM_CLOSED', 'MALFORMED_RESPONSE',
]))

/**
 * How a finish chunk is judged (A04-c). The finish kinds are those declared by the DSH release this plugin
 * declares (0.2.2-rc.5: `stop`, `tool-calls`, `max-tokens`, `aborted`, `error`; the map is extensible):
 * - `stop` with non-whitespace text is the only success; `stop` without text → `EMPTY_OUTPUT`;
 * - `max-tokens` → `TRUNCATED`;
 * - `error` → the provider failure code as given (e.g. `CONTENT_REFUSED`, terminal; `EMPTY_RESPONSE`, retryable);
 * - `aborted` → `ABORTED`, or `TIMEOUT` when this gateway's attempt timer fired;
 * - `tool-calls` (no tools are offered) and any kind not declared → `FINISH_UNRECOGNIZED`, failing closed.
 * None of the codes produced here is retried.
 */
const TRUNCATION_KIND = 'max-tokens'

/**
 * Newline-normalised shadow of a text, used only for D-63 matching; the original
 * text is never changed and no other whitespace is folded or trimmed (A04-b).
 * @param {string} s
 */
export const matchShadow = s => s.replace(/\r\n?/g, '\n')

/** A model call that did not produce a usable reply. */
export class ModelCallError extends Error {
  /**
   * @param {string} code - provider code, or `NOT_READY`, `PERSONAL_DATA_REFUSED`, `ABORTED`, `DISPATCH_REFUSED` (R2-05).
   * @param {string} message - detail without request content.
   * @param {number} attempts - attempts made.
   */
  constructor(code, message, attempts) {
    super(message)
    this.name = 'ModelCallError'
    this.code = code
    this.attempts = attempts
  }
}

/**
 * Build one request user message in the shape DSH's `ctx.llm.stream` expects.
 * @param {string} text - message text.
 * @param {() => string} [newId] - id factory.
 */
export function userMessage(text, newId = randomUUID) {
  return Object.freeze({ id: newId(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/**
 * Direct model access for every character-cognition task (D-54, MOD-015).
 *
 * - Never sends a Session id, so DSH attaches no Session log and no session header.
 * - Waits for the provider route before the first call (`NO_ADAPTER` otherwise).
 * - Retries retryable provider failures with exponential backoff and a per-attempt timeout.
 * - Refuses calls marked as carrying personal data unless explicitly allowed (D-58, SEC-031).
 * - Logs each call's purpose, outcome, attempts and token counts — never its content (OPS-003).
 * - Accepts only registered purposes (§4.14) and refuses any character-cognition
 *   (A-class) request whose context contains compliance-disclosure text (D-63, C-38).
 */
export class ModelGateway {
  /**
   * @param {object} options
   * @param {{ listProviders(): { id: string }[], stream(o: object): AsyncIterable<any> }} options.llm - `ctx.llm`.
   * @param {import('node:sqlite').DatabaseSync} options.db - migrated database.
   * @param {string} [options.provider]
   * @param {string} [options.model]
   * @param {boolean} [options.allowPersonalData] - false until P0-Q5 is resolved (D-58).
   * @param {number} [options.readyTimeoutMs]
   * @param {number} [options.readyPollMs]
   * @param {number} [options.maxAttempts]
   * @param {number} [options.attemptTimeoutMs]
   * @param {number} [options.baseBackoffMs]
   * @param {(ms: number, signal?: AbortSignal) => Promise<void>} [options.sleep]
   * @param {() => Date} [options.clock]
   * @param {() => number} [options.random]
   * @param {() => string} [options.newId]
   */
  constructor({
    llm, db, provider = 'deepseek-official', model = flash, allowPersonalData = false,
    readyTimeoutMs = 60_000, readyPollMs = 250, maxAttempts = 3, attemptTimeoutMs = 120_000, baseBackoffMs = 1_000,
    sleep = (ms, signal) => delay(ms, undefined, { signal }), clock = () => new Date(), random = Math.random, newId = randomUUID,
    disclosureTexts = () => [], requireDispatch = false,
    onPolicyAnomaly = info => console.warn(`[dsh-soul-world] policy configuration anomaly: ${info.code} (${info.count})`),
  }) {
    if (provider === 'deepseek-official') model = officialModel(model)
    Object.assign(this, { llm, db, provider, model, allowPersonalData, readyTimeoutMs, readyPollMs, maxAttempts,
      attemptTimeoutMs, baseBackoffMs, sleep, clock, random, newId, disclosureTexts, onPolicyAnomaly, requireDispatch })
  }

  /**
   * Resolve once the provider route is registered.
   * @param {AbortSignal} [signal]
   */
  async waitReady(signal) {
    const deadline = this.clock().getTime() + this.readyTimeoutMs
    while (!this.llm.listProviders().some(p => p.id === this.provider)) {
      if (signal?.aborted) throw new ModelCallError('ABORTED', 'aborted while waiting for the provider', 0)
      if (this.clock().getTime() > deadline) {
        throw new ModelCallError('NOT_READY', `provider ${this.provider} did not register within ${this.readyTimeoutMs} ms`, 0)
      }
      await this.sleep(this.readyPollMs, signal)
    }
  }

  /**
   * Run one completion and return its text.
   * @param {object} request
   * @param {string} request.purpose - task label recorded in the call log (e.g. `formation`).
   * @param {boolean} request.personalData - whether the context contains real personal data (D-58).
   * @param {string} [request.system] - system text assembled by Soul World.
   * @param {object[]} request.messages - request messages (see {@link userMessage}).
   * @param {number} [request.maxTokens]
   * @param {'off' | 'low' | 'high' | 'max'} [request.reasoningEffort]
   * @param {number} [request.temperature]
   * @param {AbortSignal} [request.signal] - once aborted, nothing more is dispatched.
   * @param {() => boolean} [request.beforeDispatch] - the caller's check, run after the readiness wait and after every
   *   backoff, immediately before each actual dispatch (R2-05). Anything but `true`, or a throw, refuses (fail-closed):
   *   nothing more is dispatched and the call ends `aborted` / `DISPATCH_REFUSED` with the attempts already made.
   * @returns {Promise<{ text: string, usage: { inputTokens?: number, outputTokens?: number } | null, attempts: number, callId: string }>}
   */
  async complete(request) {
    if (typeof request?.purpose !== 'string' || !Object.hasOwn(PURPOSES, request.purpose)) throw new TypeError('purpose must be a registered purpose (§4.14)')
    if (typeof request.personalData !== 'boolean') throw new TypeError('personalData must be declared (D-58)')
    const callId = this.newId()
    this.db.prepare('INSERT INTO model_calls (id, purpose, provider, model, started_at) VALUES (?, ?, ?, ?, ?)')
      .run(callId, request.purpose, this.provider, this.model, this.clock().toISOString())
    if (request.personalData && !this.allowPersonalData) {
      this.#finish(callId, 'refused', 0, null, 'PERSONAL_DATA_REFUSED')
      throw new ModelCallError('PERSONAL_DATA_REFUSED', 'personal data may not be sent to the model API until P0-Q5 is resolved (D-58)', 0)
    }
    try {
      this.#screen(request, 0, true)
    } catch (e) {
      this.#finish(callId, 'refused', 0, null, e.code)
      throw e
    }
    let attempts = 0
    // Usage is summed over every attempt, so retries are not under-counted (A04-d).
    /** @type {{ inputTokens?: number, outputTokens?: number }} */
    const total = {}
    const add = (/** @type {any} */ u) => {
      if (typeof u?.inputTokens === 'number') total.inputTokens = (total.inputTokens ?? 0) + u.inputTokens
      if (typeof u?.outputTokens === 'number') total.outputTokens = (total.outputTokens ?? 0) + u.outputTokens
    }
    const totalOrNull = () => (total.inputTokens === undefined && total.outputTokens === undefined ? null : { ...total })
    try {
      await this.waitReady(request.signal)
      for (;;) {
        this.#gateDispatch(request, attempts) // R2-05: the last step before every actual dispatch
        attempts++
        const outcome = await this.#attempt(request, attempts)
        add(outcome.usage)
        if (outcome.ok) {
          this.#finish(callId, 'ok', attempts, totalOrNull(), null)
          return { text: /** @type {string} */ (outcome.text), usage: totalOrNull(), attempts, callId }
        }
        if (request.signal?.aborted) throw new ModelCallError('ABORTED', 'aborted by caller', attempts)
        if (!RETRYABLE_CODES.has(outcome.code) || attempts >= this.maxAttempts) {
          throw new ModelCallError(outcome.code, outcome.message, attempts)
        }
        const backoff = this.baseBackoffMs * 2 ** (attempts - 1) * (0.5 + this.random())
        await this.sleep(backoff, request.signal)
      }
    } catch (error) {
      const code = error instanceof ModelCallError ? error.code : (request.signal?.aborted ? 'ABORTED' : 'INTERNAL')
      this.#finish(callId, code === 'ABORTED' || code === 'DISPATCH_REFUSED' ? 'aborted' : 'error', attempts, totalOrNull(), code)
      const failure = error instanceof ModelCallError ? error : new ModelCallError(code, String(error?.message ?? error), attempts)
      failure.callId = callId
      throw failure
    }
  }

  /**
   * R2-05: run after the readiness wait and after any backoff, immediately before an actual dispatch (no await lies
   * between this check and the provider call). Nothing is dispatched once the caller's signal is aborted, or when the
   * caller's `beforeDispatch` check returns anything but `true` or throws.
   * @param {any} request @param {number} attempts - dispatches already made
   */
  #gateDispatch(request, attempts) {
    if (request.signal?.aborted) throw new ModelCallError('ABORTED', 'aborted by caller', attempts)
    if (request.beforeDispatch === undefined && !this.requireDispatch) return
    let allowed = false
    let reason = 'the check did not return true'
    try {
      allowed = request.beforeDispatch() === true
    } catch (error) {
      reason = `the check failed: ${String(/** @type {any} */ (error)?.message ?? error)}`
    }
    if (!allowed) throw new ModelCallError('DISPATCH_REFUSED', `dispatch refused by the caller's beforeDispatch check (${reason})`, attempts)
  }

  /**
   * Exact-match D-63 check on newline-normalised shadows of both sides (A04-b).
   * A known text that is empty or whitespace-only after normalisation would match
   * everything (`includes('')`); it is not used, and is reported as a policy anomaly.
   * @param {any} request
   */
  #containsDisclosure(parts, report) {
    const texts = this.disclosureTexts()
    if (texts.length === 0) return false
    const needles = []
    let invalid = 0
    for (const t of texts) {
      const n = typeof t === 'string' ? matchShadow(t) : ''
      if (n.trim() === '') invalid++
      else needles.push(n)
    }
    if (report && invalid > 0) this.onPolicyAnomaly({ code: 'DISCLOSURE_NEEDLE_INVALID', count: invalid })
    if (needles.length === 0) return false
    return parts.some(p => { const s = matchShadow(p); return needles.some(n => s.includes(n)) })
  }

  // Re-read both the effective request and the policy after every wait or
  // retry. Screening faults have a fixed, content-free diagnostic.
  #screen(request, attempts, report = false) {
    let failure
    try {
      const parts = requestParts(request)
      if (isCognitionPurpose(request.purpose) && this.#containsDisclosure(parts, report))
        failure = 'DISCLOSURE_IN_COGNITION'
      else if (parts.some(containsSecret)) failure = 'SENSITIVE_INPUT'
    } catch { failure = 'SCREENING_FAILED' }
    if (failure) throw new ModelCallError(failure, 'request refused by local policy', attempts)
  }

  /** @param {any} request */
  async #attempt(request, attempts) {
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), this.attemptTimeoutMs)
    const signal = request.signal ? AbortSignal.any([request.signal, timeout.signal]) : timeout.signal
    let text = ''
    /** @type {any} */
    let usage = null
    try {
      // Built explicitly: no sessionId, no tools, nothing beyond what Soul World assembled.
      const options = {
        provider: this.provider,
        model: this.model,
        messages: structuredClone(request.messages),
        ...(request.system !== undefined ? { system: request.system } : {}),
        ...(request.maxTokens !== undefined ? { maxTokens: request.maxTokens } : {}),
        ...(request.reasoningEffort !== undefined ? { reasoningEffort: request.reasoningEffort } : {}),
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        signal,
      }
      this.#screen({ ...options, purpose: request.purpose }, attempts)
      for await (const chunk of this.llm.stream(options)) {
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'usage') usage = { inputTokens: chunk.usage?.inputTokens, outputTokens: chunk.usage?.outputTokens }
        else if (chunk.type === 'finish') {
          const reason = chunk.reason
          const kind = String(reason?.kind ?? '')
          if (kind === 'error') return { ok: false, code: String(reason.failure?.code ?? 'UNKNOWN'), message: String(reason.failure?.message ?? 'model call failed'), usage }
          if (kind === 'aborted') return { ok: false, code: timeout.signal.aborted ? 'TIMEOUT' : 'ABORTED', message: 'model call aborted', usage }
          // Only a normal stop with text is a success; truncated, empty or unexpected endings fail closed (A04-c).
          if (kind === 'stop') return text.trim() === '' ? { ok: false, code: 'EMPTY_OUTPUT', message: 'model finished without text', usage } : { ok: true, text, usage }
          if (kind === TRUNCATION_KIND) return { ok: false, code: 'TRUNCATED', message: 'model output was truncated', usage }
          return { ok: false, code: 'FINISH_UNRECOGNIZED', message: `unexpected finish kind ${kind.slice(0, 40)}`, usage }
        }
      }
      return { ok: false, code: 'STREAM_CLOSED', message: 'stream ended without a finish chunk', usage }
    } catch (error) {
      if (error instanceof ModelCallError) throw error
      if (timeout.signal.aborted) return { ok: false, code: 'TIMEOUT', message: 'attempt timed out', usage }
      if (request.signal?.aborted) return { ok: false, code: 'ABORTED', message: 'aborted by caller', usage }
      return { ok: false, code: 'TRANSPORT', message: String(error?.message ?? error), usage }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * @param {string} callId @param {string} outcome @param {number} attempts
   * @param {{ inputTokens?: number, outputTokens?: number } | null} usage @param {string | null} errorCode
   */
  #finish(callId, outcome, attempts, usage, errorCode) {
    this.db.prepare('UPDATE model_calls SET finished_at = ?, outcome = ?, attempts = ?, input_tokens = ?, output_tokens = ?, error_code = ? WHERE id = ?')
      .run(this.clock().toISOString(), outcome, attempts, usage?.inputTokens ?? null, usage?.outputTokens ?? null, errorCode, callId)
  }
}
