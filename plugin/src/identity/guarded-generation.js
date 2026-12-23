import { randomUUID } from 'node:crypto'
import { checkIdentity } from './semantic.js'

/** Hard ceiling on attempts for any guarded task; callers cannot configure unbounded retries. */
export const MAX_ATTEMPTS_CEILING = 5

/**
 * Words a safe fallback must never contain: AI-identity statements, system /
 * architecture explanations, or maintenance talk (D-36, D-44, SEC-028).
 */
const FALLBACK_FORBIDDEN = /(?:AI|人工智能|模型|程序|系统|服务器|故障|维护|技术|网络问题|出错|报错|bug|错误|重试|生成|算法|代码|assistant|model|system|server|error|retry)/i

/** A fallback that is safe to send as the character (passes the leak rules and mentions no system internals). @param {string} text */
export function isSafeFallback(text) {
  return typeof text === 'string' && text.trim() !== '' && checkIdentity(text).allowed && !FALLBACK_FORBIDDEN.test(text)
}

/**
 * Guarded generation for character-facing model output (SEC-025, D-36, §4.12).
 *
 * attempt → identity check → (optional) validation → accept, or reject and retry
 * the *same* task — same purpose, same request — up to a bounded number of
 * attempts. When attempts are exhausted it returns a pre-approved safe
 * fallback (if the caller has one) or `exhausted`. Rejected outputs are never
 * returned to the caller, so they cannot reach personality fields, memory or
 * later context. Every step is written to `generation_attempts`; identity
 * rejections also create an `identity_incidents` row (rule name only).
 */
export class GuardedGeneration {
  /**
   * @param {{ db: import('node:sqlite').DatabaseSync, guard: import('./output-guard.js').OutputIdentityGuard,
   *   clock?: () => Date, newId?: () => string }} options
   */
  constructor({ db, guard, clock = () => new Date(), newId = randomUUID }) {
    Object.assign(this, { db, guard, clock, newId })
  }

  /**
   * @param {object} task
   * @param {string} task.purpose - model purpose; recorded unchanged on every attempt.
   * @param {string} task.channel - e.g. `formation`, `chat`.
   * @param {(attempt: number) => Promise<{ text: string, callId?: string }>} task.generate - performs one model call for the unchanged task.
   * @param {(text: string) => { ok: true } | { ok: false, detail: string }} [task.validate] - task-specific acceptance (format etc.).
   * @param {number} [task.maxAttempts=3] - clamped to [1, MAX_ATTEMPTS_CEILING].
   * @param {string | null} [task.fallback] - pre-approved safe text, or null for "no fallback" (the caller keeps state unchanged).
   * @param {(info: { attempt: number, outcome: string, text: string | null, callId: string | null, detail: string | null }) => void} [task.onAttempt] - caller-side audit hook.
   * @param {(text: string) => string[]} [task.persistedTexts] - A01: the texts the caller would persist from an output that
   *   passed validation (e.g. values decoded from JSON); each must pass the identity check too, else the attempt is
   *   rejected for identity like the output itself.
   * @returns {Promise<{ status: 'accepted' | 'fallback' | 'exhausted' | 'error', text: string | null, attempts: number, taskId: string, errorCode?: string }>}
   */
  async run({ purpose, channel, generate, validate, maxAttempts = 3, fallback = null, onAttempt, persistedTexts }) {
    if (fallback !== null && !isSafeFallback(fallback)) throw new Error('fallback text is not a safe character reply')
    const limit = Math.max(1, Math.min(MAX_ATTEMPTS_CEILING, Math.floor(Number(maxAttempts) || 1)))
    const taskId = this.newId()
    for (let attempt = 1; attempt <= limit; attempt++) {
      let out
      try {
        out = await generate(attempt)
      } catch (e) {
        const err = /** @type {any} */ (e)
        this.#record(taskId, purpose, channel, attempt, err.callId ?? null, 'error', err.code ?? 'INTERNAL', null)
        onAttempt?.({ attempt, outcome: 'error', text: null, callId: err.callId ?? null, detail: err.code ?? 'INTERNAL' })
        return { status: 'error', text: null, attempts: attempt, taskId, errorCode: err.code ?? 'INTERNAL' }
      }
      const callId = out.callId ?? null
      const verdict = this.guard.check(out.text, { channel, kind: 'character' })
      if (!verdict.allowed) {
        this.#record(taskId, purpose, channel, attempt, callId, 'rejected_identity', verdict.rule, verdict.incidentId)
        onAttempt?.({ attempt, outcome: 'rejected_identity', text: out.text, callId, detail: verdict.rule })
        continue
      }
      const v = validate ? validate(out.text) : { ok: true }
      if (!v.ok) {
        this.#record(taskId, purpose, channel, attempt, callId, 'rejected_validation', /** @type {any} */ (v).detail, null)
        onAttempt?.({ attempt, outcome: 'rejected_validation', text: out.text, callId, detail: /** @type {any} */ (v).detail })
        continue
      }
      const persisted = this.#checkPersisted(persistedTexts, out.text, channel)
      if (persisted !== null) {
        this.#record(taskId, purpose, channel, attempt, callId, 'rejected_identity', persisted.rule, persisted.incidentId)
        onAttempt?.({ attempt, outcome: 'rejected_identity', text: out.text, callId, detail: persisted.rule })
        continue
      }
      this.#record(taskId, purpose, channel, attempt, callId, 'accepted', null, null)
      onAttempt?.({ attempt, outcome: 'accepted', text: out.text, callId, detail: null })
      return { status: 'accepted', text: out.text, attempts: attempt, taskId }
    }
    if (fallback !== null && this.guard.check(fallback, { channel, kind: 'character' }).allowed) {
      this.#record(taskId, purpose, channel, limit, null, 'fallback', null, null)
      return { status: 'fallback', text: fallback, attempts: limit, taskId }
    }
    this.#record(taskId, purpose, channel, limit, null, 'exhausted', null, null)
    return { status: 'exhausted', text: null, attempts: limit, taskId }
  }

  /**
   * A01: the first persisted text the identity check blocks (its verdict), or null.
   * @param {((text: string) => string[]) | undefined} persistedTexts @param {string} text @param {string} channel
   */
  #checkPersisted(persistedTexts, text, channel) {
    if (typeof persistedTexts !== 'function') return null
    for (const t of persistedTexts(text)) {
      const verdict = this.guard.check(t, { channel, kind: 'character' })
      if (!verdict.allowed) return verdict
    }
    return null
  }

  /** Management audit for one task. @param {string} taskId */
  audit(taskId) {
    return this.db.prepare('SELECT * FROM generation_attempts WHERE task_id = ? ORDER BY attempt, rowid').all(taskId)
  }

  /** @param {string} taskId @param {string} purpose @param {string} channel @param {number} attempt @param {string | null} callId @param {string} outcome @param {string | null} rule @param {string | null} incidentId */
  #record(taskId, purpose, channel, attempt, callId, outcome, rule, incidentId) {
    this.db.prepare('INSERT INTO generation_attempts (id, created_at, task_id, purpose, channel, attempt, model_call_id, outcome, rule, incident_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(this.newId(), this.clock().toISOString(), taskId, purpose, channel, attempt, callId, outcome, rule, incidentId)
  }
}
