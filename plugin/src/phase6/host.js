// Standalone Cordis row. No dependency on an agent, session, account,
// credentials or default DSH profile. The legacy index keeps its own inject.
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { requireWorld } from '../phase2/ledger.js'
import { openPhase6 } from '../phase2/runtime.js'
import { loopback } from './channel.js'
import { deepSeekConnection } from '../model/deepseek.js'

export const name = 'dsh-soul-world-trial'
export const inject = []
const mounted = new WeakMap()

export function apply(ctx,config) {
  mountTrial(ctx,config,mounted)
}

export function mountTrial(ctx,config,registry) {
  requireWorld(typeof ctx?.effect === 'function' && typeof ctx.provide === 'function' &&
    !registry.has(ctx),'DSH_CONTEXT')
  const {synthetic,directory,accountId,ownerId,persona,live = false,scheduler = false} = config ?? {}
  requireWorld(synthetic === true && typeof directory === 'string' && isAbsolute(directory) &&
    typeof live === 'boolean' && Object.keys(config).every(k =>
      ['synthetic','directory','accountId','ownerId','persona','live','scheduler'].includes(k)), 'TRIAL_CONFIG')
  ctx.effect(() => {
    const channel = loopback({accountId,ownerId})
    const connection = deepSeekConnection({enabled:live})
    requireWorld(!live || connection,'DEEPSEEK_NOT_CONFIGURED')
    const world = openPhase6({synthetic,directory,create:!existsSync(directory),
      channel,connection,persona,scheduler})
    // A private trusted profile can bind a synthetic driver to this service.
    // Never register a model tool, public RPC or agent/approval event.
    const service = Object.freeze({ready:world.ready, mode:world.mode, character:world.character.name,
      receive:world.onText, backlog:world.onBacklog, take:channel.take,
      recover:world.router.recover, status:world.status})
    const dispose = () => {
      registry.delete(ctx)
      channel.disconnect()
      world.close()
    }
    try {
      registry.set(ctx,{phase6:world,onText:world.onText})
      ctx.provide('soulWorldTrial',service)
      world.ready.catch(() => console.warn('[soulworld] trial recovery held'))
      return dispose
    } catch {
      dispose()
      throw new Error('TRIAL_MOUNT')
    }
  })
}
