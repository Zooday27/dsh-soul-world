import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { userMessage } from '../model/gateway.js'
import { transaction } from '../storage/database.js'
import { PersonaPermissionError } from '../persona/store.js'
import { FIELD_CATALOG } from '../persona/catalog.js'
import { GuardedGeneration } from '../identity/guarded-generation.js'
import { ROUNDS, PROMPT_VERSION, assertFirstPerson, reflectionText, systemText } from './prompts.js'

import { isPlaceholder } from '../persona/placeholders.js'

/** Identifies this OS process across FormationFlow instances (F-2). */
const PROCESS_TOKEN = randomUUID()

/**
 * Runs whose run() is in progress in this process, by owner token and run id (R2-04). A `running` row carrying this
 * process's token is live only while its run is in this set; one left `running` after its run() ended (a failed
 * completion whose disposition could not be written) is recoverable in this process.
 */
const ACTIVE_RUNS = new Set()
const activeKey = (/** @type {string} */ token, /** @type {string} */ runId) => `${token}\u0000${runId}`

/** Whether a process id is alive on this host (EPERM means it exists but belongs to someone else). @param {number} pid */
export function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM' }
}

/**
 * This process no longer owns the run it is executing: it was judged gone and the run was closed or taken over
 * (A21-a2); or (R2-05, D5) its heartbeat could not be written, so ownership can no longer be shown and the run stops
 * as if lost (`HEARTBEAT_FAILED`).
 */
class RunOwnershipLost extends Error {
  /** @param {string} runId @param {unknown} [heartbeatError] - the error of a heartbeat write that failed */
  constructor(runId, heartbeatError) {
    super(heartbeatError === undefined
      ? `formation run ${runId} is no longer owned by this process`
      : `formation run ${runId}: its heartbeat could not be written; ownership can no longer be shown, so the run stops as if lost`,
    heartbeatError === undefined ? undefined : { cause: heartbeatError })
    this.name = 'RunOwnershipLost'
    this.code = heartbeatError === undefined ? 'OWNERSHIP_LOST' : 'HEARTBEAT_FAILED'
  }
}

const MAX_STRING = 800
const MAX_ITEMS = 12
const MAX_ITEM = 200

/**
 * Normalise one note value. Returns `undefined` for "still unknown" and
 * throws for a value the persona store must not receive.
 * @param {unknown} v
 */
export function normalizeValue(v) {
  if (v === null || v === undefined) return undefined
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string') {
    const s = v.trim()
    if (isPlaceholder(s)) return undefined
    if (s.length > MAX_STRING) throw new Error('value-too-long')
    return s
  }
  if (Array.isArray(v)) {
    const items = v.filter(x => typeof x === 'string').map(x => x.trim()).filter(x => x !== '' && !isPlaceholder(x))
    if (items.length === 0) return undefined
    if (items.length > MAX_ITEMS || items.some(x => x.length > MAX_ITEM)) throw new Error('list-too-long')
    return items
  }
  throw new Error('unsupported-type')
}

/** Comparable form of a note item: punctuation and spacing removed. @param {string} s */
export const itemKey = s => s.replace(/[\s，。、；;：:,.!！?？“”"'‘’（）()…—\-]/g, '')

/** Items of a value as strings. @param {unknown} v @returns {string[]} */
export const itemsOf = v => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter(x => typeof x === 'string' || typeof x === 'number').map(String)

/**
 * Items newly written in one round that repeat, verbatim (ignoring punctuation),
 * an item of another field. For the audit only: values are never changed to
 * reduce overlap — related traits legitimately echo values (user instruction).
 * @param {Record<string, unknown>} formed @param {Record<string, unknown>} known
 * @returns {{ key: string, from: string, item: string }[]}
 */
export function findVerbatimRepeats(formed, known) {
  const out = []
  for (const [key, value] of Object.entries(formed)) {
    for (const item of itemsOf(value)) {
      const k = itemKey(item)
      if (k.length < 4) continue
      for (const [otherKey, otherValue] of Object.entries(known)) {
        if (otherKey === key) continue
        if (itemsOf(otherValue).some(o => itemKey(o) === k)) { out.push({ key, from: otherKey, item }); break }
      }
    }
  }
  return out
}

/**
 * Extract the notebook JSON object from a reflection.
 * Candidates are the fenced blocks, last first; without fences, the span from the
 * first `{` to the last `}`. Without `requiredKeys` the first candidate that parses
 * to a plain object is returned. With `requiredKeys` (the keys requested in this
 * round, A08) only a candidate carrying every one of them is taken, so an unrelated
 * JSON object is never read as the notebook; a key whose value is null (the
 * character writes "not known yet") counts as present. On failure the error
 * message is `no-notes` (nothing parseable) or `missing-keys`, with `missing`
 * listing the requested keys absent from the closest parseable candidate.
 * @param {string} text
 * @param {readonly string[]} [requiredKeys]
 * @returns {Record<string, unknown>}
 */
export function extractNotes(text, requiredKeys) {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map(m => m[1])
  const candidates = fences.length > 0 ? fences.reverse() : [text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]
  /** @type {string[] | null} */
  let missing = null
  for (const c of candidates) {
    let v
    try { v = JSON.parse(c.trim()) } catch { continue /* try the next candidate */ }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) continue
    const lacks = (requiredKeys ?? []).filter(k => !Object.hasOwn(v, k))
    if (lacks.length === 0) return v
    if (missing === null || lacks.length < missing.length) missing = lacks
  }
  throw Object.assign(new Error(missing === null ? 'no-notes' : 'missing-keys'), { missing: missing ?? [] })
}

/**
 * Initial identity and personality formation (IDN-015, D-46, Q-54).
 *
 * Two layers: this class is the system-side orchestration (B9: start, prepare,
 * track progress, persist); the reflection itself is a first-person A18
 * cognition call. It writes only through `formationWriter().fillUnknown`, so a
 * formed field is never rewritten (IDN-018). It never reads chat, memory or
 * vendor/compliance data, and every request is synthetic: fixed first-person
 * texts, today's date and the character's own earlier notes (D-58).
 */
export class FormationFlow {
  /**
   * @param {{ db: import('node:sqlite').DatabaseSync, persona: import('../persona/store.js').PersonaStore,
   *   gateway: import('../model/gateway.js').ModelGateway, guard: import('../identity/output-guard.js').OutputIdentityGuard,
   *   maintenance?: import('../maintenance/maintenance.js').MaintenanceModule,
   *   clock?: () => Date, newId?: () => string, maxAttemptsPerRound?: number, maxTokens?: number,
   *   heartbeatMs?: number, leaseMs?: number, pid?: number, host?: string, processToken?: string, isAlive?: (pid: number) => boolean }} options
   */
  constructor({ db, persona, gateway, guard, maintenance, clock = () => new Date(), newId = randomUUID, maxAttemptsPerRound = 3, maxTokens = 4096,
    heartbeatMs = 5_000, leaseMs = 30_000, pid = process.pid, host = hostname(), processToken = PROCESS_TOKEN, isAlive = pidAlive }) {
    Object.assign(this, { db, persona, gateway, guard, maintenance, clock, newId, maxAttemptsPerRound, maxTokens, heartbeatMs, leaseMs, pid, host, processToken, isAlive })
    this.guarded = new GuardedGeneration({ db, guard, clock, newId })
  }

  /** @returns {Record<string, Record<string, { value: unknown, status: string }>>} */
  #current() { return this.persona.read() }

  /** Whether this process still owns `runId`: the row is `running` and carries this process's token (A21-a2). @param {string} runId */
  #owns(runId) {
    return this.db.prepare("SELECT 1 AS owned FROM formation_runs WHERE id = ? AND status = 'running' AND owner_token = ?").get(runId, this.processToken) !== undefined
  }

  /**
   * How this process judges the owner of a `running` row (F-2, A21-a):
   * - same process token → live while this process's run() of it is in progress, otherwise gone (R2-04);
   * - same host → owner pid gone → gone; otherwise the heartbeat must be within the
   *   lease (a reused pid has a stale heartbeat);
   * - other host → heartbeat within the lease;
   * - no owner recorded (rows from before v5) → gone.
   * A heartbeat later than this clock (negative age: a clock was set back) makes the
   * time uncertain: it shows neither that the owner is alive nor that it is gone, so
   * on its own it never leads to a takeover; only other evidence (the owner process
   * gone on this host) does. The lease keeps its meaning.
   * @param {any} row
   * @returns {{ state: 'live' | 'gone' | 'uncertain', reason: string, timeUncertain: boolean }}
   */
  #liveness(row) {
    if (row.owner_token === null || row.owner_token === undefined) return { state: 'gone', reason: 'no-owner-recorded', timeUncertain: false }
    if (row.owner_token === this.processToken) {
      return ACTIVE_RUNS.has(activeKey(this.processToken, row.id))
        ? { state: 'live', reason: 'this-process', timeUncertain: false }
        : { state: 'gone', reason: 'this-process-not-running', timeUncertain: false }
    }
    const age = row.heartbeat_at ? this.clock().getTime() - Date.parse(row.heartbeat_at) : Infinity
    const timeUncertain = age < 0
    const fresh = age <= this.leaseMs
    if (row.owner_host === this.host) {
      if (!this.isAlive(row.owner_pid)) return { state: 'gone', reason: 'owner-process-gone', timeUncertain }
      if (timeUncertain) return { state: 'uncertain', reason: 'heartbeat-ahead-of-clock', timeUncertain }
      return fresh ? { state: 'live', reason: 'owner-alive', timeUncertain } : { state: 'gone', reason: 'heartbeat-expired', timeUncertain }
    }
    if (timeUncertain) return { state: 'uncertain', reason: 'heartbeat-ahead-of-clock', timeUncertain }
    return fresh ? { state: 'live', reason: 'remote-heartbeat-fresh', timeUncertain } : { state: 'gone', reason: 'heartbeat-expired', timeUncertain }
  }

  /**
   * Close runs left `running` by a process that has exited or stopped
   * heartbeating (F-2). Runs owned by this process or by another live process are
   * left alone, and so are runs whose owner's time is uncertain (A21-a). Closed runs
   * are marked `failed / INTERRUPTED` and audited with the evidence; fields
   * first-filled before the interruption keep their records and core protection.
   * @returns {string[]} ids of recovered runs
   */
  recoverInterrupted() {
    const now = this.clock().toISOString()
    const recovered = []
    for (const row of this.db.prepare("SELECT * FROM formation_runs WHERE status = 'running'").all()) {
      const { state, reason, timeUncertain } = this.#liveness(row)
      if (state !== 'gone') continue
      // A21-a2: the update holds only if the owner and heartbeat observed above are unchanged; a heartbeat
      // that lands in between makes the observation stale, and the run is left alone.
      const changed = this.db.prepare(`UPDATE formation_runs SET status = 'failed', finished_at = ?, error_code = 'INTERRUPTED'
        WHERE id = ? AND status = 'running' AND owner_token IS ? AND heartbeat_at IS ?`).run(now, row.id, row.owner_token ?? null, row.heartbeat_at ?? null)
      if (changed.changes === 0) continue
      this.db.prepare('INSERT INTO maintenance_records (id, created_at, action, cause, detail_json) VALUES (?, ?, ?, ?, ?)')
        .run(this.newId(), now, 'formation_run_interrupted', 'system_fault', JSON.stringify({ runId: row.id, reason, ownerPid: row.owner_pid ?? null, ownerHost: row.owner_host ?? null, ...(timeUncertain ? { timeUncertain: true } : {}) }))
      recovered.push(/** @type {string} */ (row.id))
    }
    return recovered
  }

  /**
   * Claim a new run atomically across processes: stale runs are closed and the absence of any live run is checked in
   * the same write transaction. R2-04: the run counts as in progress in this process from the claim.
   * @param {string} runId
   */
  #claim(runId) {
    transaction(this.db, () => {
      this.recoverInterrupted()
      const live = this.db.prepare("SELECT * FROM formation_runs WHERE status = 'running'").get()
      if (live !== undefined) {
        const uncertain = this.#liveness(live).state === 'uncertain'
        throw new Error(`a formation run is already in progress (run ${live.id}, pid ${live.owner_pid} on ${live.owner_host})${uncertain ? '; its heartbeat is ahead of this clock (time uncertain), so it is not taken over' : ''}`)
      }
      const now = this.clock().toISOString()
      this.db.prepare(`INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version, owner_pid, owner_host, owner_token, heartbeat_at)
        VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?, ?)`).run(runId, now, this.gateway.provider, this.gateway.model, PROMPT_VERSION, this.pid, this.host, this.processToken, now)
      ACTIVE_RUNS.add(activeKey(this.processToken, runId)) // in progress from the claim to the end of run()
    })
  }

  /**
   * Run one formation pass over every round. Rounds whose fields are all formed are skipped.
   * Claiming the run is atomic across processes: stale runs are closed and the
   * absence of any live run is checked in the same write transaction.
   * @param {{ signal?: AbortSignal }} [options]
   * @returns {Promise<{ runId: string, status: string }>}
   */
  async run({ signal } = {}) {
    const runId = this.newId()
    try {
      this.#claim(runId)
    } catch (error) {
      ACTIVE_RUNS.delete(activeKey(this.processToken, runId)) // a claim that did not commit
      throw error
    }
    // O-06 / R2-05: every actual dispatch is fenced by an ownership check made immediately before it: the guarded
    // layer checks before each of its attempts, and the gateway runs this run's check (beforeDispatch) after its
    // readiness wait and after every backoff, right before it dispatches; a check that fails or cannot be made refuses.
    // No dispatch starts after a check that sees the loss, whatever the timers do. In addition, when the heartbeat
    // finds the run no longer owned, or cannot be written (D5: counted as loss), this run's model work is aborted: a
    // readiness wait, a backoff and the attempt in flight stop. A dispatch whose check passed before a takeover
    // committed cannot be recalled; its result writes nothing (owner-checked first fills, traced).
    // R3-01: once this process has observed the loss (`lost`), it is decisive even while the database still names this
    // process (D5): a reply that arrives anyway (a provider that ignored the abort) is not accepted, and no first fill
    // is written.
    const lost = new AbortController()
    const beat = setInterval(() => {
      try {
        const kept = this.db.prepare("UPDATE formation_runs SET heartbeat_at = ? WHERE id = ? AND status = 'running' AND owner_token = ?").run(this.clock().toISOString(), runId, this.processToken)
        if (kept.changes === 0) lost.abort(new RunOwnershipLost(runId))
      } catch (error) {
        lost.abort(new RunOwnershipLost(runId, error)) // R2-05 (D5): a heartbeat that cannot be written (an SQL error, the database closing) counts as loss
      }
    }, this.heartbeatMs)
    beat.unref?.()
    try {
      return await this.#run(runId, signal === undefined ? lost.signal : AbortSignal.any([signal, lost.signal]), lost.signal)
    } finally {
      clearInterval(beat)
      ACTIVE_RUNS.delete(activeKey(this.processToken, runId))
    }
  }

  /**
   * @param {string} runId @param {AbortSignal | undefined} signal
   * @param {AbortSignal} lost - aborted once this process has observed the loss of the run (heartbeat; R3-01)
   */
  async #run(runId, signal, lost) {
    /** @type {Record<string, unknown>} note key → settled value */
    const known = {}
    const tally = { formed: 0 } // fields first-filled by this run (A06)
    let status = 'completed'
    let errorCode = null
    try {
      for (const round of ROUNDS) {
        const outcome = await this.#round(runId, round, known, signal, tally, lost)
        if (outcome !== 'ok') { status = outcome === 'identity' ? 'blocked' : 'failed'; errorCode = outcome; break }
      }
    } catch (e) {
      status = 'failed'
      errorCode = /** @type {any} */ (e).code ?? 'INTERNAL'
    }
    // R2-05: a run stopped because this process lost it, or could no longer show it owns it (D5), says so in its end
    // state (written only while the row is still this process's).
    if (status === 'failed' && signal?.aborted && signal.reason instanceof RunOwnershipLost) errorCode = signal.reason.code
    // O-03: the end counts, the end state, the checks and the snapshot decision are one transaction, so no other
    // connection can write between this run's completion and its snapshot: the snapshot labelled with this run holds
    // the state this run completed with. If any part fails, none of it is recorded; fields already first-filled keep
    // their values and records, and the run is closed as failed (R2-04).
    try {
      return this.#complete(runId, status, errorCode, tally)
    } catch (error) {
      return this.#closeAfterFailedCompletion(runId, error)
    }
  }

  /** Fields formed and unknown in the current personality (end counts). */
  #endCounts() {
    const p = this.#current()
    let formed = 0
    let unknown = 0
    for (const [layer, fields] of Object.entries(FIELD_CATALOG)) {
      for (const f of fields) (p[layer]?.[f]?.status === 'formed' ? formed++ : unknown++)
    }
    return { formed, unknown }
  }

  /**
   * R2-04: after a completion that failed as a whole (nothing of it recorded), close the run now with a fenced,
   * attributable disposition: `failed / COMPLETION_FAILED` with the end counts, only while this process still owns it,
   * and a maintenance record naming the error code. Then this process can run again. If this fails too, the original
   * error is thrown and the row stays `running`; once this run() has ended it is no longer live in this process
   * (see #liveness), so the next claim here recovers it as interrupted.
   * @param {string} runId @param {unknown} error
   * @returns {{ runId: string, status: string }}
   */
  #closeAfterFailedCompletion(runId, error) {
    const code = typeof (/** @type {any} */ (error)?.code) === 'string' ? /** @type {any} */ (error).code : 'INTERNAL'
    try {
      return transaction(this.db, () => {
        const { formed, unknown } = this.#endCounts()
        const now = this.clock().toISOString()
        const ended = this.db.prepare(`UPDATE formation_runs SET finished_at = ?, status = 'failed', fields_formed = ?, fields_unknown = ?, error_code = 'COMPLETION_FAILED'
          WHERE id = ? AND status = 'running' AND owner_token = ?`).run(now, formed, unknown, runId, this.processToken)
        if (ended.changes === 0) {
          const row = this.db.prepare('SELECT status FROM formation_runs WHERE id = ?').get(runId) // taken over meanwhile: that end state stands
          return { runId, status: /** @type {string} */ (row?.status ?? 'failed') }
        }
        this.db.prepare('INSERT INTO maintenance_records (id, created_at, action, cause, detail_json) VALUES (?, ?, ?, ?, ?)')
          .run(this.newId(), now, 'formation_completion_failed', 'system_fault', JSON.stringify({ runId, error: code }))
        return { runId, status: 'failed' }
      })
    } catch {
      throw error
    }
  }

  /**
   * The completion transaction (O-03): end counts, end state, checks and snapshot decision.
   * @param {string} runId @param {string} status @param {string | null} errorCode @param {{ formed: number }} tally
   * @returns {{ runId: string, status: string }}
   */
  #complete(runId, status, errorCode, tally) {
    return transaction(this.db, () => {
      const { formed, unknown } = this.#endCounts()
      // A21-a2: the end state is written only while this process still owns the run (check and update in one statement).
      const ended = this.db.prepare(`UPDATE formation_runs SET finished_at = ?, status = ?, fields_formed = ?, fields_unknown = ?, error_code = ?
        WHERE id = ? AND status = 'running' AND owner_token = ?`).run(this.clock().toISOString(), status, formed, unknown, errorCode, runId, this.processToken)
      if (ended.changes === 0) {
        // Taken over after this process was judged gone: the end state the takeover recorded stands, and no snapshot follows.
        const row = this.db.prepare('SELECT status FROM formation_runs WHERE id = ?').get(runId)
        return { runId, status: /** @type {string} */ (row?.status ?? 'failed') }
      }
      // A06: a snapshot only after a completed run that first-filled at least one field, and only if the checks
      // run now leave no finding open (the same rule as the startup baseline, A05). A run that filled nothing
      // new leaves the state as it was and takes none. The checks and the snapshot join this transaction.
      if (status === 'completed' && tally.formed > 0 && this.maintenance !== undefined) {
        this.maintenance.runChecks()
        this.maintenance.snapshotIfClean(`after formation run ${runId}`)
      }
      return { runId, status }
    })
  }

  /**
   * @param {string} runId @param {typeof ROUNDS[number]} round @param {Record<string, unknown>} known @param {AbortSignal | undefined} signal
   * @param {{ formed: number }} tally - fields first-filled by this run
   * @param {AbortSignal} lost - aborted once this process has observed the loss of the run (R3-01)
   * @returns {Promise<'ok' | 'identity' | 'format' | string>}
   */
  async #round(runId, round, known, signal, tally, lost) {
    // A21-a2/O-06: no new dispatch for a run this process no longer owns (also checked before every attempt, below).
    if (!this.#owns(runId)) throw new RunOwnershipLost(runId)
    const p = this.#current()
    const wanted = Object.entries(round.keys).filter(([, [layer, field]]) => p[layer]?.[field]?.status !== 'formed')
    for (const [key, [layer, field]] of Object.entries(round.keys)) {
      if (p[layer]?.[field]?.status === 'formed') known[key] = p[layer][field].value
    }
    if (wanted.length === 0) {
      if (!this.#step(runId, round.round, 0, null, { system: null, user: null }, null, 'skipped', 'all fields already formed', null)) {
        this.#unrecorded({ runId, round: round.round, attempt: 0, outcome: 'skipped', fieldsWritten: 0 })
      }
      return 'ok'
    }
    // A08: the keys asked for in this round are the keys the notebook must carry; keys of fields already formed are not asked for.
    const requested = wanted.map(([k]) => k)
    const system = systemText(this.clock(), requested)
    assertFirstPerson(system)
    assertFirstPerson(round.ask)
    const user = reflectionText(round, known)
    // The request is fixed before the first attempt: retries repeat the same task, purpose and text.
    // R2-05: the gateway runs beforeDispatch immediately before each actual dispatch, its retries included.
    const request = Object.freeze({ purpose: 'formation', personalData: false, system, messages: Object.freeze([userMessage(user)]), maxTokens: this.maxTokens, signal, beforeDispatch: () => this.#owns(runId) })
    let lastRejection = 'format'
    const result = await this.guarded.run({
      purpose: 'formation',
      channel: 'formation',
      maxAttempts: this.maxAttemptsPerRound,
      fallback: null, // formation has no fallback text: on exhaustion the fields simply stay unknown
      generate: async () => {
        // O-06: every attempt is a new dispatch, made only while this process owns the run.
        if (!this.#owns(runId)) throw new RunOwnershipLost(runId)
        const out = await this.gateway.complete(request)
        // R3-01 (R2-05, D5): a reply that arrives after this process observed the loss of the run (the heartbeat found
        // it gone or could not be written) is not accepted, even if the provider ignored the abort and finished
        // normally: the attempt ends aborted, recorded with its model call (guarded attempt; formation step while the
        // database still names this process, else traced), and the run stops. Between this check and the first fills
        // below only promise continuations run (no timer, so no heartbeat), and each first fill checks `lost` again.
        // The gateway's own record of the call (model_calls) keeps the provider's normal finish.
        if (lost.aborted) throw Object.assign(new Error(`formation run ${runId}: a reply arrived after this process observed the loss of the run; not accepted`), { code: 'ABORTED', callId: out.callId })
        return out
      },
      validate: text => {
        try { extractNotes(text, requested); return { ok: true } } catch (e) {
          const missing = /** @type {any} */ (e).missing ?? []
          return { ok: false, detail: missing.length > 0 ? `notebook lacks requested keys: ${missing.join(', ')}` : 'no parseable notebook' }
        }
      },
      // A01: the values this reply would write (decoded from the notebook's JSON, as written below) pass the identity
      // check too, so an escaped violation is rejected before anything is written.
      persistedTexts: text => {
        const notes = extractNotes(text, requested)
        const out = []
        for (const [key] of wanted) {
          let value
          try { value = normalizeValue(notes[key]) } catch { continue } // refused values are not written
          if (value !== undefined) out.push(...(Array.isArray(value) ? value : [value]).map(String))
        }
        return out
      },
      onAttempt: ({ attempt, outcome, text, callId, detail }) => {
        if (outcome === 'accepted') return // recorded below with the field results
        lastRejection = outcome === 'rejected_identity' ? 'identity' : 'format'
        const stepOutcome = outcome === 'rejected_validation' ? 'rejected_format' : outcome
        if (!this.#step(runId, round.round, attempt, callId, { system, user }, text, stepOutcome, detail, null)) {
          this.#unrecorded({ runId, round: round.round, attempt, callId, outcome: stepOutcome, fieldsWritten: 0 })
        }
      },
    })
    if (result.status === 'error') return result.errorCode ?? 'INTERNAL'
    if (result.status !== 'accepted') return lastRejection
    {
      const res = { text: /** @type {string} */ (result.text), callId: this.guarded.audit(result.taskId).find(a => a.outcome === 'accepted')?.model_call_id ?? null }
      const attempt = result.attempts
      // O-06: an acceptable result that arrives after this process lost the run writes nothing (each first fill is
      // owner-checked inside its transaction; a refused one is recorded by the store) and is not recorded as a step;
      // the trace links the diagnostic acceptance (generation_attempts) to the run and says how many fields were
      // first-filled from it while the run was still owned.
      const unrecordedResult = (/** @type {number} */ fieldsWritten) => this.#unrecorded({ runId, round: round.round, attempt, callId: res.callId, taskId: result.taskId, outcome: 'accepted', fieldsWritten })
      const notes = extractNotes(res.text, requested)
      const formed = {}
      const unknownKeys = []
      const refused = {}
      for (const [key, [layer, field]] of wanted) {
        let value
        try { value = normalizeValue(notes[key]) } catch (e) { refused[key] = /** @type {Error} */ (e).message; continue }
        if (value === undefined) { unknownKeys.push(key); continue }
        try {
          this.persona.formationWriter().fillUnknown(layer, field, value, {
            reason: `first-person self-reflection, formation round ${round.round}`,
            source: `formation:${runId}:r${round.round}`,
            precondition: () => !lost.aborted && this.#owns(runId), // A21-a2, R3-01: checked inside the write transaction
          })
          formed[key] = value
          known[key] = value
          tally.formed++
        } catch (e) {
          if (e instanceof PersonaPermissionError && e.code === 'precondition-failed') unrecordedResult(Object.keys(formed).length)
          if (e instanceof PersonaPermissionError) refused[key] = e.code
          else throw e
        }
      }
      const ignored = Object.keys(notes).filter(k => !(k in round.keys))
      const repeats = findVerbatimRepeats(formed, known)
      const detail = [ignored.length > 0 ? `ignored keys: ${ignored.join(', ')}` : null,
        repeats.length > 0 ? `verbatim repeats (audit only, values kept): ${repeats.map(r => `${r.key}←${r.from}`).join(', ')}` : null].filter(Boolean).join('; ') || null
      if (!this.#step(runId, round.round, attempt, res.callId, { system, user }, res.text, 'accepted', detail, { formed, unknown: unknownKeys, refused })) {
        unrecordedResult(Object.keys(formed).length)
      }
      return 'ok'
    }
  }

  /**
   * O-06: an attempt or result that cannot be recorded as a formation step because this process no longer owns the run
   * is traced (run, round, attempt, model call, guarded task, outcome, fields first-filled from it before the loss) in
   * the maintenance records, and the run stops.
   * @param {{ runId: string, round: number, attempt: number, callId?: string | null, taskId?: string | null, outcome: string, fieldsWritten: number }} info
   * @returns {never}
   */
  #unrecorded({ runId, round, attempt, callId = null, taskId = null, outcome, fieldsWritten }) {
    const detail = { runId, round, attempt, modelCallId: callId, ...(taskId === null ? {} : { taskId }), outcome, fieldsWritten, reason: 'ownership-lost' }
    this.db.prepare('INSERT INTO maintenance_records (id, created_at, action, cause, detail_json) VALUES (?, ?, ?, NULL, ?)')
      .run(this.newId(), this.clock().toISOString(), 'formation_step_unrecorded', JSON.stringify(detail))
    throw new RunOwnershipLost(runId)
  }

  /**
   * @param {string} runId @param {number} round @param {number} attempt @param {string | null} callId
   * @param {{ system: string | null, user: string | null }} request @param {string | null} response
   * @param {string} outcome @param {string | null} detail
   * @param {{ formed: object, unknown: string[], refused: object } | null} fields
   * @returns {boolean} whether the step was recorded (false: this process no longer owns the run)
   */
  #step(runId, round, attempt, callId, request, response, outcome, detail, fields) {
    // A21-a2: a step is recorded only while this process owns the run (check and insert in one statement).
    return this.db.prepare(`INSERT INTO formation_steps (id, run_id, round, attempt, created_at, model_call_id, request_json, response_text, outcome, detail, formed_json, unknown_json, refused_json)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM formation_runs WHERE id = ? AND status = 'running' AND owner_token = ?)`).run(this.newId(), runId, round, attempt, this.clock().toISOString(), callId,
      JSON.stringify(request), response, outcome, detail,
      fields ? JSON.stringify(fields.formed) : null, fields ? JSON.stringify(fields.unknown) : null, fields ? JSON.stringify(fields.refused) : null,
      runId, this.processToken).changes > 0
  }

  /** Read-only audit of one run for the management side. @param {string} runId */
  report(runId) {
    return {
      run: this.db.prepare('SELECT * FROM formation_runs WHERE id = ?').get(runId),
      steps: this.db.prepare('SELECT id, round, attempt, created_at, model_call_id, outcome, detail, formed_json, unknown_json, refused_json FROM formation_steps WHERE run_id = ? ORDER BY round, attempt').all(runId),
    }
  }
}
