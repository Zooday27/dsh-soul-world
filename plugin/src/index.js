import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { FormationFlow } from './formation/flow.js'
import { admitDatabase, openDatabase, DatabaseOpenError, REQUIRED_NODE } from './storage/database.js'
import { BackupService } from './storage/backup.js'
import { PersonaStore } from './persona/store.js'
import { MaintenanceModule } from './maintenance/maintenance.js'
import { ChatStore } from './chat/chat-store.js'
import { VendorPolicyRegistry } from './identity/vendor-policy.js'
import { ComplianceDisclosure, registeredDisclosureTexts } from './identity/disclosure.js'
import { OutputIdentityGuard } from './identity/output-guard.js'
import { ModelGateway } from './model/gateway.js'
import { platformProtector } from './security/protector.js'
import { openPhase2, openPhase3, openPhase4, openPhase5, openPhase6 } from './phase2/runtime.js'
import { mountTrial } from './phase6/host.js'
import { mountNative } from './native/mount.js'

export { openPhase2, openPhase3, openPhase4, openPhase5, openPhase6 }
export { loopback } from './phase6/channel.js'
export { deepSeekConnection } from './model/deepseek.js'
export { createSeedream, generateImage } from './model/seedream.js'
export { openDiscordBot } from './discord/session.js'
export { offlineFixture } from './phase2/safety.js'
export { mockProvider } from './exploration/mock.js'
export { readingProvider, httpProvider } from './exploration/providers.js'

export const name = 'dsh-soul-world'
// The host provider owns credentials. The legacy formation entry still
// waits for the credentials service before it can initiate a request.
export const inject = ['llm']

/** Live components per plugin context; later phases read them from here. */
export const runtimes = new WeakMap()

/**
 * Resolve the data directory. Soul World refuses to fall back to the default
 * `~/.dsh` so it can never write into the Desktop home by accident (D-55, T-03).
 * @param {{ dataDir?: string }} config
 * @returns {string}
 */
export function resolveDataDir(config) {
  if (typeof config?.dataDir === 'string' && config.dataDir !== '') return config.dataDir
  const home = process.env.DSH_HOME
  if (typeof home !== 'string' || home === '') {
    throw new Error('dsh-soul-world: set DSH_HOME (isolated runtime) or the row config dataDir; refusing to use ~/.dsh')
  }
  return join(home, 'soulworld')
}

/**
 * What an open refused after admission did before the refusal (R2-06, R3-04), from the refusal's own record: the file
 * it created, the journal mode switch of the header, whether the startup steps ran, and the outcome of the open's
 * transaction (a completed rollback, or uncertain). No path and no error message.
 * @param {DatabaseOpenError} error
 */
function refusedOpenReport(error) {
  const file = error.created
    ? (error.wrote ? 'a new database file was created and its header switched to WAL journal mode (both remain)' : 'a new, empty database file was created (it remains)')
    : error.wrote ? 'the database header was switched to WAL journal mode'
      : error.transaction === 'none' ? 'nothing was written to the database file'
        : error.transaction === 'rolled-back' ? 'nothing was committed to the database file' : undefined
  const work = error.startupRan
    ? (error.transaction === 'rolled-back'
      ? "the startup steps ran, but the final commit failed and SQLite rolled back the open's transaction (migrations and startup writes)"
      : "the startup steps ran, but the final commit failed and SQLite ended the open's transaction itself, so whether its migrations and startup writes were committed is uncertain")
    : error.transaction === 'rolled-back' ? 'no startup step ran; the migrations were rolled back'
      : error.transaction === 'uncertain' ? "no startup step ran; SQLite ended the migrations' transaction itself, so whether it was committed is uncertain"
        : 'no startup step ran'
  return [file, work].filter(Boolean).join('; ')
}

/**
 * The opt-in synthetic runtimes expose the same direct text callback.
 * Without it, keep the Phase 1 entry and its own database unchanged.
 * @param {any} ctx - Cordis context.
 * @param {{ dataDir?: string, phase2?: object, phase3?: object, phase4?: object, phase5?: object, formation?: { run?: boolean, reportPath?: string } }} [config] - row config.
 */
export function apply(ctx, config = {}) {
  if (Object.hasOwn(config,'native')) {
    if (Object.keys(config).length!==1) throw Error('Choose a single runtime')
    return ctx.inject(['agents','agentLoop','systemPrompt','tools'],host=>mountNative(host,config.native,runtimes))
  }
  if (Object.hasOwn(config,'phase6')) {
    if (Object.keys(config).length !== 1) throw new Error('Choose a single runtime')
    return mountTrial(ctx,config.phase6,runtimes)
  }
  // Opt-in only. Never attach the legacy database, backup tooling, implicit
  // provider or formation task to a synthetic installation.
  const factories = { phase2: openPhase2, phase3: openPhase3, phase4: openPhase4, phase5: openPhase5 }
  const phases = Object.keys(factories).filter(k => config[k] !== undefined)
  if (phases.length) {
    if (phases.length !== 1) throw new Error('Choose a single runtime')
    const [phase] = phases
    ctx.effect(() => {
      const options = config[phase]
      const connection = options?.connection
      const runtime = factories[phase](connection?.useHost === true
        ? { ...options, connection: { ...connection, llm: ctx.llm } }
        : options)
      runtimes.set(ctx, { [phase]: runtime, onText: runtime.onText })
      return () => { runtimes.delete(ctx); runtime.close() }
    })
    return
  }
  if (typeof ctx.inject==='function') return ctx.inject(['credentials'],host=>mountLegacy(host,config))
  return mountLegacy(ctx,config)
}

function mountLegacy(ctx,config) {
  const dataDir = resolveDataDir(config)
  ctx.effect(() => {
    const dbPath = join(dataDir, 'soulworld.db')
    // A16: integrity is judged before anything may write (open, initialize, checks, recovery, snapshot, formation).
    const admission = admitDatabase(dbPath)
    if (!admission.admitted) {
      // Restricted start: nothing is opened, initialized, recovered, snapshotted or formed, and nothing is recorded
      // in the database; restore is not part of this start. Status and counts go to process output only.
      const code = admission.code ? `, ${admission.code}` : ''
      const detail = admission.messages ? `, ${admission.messages.length} integrity message(s)` : ''
      // R2-09: a runtime without the in-memory check is reported with the required versions (no file was read).
      const runtime = admission.state === 'runtime-unsupported' ? `; Node.js ${process.version} lacks node:sqlite DatabaseSync.deserialize, Soul World requires Node.js ${REQUIRED_NODE}` : ''
      console.error(`[dsh-soul-world] restricted start (admission): database not admitted (${admission.state}${code}${detail}); nothing was opened or written${runtime}`)
      runtimes.set(ctx, { restricted: true, state: admission.state })
      return () => { runtimes.delete(ctx) }
    }
    /**
     * Startup writes (R2-01): run by openDatabase inside the transaction that holds the write lock from the A16 binding
     * through the migrations, and committed with them before it returns; if a step fails, all of it is rolled back and
     * the start fails with that error. Module construction writes nothing to the database.
     * @param {import('node:sqlite').DatabaseSync} d
     */
    const startup = d => {
      const persona = new PersonaStore(d)
      persona.initialize()
      const maintenance = new MaintenanceModule(d)
      const findings = maintenance.runChecks()
      // A05: the startup baseline is built only while no finding is open in the database (including any just
      // recorded); otherwise it is skipped with the reason recorded, and there is no restore point until the
      // findings are handled (manual handling is authorized separately).
      const baselineSkipped = maintenance.lastValidSnapshot() === null && maintenance.snapshotIfClean('startup baseline') === null
      const chat = new ChatStore(d)
      const policies = new VendorPolicyRegistry(d)
      const disclosure = new ComplianceDisclosure({ db: d, policies, chat })
      const outputGuard = new OutputIdentityGuard(d)
      const backups = new BackupService({ db: d, dataDir, protector: platformProtector('backup-key') })
      // A04-b: the gateway receives every registered disclosure text as stored, empty and whitespace-only ones included,
      // so that it reports them as configuration anomalies (they are never used as needles). disclosure.knownTexts()
      // drops empty texts for its own callers and is left unchanged.
      const gateway = new ModelGateway({ llm: ctx.llm, db: d, disclosureTexts: () => registeredDisclosureTexts(d) })
      const formation = new FormationFlow({ db: d, persona, gateway, guard: outputGuard, maintenance })
      const interrupted = formation.recoverInterrupted() // F-2: close runs left `running` by an abnormal exit
      return { persona, maintenance, findings, baselineSkipped, chat, policies, disclosure, outputGuard, backups, gateway, formation, interrupted }
    }
    let db
    /** @type {ReturnType<typeof startup> | undefined} */
    let started
    try {
      db = openDatabase(dbPath, { admission, initialize: d => { started = startup(d) } })
    } catch (error) {
      if (!(error instanceof DatabaseOpenError)) throw error
      // Refused at open, after admission (A16 binding, quick_check, schema, final commit): restricted start as above.
      // Reported: the refusal code, where the open stopped and what it did before (R2-06, R3-04); no path, no message.
      console.error(`[dsh-soul-world] restricted start (open, after admission): database refused at open (${error.code}, at ${error.phase}); ${refusedOpenReport(error)}`)
      runtimes.set(ctx, { restricted: true, state: error.code })
      return () => { runtimes.delete(ctx) }
    }
    const { persona, maintenance, findings, baselineSkipped, chat, policies, disclosure, outputGuard, backups, gateway, formation, interrupted } =
      /** @type {ReturnType<typeof startup>} */ (started)
    if (baselineSkipped) console.warn('[dsh-soul-world] no startup baseline snapshot: maintenance findings are open; manual handling needed')
    if (interrupted.length > 0) console.info(`[dsh-soul-world] closed ${interrupted.length} interrupted formation run(s)`)
    runtimes.set(ctx, { db, persona, maintenance, chat, policies, disclosure, outputGuard, backups, gateway, formation })
    // Counts only; no personality, chat or credential content is logged.
    console.info(`[dsh-soul-world] ready: schema current, personality initialized, maintenance findings ${findings.length}`)
    let disposed = false
    const controller = new AbortController()
    // Formation starts only when explicitly requested by row config (Phase 1 step 8 runs); never on a normal start (IDN-006).
    if (config.formation?.run === true) {
      ;(async () => {
        const providers = ctx.llm.listProviders?.().map(p => ({ id: p.id })) ?? []
        const { runId, status } = await formation.run({ signal: controller.signal })
        if (disposed) return
        const report = { runId, status, providers, ...formation.report(runId),
          modelCalls: db.prepare("SELECT id, purpose, provider, model, started_at, finished_at, outcome, attempts, input_tokens, output_tokens, error_code FROM model_calls WHERE purpose = 'formation' ORDER BY started_at").all() }
        if (typeof config.formation.reportPath === 'string') writeFileSync(config.formation.reportPath, JSON.stringify(report, null, 2))
        console.info(`[dsh-soul-world] formation run finished: ${status}`)
      })().catch(e => { console.error(`[dsh-soul-world] formation run error: ${e?.code ?? e?.message ?? 'unknown'}`) })
    }
    return () => {
      disposed = true
      controller.abort()
      runtimes.delete(ctx)
      db.close()
    }
  })
}
