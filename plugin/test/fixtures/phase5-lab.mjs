import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { openPhase5 } from '../../src/index.js'
import { localDialogue } from '../../src/phase5/voice.js'

export const hour = 3600000
export const day = 24 * hour
export const epoch = Date.UTC(2026,3,12,10)
export const peer = 'demo'
export const msg = (text,id,extra) => ({
  type:'text', fromSelf:false, senderId:peer, chatId:peer, text, messageId:String(id), ...extra,
})
export const argumentsForArt = [
  '画里可以留白，因为观众也需要想象的空间。',
  '我觉得少说一点更好，这样能有时间停顿和呼吸。',
  '试试看留白吧，这样更能看清画面的主体。',
]

export function lab(t, { start = true, rules, scheduler = false, at = epoch, persona = '阿禾，喜欢水彩，性格直率，重视守约。' } = {}) {
  const data = fileURLToPath(new URL('../../data/', import.meta.url))
  mkdirSync(data, {recursive:true})
  const home = mkdtempSync(join(data,'p5-test-'))
  const directory = join(home,'story')
  const requests = []
  const packets = []
  let deliver = () => ({ delivered:true })
  let api, turn = 0
  const opts = { synthetic:true, directory, peerId:peer, scheduler, clock:() => at,
    connection:localDialogue(input => requests.push(input)),
    send:packet => { packets.push(packet); return deliver(packet) } }
  t.after(() => { api?.close(); rmSync(home,{recursive:true,force:true,maxRetries:3}) })
  function open(extra) {
    api?.close()
    api = openPhase5({ ...opts, ...extra })
    return api
  }
  open({create:true})
  api.createPersona(persona)
  if (start) api.life.start({ offset:0, ...rules })
  return {
    opts, directory, packets, requests, open, get world() { return api },
    get chatlog() { return packets.filter(p => !p.proactive) },
    get offers() { return packets.filter(p => p.proactive) },
    get engine() { return api.interaction }, get now() { return at },
    after(ms) { at += ms },
    offline(ms) { api.close(); at += ms; return open({downtime:'process'}) },
    deliver(fn) { deliver = fn },
    async chat(text, extra) {
      const n = packets.length
      await api.onText(msg(text,++turn,extra))
      return packets[n]?.text ?? null
    },
    sql(fn) {
      const db = new DatabaseSync(join(directory,'main.sqlite'))
      try { return fn(db) } finally { db.close() }
    },
  }
}
