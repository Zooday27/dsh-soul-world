import { existsSync } from 'node:fs'
import { openPhase5 } from '../phase2/runtime.js'
import { mockProvider } from '../exploration/mock.js'
import { trialPersona } from '../phase6/personas.js'
import { requireWorld } from '../phase2/ledger.js'

// An independent life-only timeline. No peer, inbound callback, history,
// model transport, private diary, chat renderer or maintenance record is
// ever used to generate channel posts or automatic presence.
export function publicLife(directory,persona,clock) {
  const create = !existsSync(directory)
  const profile = trialPersona(persona)
  const world = openPhase5({directory,create,synthetic:true,scheduler:false,clock,
    exploration:{provider:mockProvider()}})
  try {
    if (create) {
      world.createPersona(profile.bio)
      world.life.start({offset:480})
    }
    requireWorld(world.get(1).text===profile.bio,'DISCORD_PERSONA')
  } catch (e) { world.close();throw e }
  return {
    routine:() => world.life.state().routine,
    async page(type) {
      world.life.tick()
      if (type==='discovery') await world.exploration.explore()
      const row = type==='diary' ? world.life.diaries().at(-1) :
        world.life.events().findLast(e=>e.slot==='reading')
      if (!row || row.noCloud || world.status().gateway!=='READY') return null
      const label = type==='diary' ? '窗边日记' : '今天读到 · 合成样例'
      return {key:type+'-'+row.id,body:label+'  '+row.date+'\n'+row.text,scene:row.text}
    },
    close:world.close,
  }
}

export function privatePage(world) {
  world.life.tick()
  const row = world.life.diaries().at(-1)
  if (!row || row.noCloud || world.status().gateway!=='READY') return '暂时没有可发送的日记。'
  return '我的日记  '+row.date+'\n'+row.text
}
