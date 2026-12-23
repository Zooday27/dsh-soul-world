// Trusted DSH adapter supplies authenticated identifiers, never display
// names. This module knows nothing about a chat SDK, login, HTTP or polling.
import { createHash } from 'node:crypto'
import { requireWorld } from '../phase2/ledger.js'

const valid = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value)
const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function peerBinding(peer) {
  if (peer === null) return null
  requireWorld(valid(peer), 'PEER')
  // Fixed names in stores that already exist, here and in the key below.
  return digest(['wechat', peer])
}

// Serialize direct messages in this instance. Stable SQLite origin keys
// deduplicate reconnects, other instances and redelivery after deletion.
export function textBridge(peer, accept, reply, release, delivered, timed = false) {
  let tail = Promise.resolve()
  let pending = 0
  return async function onText(event, send) {
    if (!peer || !event || event.type !== 'text' || event.senderId !== peer ||
        event.chatId !== peer || event.fromSelf !== false || !valid(event.messageId)) return null
    const { text, messageId, noCloud = false, sentAt } = event
    requireWorld(typeof noCloud === 'boolean' && typeof text === 'string' && text.length <= 8192 &&
      Object.keys(event).every(k => (timed && k === 'sentAt') || ['type','senderId','chatId','messageId','fromSelf','text','noCloud'].includes(k)),
      'MESSAGE')
    requireWorld(send === undefined || typeof send === 'function', 'SINK')
    requireWorld(pending < 16, 'BUSY')
    const key = 'wx:' + digest([peer, messageId])
    pending++
    const job = tail.then(async () => {
      const turn = accept(key, text, noCloud, { messageId, sentAt })
      if (noCloud || turn.localOnly || turn.deferred) return null
      const result = await reply(turn.id, { context: turn.context })
      const ack = await release(result.id, checked => {
        const packet = Object.freeze({ to: peer, replyTo: messageId, text: checked })
        return send ? send(packet) : packet
      })
      // Only a trusted transport can confirm a spoken commitment. A draft,
      // a missing ACK or a locally returned packet is not delivery.
      if (send && delivered && ack?.delivered === true) delivered(result.id)
      return ack
    })
    tail = job.then(() => {}, () => {})
    try { return await job }
    catch (e) {
      if (['DUPLICATE','CLOUD_DENIED','REVOKED','IDENTITY_BLOCKED','DENIED','STALE','NOT_READY',
        'NON_NARRATIVE','RESTRICTED_INPUT','DISCLOSURE_IN_COGNITION','PERSONAL_DATA_REFUSED',
        'SCREENING_FAILED','SENSITIVE_INPUT'].includes(e.code))
        return null
      throw e
    } finally { pending-- }
  }
}
