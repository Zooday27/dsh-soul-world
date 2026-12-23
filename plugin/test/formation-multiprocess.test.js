// F-2: formation run ownership across processes (real child processes, file database, no network).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../src/storage/database.js'
import { PersonaStore } from '../src/persona/store.js'
import { OutputIdentityGuard } from '../src/identity/output-guard.js'
import { ModelGateway } from '../src/model/gateway.js'
import { FormationFlow } from '../src/formation/flow.js'
import { ROUNDS } from '../src/formation/prompts.js'

const RACE = fileURLToPath(new URL('./fixtures/formation-race-child.mjs', import.meta.url))
const STALE = fileURLToPath(new URL('./fixtures/formation-stale-owner-child.mjs', import.meta.url))
const LIMIT = { timeout: 60_000 }

/**
 * One last-in-first-out cleanup stack per test, run as a single after-hook:
 * children are killed and databases closed before the temp directory is removed.
 * @param {import('node:test').TestContext} t
 */
function harness(t) {
  /** @type {(() => unknown)[]} */
  const stack = []
  t.after(async () => { while (stack.length > 0) { try { await stack.pop()() } catch { /* best effort */ } } })
  return (/** @type {() => unknown} */ f) => { stack.push(f) }
}

function tempDb(defer) {
  const dir = mkdtempSync(join(tmpdir(), 'soulworld-mp-'))
  defer(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'soulworld.db')
  openDatabase(path).close()
  return { dir, path }
}

function child(dbPath, goFile, defer, script = RACE, extra = ['200']) {
  const c = spawn(process.execPath, [script, dbPath, goFile, ...extra], { stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = []
  const waiters = []
  c.stdout.setEncoding('utf8').on('data', d => {
    for (const l of d.split('\n').filter(Boolean)) { lines.push(l); for (const w of waiters.splice(0)) w() }
  })
  const until = pred => new Promise((resolve, reject) => {
    const check = () => (pred(lines) ? resolve(lines) : waiters.push(check))
    c.on('exit', code => reject(new Error(`child exited (${code}) with ${lines.join(',')}`)))
    check()
  })
  const kill = () => new Promise(resolve => {
    if (c.exitCode !== null || c.signalCode !== null) return resolve(undefined) // already exited: no exit event will come
    c.removeAllListeners('exit')
    c.on('exit', resolve)
    c.kill('SIGKILL')
  })
  defer(kill)
  return { c, lines, until, kill }
}

function local(dbPath, defer, extra = {}) {
  const db = openDatabase(dbPath)
  defer(() => db.close())
  const persona = new PersonaStore(db)
  persona.initialize()
  const llm = { listProviders: () => [{ id: 'deepseek-official' }], stream: () => (async function* () { yield { type: 'finish', reason: { kind: 'stop' } } })() }
  const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db }), guard: new OutputIdentityGuard(db), ...extra })
  return { db, flow }
}

test('process B never interrupts a run that live process A is executing; after A dies, B recovers it', LIMIT, async t => {
  const defer = harness(t)
  const { dir, path } = tempDb(defer)
  const go = join(dir, 'go')
  const a = child(path, go, defer)
  await a.until(l => l.includes('ready'))
  writeFileSync(go, '')
  await a.until(l => l.includes('claimed'))
  const { db, flow } = local(path, defer)
  assert.deepEqual(flow.recoverInterrupted(), [], 'A is alive and heartbeating')
  await assert.rejects(flow.run(), /already in progress/)
  assert.equal(db.prepare("SELECT count(*) AS n FROM formation_runs WHERE status = 'running'").get().n, 1)
  const owner = db.prepare("SELECT owner_pid, owner_host FROM formation_runs WHERE status = 'running'").get()
  assert.equal(owner.owner_pid, a.c.pid)
  assert.equal(owner.owner_host, hostname())
  await a.kill()
  const recovered = flow.recoverInterrupted()
  assert.equal(recovered.length, 1)
  const audit = JSON.parse(db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'formation_run_interrupted'").get().detail_json)
  assert.equal(audit.reason, 'owner-process-gone')
  assert.equal(audit.ownerPid, a.c.pid)
})

test('two processes racing to start: exactly one claims the run, the other is refused', LIMIT, async t => {
  const defer = harness(t)
  const { dir, path } = tempDb(defer)
  const go = join(dir, 'go')
  const a = child(path, go, defer)
  const b = child(path, go, defer)
  await Promise.all([a.until(l => l.includes('ready')), b.until(l => l.includes('ready'))])
  writeFileSync(go, '')
  const final = x => x === 'claimed' || x === 'refused' || x.startsWith('error')
  const done = l => l.some(final)
  const [la, lb] = await Promise.all([a.until(done), b.until(done)])
  const outcomes = [la.find(final), lb.find(final)].sort()
  assert.deepEqual(outcomes, ['claimed', 'refused'])
  const { db } = local(path, defer)
  assert.equal(db.prepare('SELECT count(*) AS n FROM formation_runs').get().n, 1, 'only one run row was created')
})

test('liveness rules: expired heartbeat (pid reuse), remote host, legacy rows', LIMIT, t => {
  const defer = harness(t)
  const { path } = tempDb(defer)
  const now = new Date('2026-11-21T00:00:00Z')
  const { db, flow } = local(path, defer, { clock: () => now, leaseMs: 30_000, isAlive: () => true })
  const ins = (id, pid, host, token, beatAgoMs) => db.prepare(`INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version, owner_pid, owner_host, owner_token, heartbeat_at)
    VALUES (?, ?, 'running', 'p', 'm', 'v', ?, ?, ?, ?)`).run(id, now.toISOString(), pid, host, token, beatAgoMs === null ? null : new Date(now.getTime() - beatAgoMs).toISOString())
  ins('same-host-fresh', 4242, hostname(), 'other-token-1', 1_000)
  ins('same-host-stale', 4243, hostname(), 'other-token-2', 120_000)
  ins('remote-fresh', 1, 'another-machine', 'other-token-3', 5_000)
  ins('remote-stale', 1, 'another-machine', 'other-token-4', 300_000)
  ins('legacy', null, null, null, null)
  const recovered = flow.recoverInterrupted().sort()
  assert.deepEqual(recovered, ['legacy', 'remote-stale', 'same-host-stale'])
  const reasons = Object.fromEntries(db.prepare("SELECT detail_json FROM maintenance_records WHERE action = 'formation_run_interrupted'").all()
    .map(r => JSON.parse(r.detail_json)).map(d => [d.runId, d.reason]))
  assert.deepEqual(reasons, { 'same-host-stale': 'heartbeat-expired', 'remote-stale': 'heartbeat-expired', legacy: 'no-owner-recorded' })
})

test('A21-a2 ①: a heartbeat landing between recovery\'s observation and its update keeps the run', LIMIT, t => {
  const defer = harness(t)
  const { path } = tempDb(defer)
  const now = new Date('2026-11-21T00:00:00Z')
  const owner = openDatabase(path) // the owner's own connection
  defer(() => owner.close())
  owner.prepare(`INSERT INTO formation_runs (id, started_at, status, provider, model, prompt_version, owner_pid, owner_host, owner_token, heartbeat_at)
    VALUES ('r1', ?, 'running', 'p', 'm', 'v', 4242, ?, 'owner-token', ?)`).run(now.toISOString(), hostname(), new Date(now.getTime() - 60_000).toISOString())
  // The owner's heartbeat lands after recovery has read the row (expired by then) and before recovery updates it.
  const beat = () => owner.prepare("UPDATE formation_runs SET heartbeat_at = ? WHERE id = 'r1' AND status = 'running'").run(now.toISOString())
  const { db, flow } = local(path, defer, { clock: () => now, leaseMs: 30_000, isAlive: () => { beat(); return true } })
  assert.deepEqual(flow.recoverInterrupted(), [], 'the observation no longer held at the update')
  assert.deepEqual({ ...db.prepare("SELECT status, heartbeat_at FROM formation_runs WHERE id = 'r1'").get() }, { status: 'running', heartbeat_at: now.toISOString() })
  assert.equal(db.prepare("SELECT count(*) AS n FROM maintenance_records WHERE action = 'formation_run_interrupted'").get().n, 0)
  // With no heartbeat in between, the same kind of observation still leads to recovery.
  const later = new Date(now.getTime() + 60_000)
  const { flow: next } = local(path, defer, { clock: () => later, leaseMs: 30_000, isAlive: () => true })
  assert.deepEqual(next.recoverInterrupted(), ['r1'])
})

test('A21-a2 ②③④: after a takeover the old owner writes no field, end state, step or snapshot; the new owner runs; earlier first fills stay', LIMIT, async t => {
  const defer = harness(t)
  const { dir, path } = tempDb(defer)
  const release = join(dir, 'release')
  const old = child(path, release, defer, STALE, [])
  await old.until(l => l.includes('waiting')) // round 1 formed; the round-2 model call is in flight
  const db = openDatabase(path)
  defer(() => db.close())
  const persona = new PersonaStore(db)
  const taken = db.prepare("SELECT id FROM formation_runs WHERE status = 'running'").get()
  assert.ok(taken, 'the old owner holds a running run')
  assert.equal(persona.read().core_identity.name.value, '先前名', 'first fill made while it owned the run')
  // The old owner sends no heartbeat (as if suspended past its lease): judged gone and taken over.
  const nulls = i => Object.fromEntries(Object.keys(ROUNDS[i].keys).map(k => [k, null]))
  const notebook = '```json\n' + JSON.stringify({ ...nulls(0), ...nulls(1), ...nulls(2) }) + '\n```'
  const llm = { listProviders: () => [{ id: 'deepseek-official' }], stream: () => (async function* () { yield { type: 'text-delta', text: notebook }; yield { type: 'finish', reason: { kind: 'stop' } } })() }
  const flow = new FormationFlow({ db, persona, gateway: new ModelGateway({ llm, db }), guard: new OutputIdentityGuard(db),
    clock: () => new Date(Date.now() + 10 * 60_000), leaseMs: 30_000 })
  assert.deepEqual(flow.recoverInterrupted(), [taken.id])
  const closed = { ...db.prepare('SELECT status, error_code, finished_at, fields_formed FROM formation_runs WHERE id = ?').get(taken.id) }
  assert.equal(closed.status, 'failed')
  assert.equal(closed.error_code, 'INTERRUPTED')
  // ③ normal takeover: the new owner's run proceeds (every answer "not known yet").
  assert.equal((await flow.run()).status, 'completed')
  // The old owner now receives its late round-2 reply.
  writeFileSync(release, '')
  const lines = await old.until(l => l.some(x => x.startsWith('done') || x.startsWith('error')))
  assert.ok(lines.includes('done failed'), lines.join(','))
  // ② nothing from the old owner after the takeover.
  const p = persona.read()
  for (const [key, [layer, field]] of Object.entries(ROUNDS[1].keys)) assert.equal(p[layer][field].status, 'unknown', key)
  assert.deepEqual({ ...db.prepare('SELECT status, error_code, finished_at, fields_formed FROM formation_runs WHERE id = ?').get(taken.id) }, closed, 'end state as the takeover recorded it')
  assert.deepEqual(db.prepare('SELECT round, outcome FROM formation_steps WHERE run_id = ? ORDER BY round, attempt').all(taken.id).map(r => `${r.round}:${r.outcome}`), ['1:accepted'])
  assert.equal(db.prepare('SELECT count(*) AS n FROM persona_snapshots').get().n, 0, 'no snapshot from the old owner')
  const refusal = db.prepare("SELECT source FROM persona_write_refusals WHERE code = 'precondition-failed'").get()
  assert.equal(refusal?.source, `formation:${taken.id}:r2`, 'the refused late write stays as a diagnostic')
  // ④ the first fill made before the interruption keeps its value and record.
  assert.equal(p.core_identity.name.value, '先前名')
  assert.ok(persona.listChanges().some(c => c.field === 'name' && c.source === `formation:${taken.id}:r1`))
})
