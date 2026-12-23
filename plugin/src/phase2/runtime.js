import { createHash, randomUUID } from 'node:crypto'
import { OutputIdentityGuard } from '../identity/output-guard.js'
import { registeredDisclosureTexts } from '../identity/disclosure.js'
import { matchShadow } from '../model/gateway.js'
import { textBridge, peerBinding } from '../chat/text-bridge.js'
import { adopted, openLedger, requireWorld, WorldError } from './ledger.js'
import { authorize, recall, reviewAt, snapshot, validId } from './policy.js'
import { analyzeHistory } from './history.js'
import { compose, respond, verifyReply } from './reply.js'
import { containsSecret, maskedTurn } from '../security/secret-scan.js'
import { checkNarrative, fixtureOf, syntheticClass, personalClass, archiveClass } from './safety.js'
import { explorationWindow } from '../exploration/window.js'
import { interactionEngine, timing, spoken } from '../phase5/interaction.js'
import { conversationContext, journal, protectedRow, rememberSpeech, screenArchive } from '../phase5/context.js'
import { ownerTools, suspended } from '../phase5/owner.js'
import { localDialogue } from '../phase5/voice.js'
import { resolveTrialModel } from '../model/deepseek.js'
import { flash } from '../model/official.js'
import { nativeJournal } from '../native/journal.js'
import { zone } from '../native/heart.js'
import { channelOf } from '../phase6/channel.js'
import { messageRouter, waitingForInbox, recentReplies } from '../phase6/router.js'
import { trialPersona } from '../phase6/personas.js'
import { batchFor, internal } from '../phase4/records.js'
import { updateIndex } from '../phase4/maintenance.js'
import { lifeEngine } from '../phase4/life.js'
import { insertItem, localCognition } from './writer.js'

import { datedHistory, isJournalRow, journalEvidence, readers, socialConfig, stageJournal } from '../phase3/journal.js'

export { WorldError }

function checkText(text) {
  requireWorld(typeof text === 'string' && text.isWellFormed() && text.trim() &&
    text.length <= 8192 && !text.includes('\0'), 'INVALID_TEXT')
  requireWorld(!containsSecret(text), 'RESTRICTED_INPUT')
}

// Fail closed on misspelled permission keys. Only own data properties are options.
function parameters(options, allowed) {
  requireWorld(options && Object.getPrototypeOf(options) === Object.prototype &&
    Reflect.ownKeys(options).every(k => allowed.includes(k) &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(options, k), 'value')), 'OPTIONS')
  return options
}

function flag(value) {
  requireWorld(typeof value === 'boolean', 'INVALID_FLAG')
  return value
}

function record(row) {
  return Object.freeze({ id: row.id, kind: row.kind, text: row.body, version: row.born,
    previous: row.prior, noCloud: row.flags.tainted, current: row.current && !row.past,
    historical: row.past, at: row.imported ? row.occurred : row.created })
}

function rowWrite(row) {
  return (db, seq, operation) => insertItem(db, [row.id, row.kind, row.text,
    JSON.stringify(row.inputs), JSON.stringify(row.controls), Number(row.noCloud),
    row.thread ?? row.id, row.prior ?? null, row.origin ?? null, row.created ?? Date.now(), seq,
    row.material, row.occurred ?? null], row.callId, isJournalRow(row) ? operation : null)
}

function writeAll(rows) {
  return (db, seq, operation) => {
    for (const row of rows) rowWrite(row)(db, seq, operation)
  }
}

function append(view, kind, text, opts, material) {
  const id = view.rows.size + 1
  const { inputs = [], controls = [], noCloud = false } = opts
  requireWorld(validId(id) && Array.isArray(inputs) && Array.isArray(controls) &&
    inputs.length + controls.length <= 64 && [...inputs, ...controls].every(validId) &&
    new Set([...inputs, ...controls]).size === inputs.length + controls.length, 'INPUT')
  flag(noCloud)
  checkText(text)
  for (const n of [...inputs, ...controls]) authorize(view, n)
  const parents = new Set([...inputs, ...controls])
  for (const n of parents) {
    for (const p of view.graph.edges.get(n)) parents.add(p)
    requireWorld(parents.size < 128, 'LINEAGE_LIMIT')
  }
  for (const n of [...inputs, ...controls]) material |= view.rows.get(n).classification
  return { id, kind, text, inputs, controls, noCloud, material }
}

// Trusted application boundary for one synthetic persona. A service adapter
// may be installed at construction only. No environment or account discovery.
export function openPhase2(options) { return openWorld(options, null) }

export function openPhase3(options = {}) { return openWorld(options, socialConfig(options)) }

export function openPhase4(options = {}) {
  const { scheduler = true, downtime = 'unknown' } = options
  requireWorld(typeof scheduler === 'boolean' && ['unknown','process','host'].includes(downtime), 'OPTIONS')
  return openWorld(options, socialConfig(options), { timer: scheduler, downtime })
}

// The dedicated DSH profile supplies a real host agent, never a substitute
// chat completion or an offline-cognition fixture. One installation per peer.
// contact is the way to the owner. With it her days are her own DSH turns, so
// the built-in episode author stays silent.
export function openNativeWorld({directory,create,peerId,clock=Date.now,scheduler=true,contact}) {
  const world=openWorld({directory,create,peerId,synthetic:true},socialConfig({clock}),
    {timer:scheduler,downtime:'process',author:!contact},null,{contact})
  try {
    if (create) {
      world.createPersona('私人生活记录')
      world.life.start({offset:480})
    }
    requireWorld(world.get(1).text==='私人生活记录','PEER')
    world.native.check()
    return world
  } catch (e) {world.close();throw e}
}

// The Desktop store receives only explicit tool writes. No trial character,
// DSH transcript, demo calendar or plugin-owned model connection.
export function openDesktopJournal(directory, create, peerId, alive) {
  const world=openWorld({directory,create,peerId},socialConfig({}),null,null,{desktop:true,alive})
  try {
    if (create) world.createPersona('私人生活记录')
    world.native.check()
    return {journal:world.native,close:world.close}
  } catch (error) { world.close(); throw error }
}

// The same store as the Desktop plugin, for a chat that the plugin carries
// itself. Her days are DSH turns here too, so there is no built-in calendar,
// and every row has the one kind that each version of the plugin can read.
export function openSharedWorld({directory,clock=Date.now,scheduler=true,contact,alive}) {
  const world=openWorld({directory,peerId:adopted},socialConfig({clock}),null,null,{contact,alive,personal:true,timer:scheduler})
  try {
    requireWorld(world.get(1).text==='私人生活记录','PEER')
    world.native.check()
    return world
  } catch (e) {world.close();throw e}
}

export function openPhase5(options = {}) {
  const { scheduler = true, downtime = 'unknown', send, connection = localDialogue(), exploration } = options
  requireWorld(exploration?.enabled === undefined || typeof exploration.enabled === 'boolean','OPTIONS')
  requireWorld(typeof scheduler === 'boolean' && ['unknown','process','host'].includes(downtime) &&
    (send === undefined || (options.peerId && typeof send === 'function')) &&
    (!connection || fixtureOf(connection.llm)), 'OPTIONS')
  return openWorld({ ...options, connection }, socialConfig(options), { timer:scheduler, downtime },
    { send, exploration:exploration?.enabled === false ? null : exploration })
}

// Dedicated trial installations. No arbitrary history, host agent, model
// override, account change or silent upgrade of an offline store to cloud.
export function openPhase6(options = {}) {
  const {directory,create = false,synthetic,channel,connection,persona = 'paint',
    clock, scheduler = false} = parameters(options, ['directory','create','synthetic',
      'channel','connection','persona','clock','scheduler'])
  requireWorld(synthetic === true, 'SYNTHETIC_ONLY')
  requireWorld(typeof scheduler === 'boolean','OPTIONS')
  const port = channelOf(channel)
  const character = trialPersona(persona)
  const model = connection == null ? localDialogue() : resolveTrialModel(connection)
  const domain = port.protocol === 'wx' ? 'phase6' : 'phase6-' + port.protocol
  const bind = name => createHash('sha256').update(JSON.stringify([domain,port.accountId,
    port.ownerId,character,model.provider,name,model.endpoint])).digest('hex')
  const binding = bind(model.model)
  // Preserve the original binding for pre-normalization Discord stores.
  // The legacy spelling below is used only for a local digest, never HTTP.
  const legacy = !create && port.protocol==='discord' && model.provider==='deepseek-official' &&
    model.endpoint==='https://api.deepseek.com/chat/completions'
    ? bind(model.model===flash ? 'deepseek-chat' : flash) : null
  const world = openWorld({directory,create,synthetic,peerId:port.ownerId,connection:model},
    socialConfig({clock}), {timer:scheduler,downtime:'process'},
    {port,binding,legacy,send:port.send,live:connection != null})
  try {
    if (create) {
      world.createPersona(character.bio)
      world.life.start({offset:480})
    }
    requireWorld(world.get(1).text === character.bio,'PEER')
    const router = world.router
    const ready = router.recover()
    return Object.freeze({ character, mode:connection ? 'DeepSeek' : 'offline', ready, router,
      onDirectText:router.receive, ...(port.protocol === 'wx' && {onText:router.receive}),
      onBacklog:router.receiveMany, reflect:world.reflect,
      life:world.life, interaction:world.interaction, status:world.status, views:world.views,
      control:world.control, forbidCloud:world.forbidCloud, forget:world.forget,
      revokeVendor:world.revokeVendor, close:world.close })
  } catch (e) { world.close(); throw e }
}

function openWorld({ directory, create = false, synthetic, connection = null, profile, peerId = null } = {}, social, lifeOptions, chat, native) {
  const personal = !!(native?.desktop || native?.personal)
  requireWorld(synthetic === true || (personal && !connection && !chat && !lifeOptions), 'SYNTHETIC_ONLY')
  const baseline = reviewAt(0, profile)
  requireWorld(baseline.code === 'ACCOUNTED', baseline.code)
  let route = null
  if (connection !== null) {
    const { llm, provider, model, timeout = 5000, attempts = 1, approved } = connection
    requireWorld(approved === true && typeof llm?.listProviders === 'function' &&
      typeof llm.stream === 'function' && [provider, model].every(x => typeof x === 'string' &&
        /^[\w.-]{1,64}$/.test(x)) && Number.isInteger(timeout) && timeout >= 10 && timeout <= 60000, 'NOT_READY')
    requireWorld(Number.isInteger(attempts) && attempts >= 1 && attempts <= 3, 'BUDGET')
    route = Object.freeze({ llm, model, provider, timeout, attempts, approved, fixture: fixtureOf(llm),
      trial: chat?.live === true })
  }
  const fixture = route?.fixture
  const sourceClass = native && !personal || fixture || route?.trial ? syntheticClass : personalClass
  if (social) social.material = sourceClass
  const own = personal ? personalClass : syntheticClass
  const ledger = openLedger(directory, create, peerId === adopted ? adopted : peerBinding(chat?.binding ?? peerId),
    !!social, !!lifeOptions, !!chat || !!native && !personal,
    chat?.legacy ? peerBinding(chat.legacy) : undefined)
  const guard = new OutputIdentityGuard(ledger.main)
  const controller = new AbortController()
  let pending = null
  let closed = false

  function read(fn) {
    return ledger.lock(cut => fn(snapshot({ ...cut, own })))
  }
  function modify(kind, target, prepare, ref = 0) {
    pending = null
    if (personal && kind === 'INTERACT') kind = 'SOCIAL'
    return ledger.change(kind, target, cut => prepare({ ...cut, own }), ref)
  }
  function turnWrite(view, row, packet, result) {
    if (!social) return rowWrite(row)
    row.created = social.now()
    const staged = [row]
    stageJournal(view, staged, [{ ...row, actor: 'owner' }], social, validateRole)
    if (chat) {
      const deferred = timing(view, staged, row, social, packet, !!chat.send)
      if (result) result.deferred = deferred
    }
    return writeAll(staged)
  }
  function createRecord(kind, text, options) {
    const operation = kind === 'persona' ? 'PERSONA' : 'TURN'
    return modify(social && kind === 'user' ? (chat ? 'INTERACT' : 'SOCIAL') : operation, 0, cut => {
      const view = snapshot(cut)
      if (kind === 'persona') requireWorld(view.rows.size === 0, 'ALREADY_INITIALIZED')
      else authorize(view, 1)
      const row = append(view, kind, text, options, sourceClass)
      checkNarrative(text)
      if (kind !== 'user') verifyReply(guard, text, '')
      return { write: kind === 'user' ? turnWrite(view, row) : rowWrite(row), result: row.id }
    })
  }
  function validateRole(text, question = '') {
    checkText(text)
    requireWorld(!chat?.port?.sensitive?.(text),'RESTRICTED_INPUT')
    checkNarrative(text)
    verifyReply(guard, text, question)
  }

  // A note for herself. The same rules, but a merely unclear sentence may stay.
  function validateNote(text, question = '') {
    checkText(text)
    checkNarrative(text)
    requireWorld(guard.check(text, { kind:'character', channel:'journal', question, kept:true }).allowed, 'IDENTITY_BLOCKED')
  }

  // Only the registered local fixture authors cognition in this offline
  // build. Public methods accept evidence references, never a proposed body.
  function cognition(previous, options) {
    let callId
    try {
      requireWorld(typeof fixture?.writer === 'function' && typeof options !== 'string', 'WRITER_REQUIRED')
      const revision = previous !== null
      const keys = ['inputs', 'controls', 'noCloud']
      if (!revision) keys.push('kind')
      const { inputs = [], controls = [], noCloud = false, kind = revision ? 'view' : 'memory' } =
        parameters(options, keys)
      requireWorld(Array.isArray(inputs) && Array.isArray(controls) && ['view','memory','summary'].includes(kind) &&
        (!revision || kind === 'view') && inputs.length + controls.length + Number(revision) <= 64, 'INPUT')
      flag(noCloud)
      const ids = revision ? [previous, ...inputs] : [...inputs]
      const influences = [...controls]
      const all = [...ids, ...influences]
      requireWorld(ids.length && all.every(validId) && new Set(all).size === all.length, 'INPUT')
      return modify(revision ? 'REVISE' : 'NOTE', previous ?? 0, cut => {
        const view = snapshot(cut)
        authorize(view, 1)
        const sources = all.map(id => authorize(view, id))
        if (revision) requireWorld(sources[0].kind === 'view', 'NOT_VIEW')
        requireWorld(sources.every(r => r.classification === syntheticClass && r.body !== maskedTurn), 'WRITER_SOURCE')
        // Local M1 still runs a cognition purpose. Do not hand the writer
        // registry text or management flags. Preserve the speaker and era.
        const notices = registeredDisclosureTexts(cut.main).filter(t => t.trim()).map(matchShadow)
        const evidence = sources.map(r => {
          const body = r.social ? journalEvidence(r) : r.body
          checkText(body)
          checkNarrative(body)
          requireWorld(!notices.some(s => matchShadow(body).includes(s)), 'DISCLOSURE_IN_COGNITION')
          return Object.freeze({ id: r.id, kind: r.kind, text: body,
            historical: r.past, at: r.imported ? r.occurred : r.created })
        })
        callId = randomUUID()
        const text = localCognition(cut.main, fixture.writer, kind, {
          action: revision ? 'revise' : 'remember',
          inputs: Object.freeze(evidence.slice(0, ids.length)),
          controls: Object.freeze(evidence.slice(ids.length)),
        }, output => {
          validateRole(output)
          for (const r of sources) if (r.kind === 'user') validateRole(output, r.body)
        }, callId)
        const row = append(view, kind, text, { inputs: ids, controls: influences, noCloud }, syntheticClass)
        row.callId = callId
        if (revision) Object.assign(row, { prior: previous, thread: sources[0].thread })
        return { write: rowWrite(row), result: row.id }
      })
    } catch (error) {
      const failure = error instanceof WorldError ? error : new WorldError('WRITER_REFUSED')
      if (!closed) {
        if (callId) ledger.main.prepare("UPDATE model_calls SET finished_at=?,outcome='refused' WHERE id=? AND outcome IS NULL")
          .run(new Date().toISOString(), callId)
        ledger.main.prepare('INSERT INTO p2_write_refusals(at,reason) VALUES(?,?)').run(Date.now(), failure.code)
      }
      throw failure
    }
  }

  function mark(kind, target) {
    return modify(kind, target, cut => {
      const view = snapshot(cut)
      requireWorld(validId(target), 'TARGET')
      if (kind !== 'VENDOR') {
        const row = view.rows.get(target)
        requireWorld(row?.body != null, 'TARGET')
        requireWorld(!lifeOptions || (!internal(row) && !(chat && protectedRow(row))) || kind === 'NO_CLOUD', 'PROTECTED')
      }
      requireWorld(!view.marks.some(m => m.kind === kind && m.target === target), 'ALREADY_RESTRICTED')
      return { result: view.version }
    })
  }

  function previewHistory(entries, migrate = false) {
    pending = null
    const copy = structuredClone(entries)
    return read(view => {
      authorize(view, 1)
      requireWorld(!migrate || (social && view.rows.size === 1), 'ALREADY_INITIALIZED')
      const dated = migrate ? datedHistory(copy, social.now()) : null
      const origins = ledger.main.prepare('SELECT source,turn FROM p2_origins').all()
      pending = { ...analyzeHistory(view, chat && dated ? screenArchive(dated.rows) : dated?.rows ?? copy, checkText, origins, validateRole), dated }
      return pending.report
    })
  }

  function publishHistory(ticket) {
    const preview = pending
    requireWorld(preview && preview.report.ticket === ticket && preview.chosen.length, 'NO_PREVIEW')
    return modify(preview.dated ? (chat ? 'INTERACT' : 'SOCIAL') : 'IMPORT', 0, cut => {
      const view = snapshot(cut)
      requireWorld(preview.world === view.world && preview.epoch === view.epoch, 'STALE')
      authorize(view, 1)
      const owners = new Map()
      const staged = []
      const build = (item, kind, inputs) => {
        const id = view.rows.size + staged.length + 1
        requireWorld(validId(id), 'LINEAGE_LIMIT')
        staged.push({ id, kind, inputs, noCloud: item.noCloud, controls: [],
          text: item.text, origin: item.turn + ':' + item.key, occurred: preview.dated?.times.get(item.key) ?? item.at,
          material: fixture ? syntheticClass : archiveClass })
        return id
      }
      for (const item of preview.chosen) {
        if (item.speaker === 'OWNER') {
          const id = build(item, 'user', [])
          const group = owners.get(item.turn) ?? []
          group.push(id)
          owners.set(item.turn, group)
        } else {
          const parents = owners.get(item.turn)
          requireWorld(item.speaker === 'ROLE' && parents?.length && parents.length < 64, 'INCOMPLETE_TURN')
          // Recheck B1 and the current disclosure registry at the actual
          // publication boundary. A preview is not a standing write grant.
          for (const n of parents) validateRole(item.text, staged[n - view.rows.size - 1].text)
          build(item, 'reply', [1, ...parents])
        }
      }
      const ids = staged.map(r => r.id)
      if (preview.dated) {
        const completed = social.now()
        requireWorld(completed >= preview.dated.start, 'CLOCK')
        const sources = staged.map(r => ({ ...r, created: r.occurred,
          history: true, actor: r.kind === 'user' ? 'owner' : 'role' }))
        stageJournal(view, staged, sources, social, validateRole, {
          last: sources.at(-1).created, started: preview.dated.start, completed, resumed: completed,
        })
        if (chat) {
          const add = journal(view, staged, social)
          for (const r of sources) rememberSpeech(add,r,r.actor,true)
        }
      }
      return { write(db, seq, operation) {
        const consume = db.prepare('INSERT INTO p2_origins VALUES(?,?,?)')
        for (const [key, turn] of preview.consumed) consume.run(key, turn, seq)
        writeAll(staged)(db, seq, operation)
      }, result: ids }
    })
  }

  // Respect known v2 timestamps and fill only missing dates from
  // the whole admitted sequence, with dates supplied alongside the exact
  // source IDs. No edits, additions, guessed timestamps or partial replay.
  function migrateExisting(timeline) {
    const { rows, times, start } = datedHistory(structuredClone(timeline), social.now())
    return modify('SOCIAL', 0, cut => {
      const view = snapshot(cut)
      requireWorld(view.rows.size === rows.length + 1 && times.size === rows.length, 'ARCHIVE')
      const sources = rows.map(({ key, ...extra }, i) => {
        const r = authorize(view, i + 2)
        requireWorld(!Object.keys(extra).length && validId(key) && /^\d+:\d+$/.test(r.origin) &&
          Number(r.origin.split(':')[1]) === key && ['user','reply'].includes(r.kind), 'ARCHIVE')
        requireWorld(r.occurred === null || r.occurred === times.get(key), 'HISTORY_TIME')
        if (r.kind === 'reply') {
          for (const n of r.inputs.slice(1)) validateRole(r.body, view.rows.get(n).body)
        }
        return { id: r.id, text: r.body, actor: r.kind === 'user' ? 'owner' : 'role',
          created: times.get(key), history: true }
      })
      const completed = social.now()
      requireWorld(completed >= start, 'CLOCK')
      const staged = []
      stageJournal(view, staged, sources, social, validateRole,
        { last: sources.at(-1).created, started: start, completed, resumed: completed })
      return { write: writeAll(staged), result: sources.length }
    })
  }

  async function replyTo(input, options = {}) {
    if (chat) requireWorld(!read(suspended), 'NOT_READY')
    const { context = [], signal, recall: cue } = parameters(options, ['context', 'signal', 'recall'])
    requireWorld(Array.isArray(context) && (cue === undefined || (!context.length &&
      typeof cue === 'string' && cue.trim().length > 0)), 'INPUT')
    const cancel = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
    return respond(ledger, guard, route, input, [...context], cue, cancel, prepare =>
      modify('REPLY', input, cut => {
        const { view, text, inputs } = prepare(cut)
        requireWorld(!chat?.port?.sensitive?.(text),'RESTRICTED_INPUT')
        const row = append(view, 'reply', text, { inputs }, sourceClass)
        if (social) row.created = social.now()
        return { write: rowWrite(row), result: Object.freeze({ id: row.id, text: row.text }) }
      }), social?.now(), chat ? (view, now, take, question, withReading) => {
        if (chat.port) recentReplies(view,take,withReading ? question : null)
        conversationContext(view, now, take, question, withReading)
        life.context(view, now, take)
      } : life?.context, chat?.port?.written)
  }

  function acceptText(origin, text, noCloud, packet) {
    life?.due()
    return modify(chat ? 'INTERACT' : social ? 'SOCIAL' : 'TURN', 0, cut => {
      const view = snapshot(cut)
      authorize(view, 1)
      requireWorld(!cut.main.prepare('SELECT 1 FROM p2_items WHERE origin=?').get(origin), 'DUPLICATE')
      const masked = containsSecret(text)
      if (!masked) checkNarrative(text)
      const row = append(view, 'user', masked ? maskedTurn : text, { noCloud: masked || noCloud }, sourceClass)
      const context = []
      // Small recent window. No service metadata, pending replies or
      // unconfirmed outbound drafts. Filter before spending the window.
      if (!row.noCloud && route && !view.revoked) {
        for (const r of [...view.rows.values()].reverse()) {
          if (context.length === 6) break
          const f = r.flags
          if (r.social || r.past || r.kind === 'persona' || r.kind === 'reply' || !r.current ||
              f.hidden || f.lost || f.faded || f.tainted) continue
          authorize(view, r.id, { cloud: true })
          context.unshift(r.id)
        }
      }
      if (chat) {
        requireWorld(!suspended(view), 'NOT_READY')
        if (packet.sentAt !== undefined) {
          requireWorld(Number.isSafeInteger(packet.sentAt) && packet.sentAt >= 0 &&
            packet.sentAt <= social.now(), 'HISTORY_TIME')
          row.occurred = packet.sentAt
        }
      }
      const result = { id:row.id, context, localOnly:row.noCloud }
      return { write:turnWrite(view, { ...row, origin }, packet, result), result }
    })
  }
  function releaseText(id, handoff) {
    // Check eligibility again immediately before the bridge takes ownership.
    // The external delivery result is not an authorization to resend.
    let outcome
    read(view => {
      const row = authorize(view, id, { cloud: true })
      if (chat) {
        requireWorld(!suspended(view), 'NOT_READY')
        validateRole(row.body, view.rows.get(row.inputs[1])?.body)
      }
      requireWorld(row.kind === 'reply' && row.born === view.epoch, 'STALE')
      outcome = handoff(row.body)
    })
    return outcome
  }

  function delivered(id) {
    const batch = read(view => {
      const r = authorize(view, id, { cloud: true })
      requireWorld(!view.revoked && r.kind === 'reply' && view.epoch === r.born, 'STALE')
      const rows = []
      const at = social.now()
      stageJournal(view, rows, [{ actor: 'role', id, text: r.body, created: at }], social, validateRole)
      const changes = chat && spoken(view, rows, social, validateRole, ledger.main, r, at)
      return { rows, epoch: view.epoch, changes }
    })
    if (batch.rows.length) modify(chat ? 'INTERACT' : 'SOCIAL', id, cut => {
      requireWorld(cut.epoch === batch.epoch, 'STALE')
      return { write(db, seq, op) {
        writeAll(batch.rows)(db,seq,op)
        if (chat) updateIndex(db, batch.changes)
      } }
    })
  }

  // Trusted local life source. No access from user messages or model output.
  function lifeEvent(text, options = {}) {
    life?.due()
    const { inputs = [], noCloud = false } = parameters(options, ['inputs', 'noCloud'])
    requireWorld(Array.isArray(inputs) && inputs.length <= 32 && inputs.every(validId), 'INPUT')
    flag(noCloud)
    return modify('SOCIAL', 0, cut => {
      const view = snapshot(cut)
      for (const id of inputs) authorize(view, id)
      const rows = []
      checkText(text)
      const id = stageJournal(view, rows, [{ actor: 'life', text, created: social.now(), inputs, noCloud }],
        social, validateRole)
      return { write: writeAll(rows), result: id }
    })
  }
  const life = lifeOptions && lifeEngine({ ...lifeOptions, main: ledger.main, social, read,
    modify, writeAll, validate: validateRole })

  function composeTrial(purpose,id,select,publish) {
    return compose(ledger,guard,route,purpose,id,social.now(),view => {
      requireWorld(!suspended(view),'NOT_READY')
      return select(view)
    },controller.signal,prepare => modify('INTERACT',id,cut => {
      const generated = prepare(cut)
      validateRole(generated.text)
      const rows = []
      const result = publish(generated,rows,social.now())
      return {write:writeAll(rows),result}
    }))
  }

  async function reflect() {
    life.due()
    const diary = life.api.diaries().findLast(d => d.type === 'p4-diary')
    requireWorld(diary,'NO_DIARY')
    const previous = life.api.insights().findLast(r => r.diary === diary.id)
    if (!route.trial || previous?.source === 'second-reading') return previous
    return composeTrial('diary',diary.id,view => {
      const row = authorize(view,diary.id,{cloud:true})
      return {text:JSON.parse(row.body).text,parents:[]}
    },({view,text,inputs},rows,at) => {
      const batch = batchFor(view,social,validateRole,rows)
      return batch.add('insight',{ text, date:diary.date, diary:diary.id,
        source:'second-reading', status:'candidate' },at,inputs)
    })
  }
  let reading
  let unbind
  const engine = chat && interactionEngine({ social, read, modify, writeAll, validate:validateRole, route,
    peer:peerId, send:chat.send, life, replyTo, release:releaseText, delivered, timer:lifeOptions.timer,
    compose:route?.trial ? composeTrial : null, waitingForInbox:chat.port ? waitingForInbox : null,
    online:chat.port?.online, prepare:chat.port?.prepare, offerAllowed:chat.port?.offerAllowed,
    readWindow:chat.exploration ? () => reading.due() : null })
  const journalApi = native && nativeJournal({read,modify,writeAll,social,validate:validateRole,validateNote,acceptText,
    hosted:!!native.desktop,alive:native.alive})
  const outreach = native?.contact && interactionEngine({ social, read, modify, writeAll, validate:validateRole,
    peer:peerId, send:native.contact.send, life:{due(){},log:life?.log ?? (()=>{})}, timer:native.timer ?? lifeOptions?.timer, compose:speak,
    household:personal ? {...zone,id:1} : undefined,
    waitingForInbox:native.contact.waiting, online:native.contact.online, prepare:native.contact.prepare,
    wishes:(view,at) => journalApi.wishes(view,at).map(({id,text}) => ({id,text,kind:'share',weight:5,related:[]})) })
  // Policy picks the time and her note picks the subject. The wording is one
  // DSH turn in the owner's own chat, and she may still keep it to herself.
  let rest = 0
  async function speak(purpose,id,select,publish) {
    if (social.now() < rest) return {reason:'HELD'}
    const draft = read(select)
    try {
      const text = await native.contact.compose(draft.text)
      requireWorld(text === null || !/https?:|www\.|@everyone|@here|<[@#]/iu.test(text),'OUTPUT')
      return modify('INTERACT',id,cut => {
        const view = snapshot(cut), rows = []
        let result = {reason:'DECLINED'}
        if (text === null) journal(view,rows,social)('decision',{...result,trigger:id},social.now(),[],true)
        else {
          validateRole(text)
          result = publish({view,text,inputs:draft.parents},rows,social.now())
        }
        return {write:writeAll(rows),result}
      })
    } catch (error) {
      // The owner may just have written. Anything else gets a long pause.
      if (error.code !== 'STALE') rest = social.now()+2*3600000
      throw error
    }
  }
  const router = chat?.port && messageRouter({port:chat.port, read, modify, writeAll, validate:validateRole,
    replyTo, social, life, main:ledger.main, arm:engine.arm, secret:connection.matches, closed:() => closed})
  function close() {
    if (closed) return
    unbind?.()
    pending = null
    reading?.close()
    engine?.close()
    outreach?.close()
    life?.close()
    ledger.close()
    closed = true
    controller.abort()
  }
  const owner = chat && ownerTools({ read, modify, life:life.api, engine, validate:validateRole,
    db:ledger.main, close, now:social.now })
  try {
    if (router) unbind = chat.port.bind(router.recover)
    if (chat?.exploration) reading = explorationWindow({ provider:chat.exploration.provider,
      read, engine, life, social, validate:validateRole })
    life?.open()
    engine?.arm()
    outreach?.arm()
  } catch (error) { close(); throw error }
  const bridge = textBridge(peerId, acceptText, replyTo, releaseText, social ? delivered : null, !!chat)
  async function dispatch(event, send = chat?.send) {
    try {
      const result = await bridge(event, send)
      life.log('bridge', result?.delivered === true ? 'ack' : result == null ? 'no-send' : 'handoff')
      engine?.arm()
      return result
    } catch (error) { life.log('bridge', 'error'); throw error }
  }
  async function onBacklog(events, send = chat.send) {
    requireWorld(Array.isArray(events) && events.length <= 128 &&
      events.every(e => Number.isSafeInteger(e?.sentAt) && e.sentAt >= 0 && e.sentAt <= social.now()), 'HISTORY_TIME')
    const outcomes = []
    for (const e of [...events].sort((a,b) => a.sentAt - b.sentAt)) outcomes.push(await dispatch(e, send))
    return outcomes
  }
  return Object.freeze({
    ...(native && {native:journalApi}),
    ...(outreach && {interaction:outreach.api}),
    ...(router && {router,reflect}),
    ...(life && { life: life.api }),
    ...(reading && { exploration:reading.api }),
    ...(engine && { ...owner, interaction:engine.api, onBacklog }),
    ...(social && { ...readers(read, social), lifeEvent, migrateExisting,
      previewMigration: rows => previewHistory(rows, true) }),
    onText: life ? dispatch : bridge,
    status() {
      if (closed) return { state: 'CLOSED', gateway: 'NOT_READY' }
      try {
        return read(view => ({
          state: 'CURRENT', epoch: view.epoch, vendorRevoked: view.revoked,
          gateway: (route?.fixture || route?.trial) && !view.revoked && view.rows.get(1)?.body &&
            view.rows.get(1).classification === syntheticClass && !view.rows.get(1).flags.tainted ? 'READY' : 'NOT_READY',
          policy: baseline.scope, storage: 'A',
        }))
      } catch {
        return { state: 'ISOLATE', gateway: 'NOT_READY' }
      }
    },
    review(profile) { return read(view => reviewAt(view.epoch, profile)) },
    createPersona(text, options = {}) {
      return createRecord('persona', text, parameters(options, ['noCloud']))
    },
    say(text, options = {}) {
      life?.due()
      return createRecord('user', text, parameters(options, ['noCloud']))
    },
    remember(options = {}) { return cognition(null, options) },
    revise(previous, options = {}) {
      requireWorld(validId(previous), 'INPUT')
      return cognition(previous, options)
    },
    get(id) {
      return read(view => {
        const r = authorize(view, id)
        requireWorld(!r.social, 'DENIED')
        return record(r)
      })
    },
    recall(query = '', { limit = 20, history = false } = {}) {
      return read(view => recall(view, query, limit, history).map(record))
    },
    previewHistory: rows => previewHistory(rows), publishHistory,
    dispatchStatus(input) {
      requireWorld(validId(input), 'INPUT')
      return ledger.lock(({ status, spent }) => {
        const count = spent(String(input))
        const row = status.prepare('SELECT status,attempts FROM dispatches WHERE id=?').get(String(input))
        if ((row?.attempts ?? 0) !== count)
          return { status: 'UNRESOLVED', attempts: Math.max(count, row?.attempts ?? 0) }
        if (!row) return { status: 'NONE', attempts: 0 }
        return { status: row.status === 'PENDING' ? 'UNRESOLVED' : row.status, attempts: row.attempts }
      })
    },
    forget(id) { return mark('DELETE', id) },
    forbidCloud(id) { return mark('NO_CLOUD', id) },
    revokeVendor() { return mark('VENDOR', 1) },
    fade(id) { return mark('FADE', id) },
    unfade(id, receipt) {
      return modify('LIFT', id, cut => {
        const view = snapshot(cut)
        requireWorld(view.rows.get(id)?.body != null &&
          view.marks.some(m => m.seq === receipt && m.kind === 'FADE' && m.target === id), 'DENIED')
        return { result: view.version }
      }, receipt)
    },
    respond: replyTo,
    close,
  })
}
