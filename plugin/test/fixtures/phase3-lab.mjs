import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { openPhase3, offlineFixture } from '../../src/index.js'

export const hour = 3600000
export const t0 = Date.UTC(2026, 0, 3, 12)
export const peer = 'synthetic-peer'
export const message = (text, id, extra = {}) => ({
  text, messageId: String(id), senderId: peer, chatId: peer, type: 'text', fromSelf: false, ...extra,
})
export function archive(pairs) {
  return pairs.flatMap(([owner, role, noCloud = false], i) =>
    [owner, role].flatMap((text, j) => text ? [{
      key: i * 2 + j + 1, turn: i + 1, speaker: j ? 'ROLE' : 'OWNER', type: 'CHAT', text, noCloud,
      at: t0 - (pairs.length - i) * hour + j,
    }] : []))
}
export function lab(t, persona = '小溪，喜欢水彩，重视守约，性格直率。') {
  const base = fileURLToPath(new URL('../../data/', import.meta.url))
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'phase3-test-'))
  const directory = join(root, 'world')
  const requests = []
  const sent = []
  let next = 0
  let api
  let at = t0
  let answer = () => '好，我们慢慢聊。'
  const llm = {
    listProviders: () => [{ id: 'fixture' }],
    async *stream({ system, messages }) {
      const input = JSON.parse(messages[0].content[0].text)
      requests.push({ system, ...input })
      yield { type: 'text-delta', text: await answer(input) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const cognition = []
  const settings = { directory, synthetic: true, clock: () => at, peerId: peer, extraEmotions: ['澄明'],
    connection: { approved: true, provider: 'fixture', model: 'offline', llm: offlineFixture(llm, () => cognition.shift()) } }
  const restart = (create = false) => {
    api?.close()
    api = openPhase3({ ...settings, create })
    return api
  }
  t.after(() => { api?.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }) })
  restart(true)
  api.createPersona(persona)
  return { settings, cognition, directory, requests, sent, restart, llm, get api() { return api },
    advance(ms) { at += ms },
    answer(fn) { answer = fn },
    async chat(question, response, ack = { delivered: true }) {
      if (response !== undefined) answer = () => response
      return api.onText(message(question, ++next), packet => { sent.push(packet); return ack })
    },
  }
}
