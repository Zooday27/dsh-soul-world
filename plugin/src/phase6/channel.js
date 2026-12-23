// The transport authenticates the dedicated account and sender;
// no QR, credentials, platform token, model or persona object crosses here.
import { randomUUID } from 'node:crypto'
import { requireWorld } from '../phase2/ledger.js'
import { containsSecret } from '../security/secret-scan.js'

const id = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(v) && !containsSecret(v)
const fields = new Set(['accountId','kind','senderId','chatId','fromSelf','type','messageId','sentAt','text','noCloud'])
const channels = new WeakMap()

export function loopback({ accountId, ownerId, deliver } = {}) {
  return directChannel({ accountId, ownerId, deliver })
}

// Internal adapter port. Only a transport's authenticated mapper may
// construct real incoming events. All sends repeat the owner check.
export function directChannel({ accountId, ownerId, deliver, protocol = 'wx',
  prepare, accepts, sensitive, offerAllowed, allowDelay = true, written } = {}) {
  requireWorld(id(accountId) && id(ownerId) && accountId !== ownerId &&
    (deliver === undefined || typeof deliver === 'function'), 'PEER')
  const seen = new Set()
  const sent = []
  let online = protocol === 'wx', wake
  const connection = Object.freeze({
    accountId, ownerId,
    disconnect() { online = false },
    async connect() {
      online = true
      await wake?.()
    },
    take() { return sent.splice(0) },
  })
  const onlineNow = () => online
  const receipt = key => seen.has(key)
  async function post(packet, key) {
    requireWorld(packet.to === ownerId && typeof packet.text === 'string' &&
      !containsSecret(packet.text) && !sensitive?.(packet.text) && id(key), 'RECIPIENT')
    if (seen.has(key)) return { delivered:true }
    if (!online) return { delivered:false, notSent:true }
    const out = Object.freeze({ accountId, kind:'direct', type:'text', to:ownerId,
      id:key, text:packet.text, ...(packet.proactive ? {proactive:true,
        ...(packet.attachment && {attachment:packet.attachment})} : {replyTo:packet.replyTo}) })
    if (deliver) {
      let timer, ack
      try {
        ack = await Promise.race([deliver(out),
          new Promise(resolve => { timer = setTimeout(resolve,10000) })])
      } finally { clearTimeout(timer) }
      if (ack?.delivered !== true || ack.notSent === true) return ack?.delivered === false && ack.notSent === true
        ? { delivered:false, notSent:true, retryable:ack.retryable !== false } : { delivered:null }
    }
    seen.add(key)
    if (!deliver) sent.push(out)
    return { delivered:true }
  }
  // This method is called only at the trusted channel boundary. Drop
  // unknown metadata, groups and non-owner messages before reading text.
  function admit(event, now) {
    if (!event || (accepts && !accepts(event)) || Object.getPrototypeOf(event) !== Object.prototype ||
        ![...fields].every(k => k === 'noCloud' || Object.hasOwn(event,k)) ||
        !Reflect.ownKeys(event).every(k => fields.has(k) &&
          Object.hasOwn(Object.getOwnPropertyDescriptor(event,k),'value')) ||
        event.accountId !== accountId || event.kind !== 'direct' ||
        event.senderId !== ownerId || event.chatId !== ownerId || event.fromSelf !== false ||
        event.type !== 'text' || !(protocol === 'wx' ? id(event.messageId) :
          typeof event.messageId === 'string' && /^[\w.:+/=-]{1,512}$/.test(event.messageId) &&
            !sensitive?.(event.messageId)) ||
        !Number.isSafeInteger(event.sentAt) || event.sentAt < 0 || event.sentAt > now ||
        typeof event.text !== 'string' || !event.text.trim() || event.text.length > 4096 ||
        !event.text.isWellFormed() || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(event.text) ||
        event.noCloud !== undefined && typeof event.noCloud !== 'boolean') return null
    return {messageId:event.messageId,sentAt:event.sentAt,text:event.text,noCloud:event.noCloud === true}
  }
  channels.set(connection,Object.freeze({accountId,ownerId,post,receipt,online:onlineNow,admit,
    protocol,prepare,sensitive,offerAllowed,allowDelay,written,
    occupied:() => !!wake,
    bind(recover) {
      requireWorld(!wake,'CHANNEL_BUSY')
      wake = recover
      return () => { wake = null }
    },
    // Phase 5 separately spends its durable proactive/delayed claim.
    send:packet => post(packet, randomUUID())}))
  return connection
}

export function channelOf(connection) {
  const port = channels.get(connection)
  requireWorld(port,'CHANNEL')
  requireWorld(!port.occupied(),'CHANNEL_BUSY')
  return port
}
