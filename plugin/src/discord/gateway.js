import { gatewayURL,snowflake } from './config.js'

const terminal = new Set([4004,4010,4011,4012,4013,4014])

// One shard, JSON only. The wire heartbeat uses the latest received
// sequence. Resume uses the last handled sequence so dedup can repair a gap.
export function discordGateway(cfg,api,handlers,
  {socketFactory=url=>new WebSocket(url), timers=globalThis, random=Math.random, patient=false}={}) {
  let ws, generation=0, failures=0, phase='STARTING', stopped=false
  let session, self, last, handled, resume, awaiting=false
  let deadline, pulse, reconnect, window, queue=[], pending=Promise.resolve()
  const initial = Promise.withResolvers()
  const emit = (op,d) => ws.send(JSON.stringify({op,d}))
  function flush() {
    timers.clearTimeout(window)
    window = null
    if (!queue.length) return
    const list = queue, cut = generation, end = last
    queue = []
    pending = pending.then(async () => {
      if (stopped) return
      await handlers.accept(list)
      if (cut === generation) handled = end
    }).catch(() => {
      if (cut === generation && !stopped) lost(0,'DISCORD_INBOX')
    })
  }
  function detach() {
    generation++
    timers.clearTimeout(deadline)
    timers.clearTimeout(pulse)
    timers.clearTimeout(window)
    window = null
    const old = ws
    ws = null
    handlers.offline()
    if (old && old.readyState<2) {
      try { old.close(stopped ? 1000 : 4000) } catch {}
    }
  }
  function lost(code,reason='DISCORD_RECONNECT',delay=0) {
    if (stopped || phase === 'WAIT' || phase === 'HALTED') return
    flush()
    detach()
    if (code===4007 || code===4009) {
      resume = session = null
      last = handled = null
    }
    // Left on its own for days, it must outlast a long network outage.
    if (terminal.has(code) || ++failures>8 && !patient) {
      phase = 'HALTED'
      handlers.notice(code === 4014 ? 'DISCORD_INTENT' :
        code === 4004 ? 'DISCORD_AUTH' : 'DISCORD_HALTED')
      initial.resolve(false)
      return
    }
    phase = 'WAIT'
    handlers.notice(reason)
    const backoff = Math.min(failures>8 ? 300000 : 60000,1000*2**(failures-1))
    reconnect = timers.setTimeout(connect, Math.max(backoff,delay,session ? 0 : 5000,code===4008 ? 60000 : 0))
  }
  function heartbeat(ms,cut) {
    if (cut !== generation) return
    if (awaiting) return lost(0,'DISCORD_HEARTBEAT')
    try { awaiting = true;emit(1,last ?? null) } catch {return lost(0)}
    pulse = timers.setTimeout(()=>heartbeat(ms,cut),ms)
  }
  function hello(ms) {
    if (phase !== 'HELLO' || !Number.isSafeInteger(ms) || ms<1000 || ms>300000) return lost(4009)
    phase = 'IDENTIFYING'
    const cut = generation
    awaiting = false
    pulse = timers.setTimeout(()=>heartbeat(ms,cut), Math.floor(random()*ms))
    if (session) return emit(6,{token:cfg.token,session_id:session,seq:handled})
    const intents = (1<<12) | (cfg.chat ? (1<<9) | (1<<15) : 0)
    emit(2,{token:cfg.token,intents,properties:{os:process.platform,browser:'soulworld',device:'soulworld'}})
  }

  function dispatch({s,t,d}) {
    if (!Number.isSafeInteger(s) || s<0 || typeof t!=='string') return lost(4007)
    if (last != null && s<=last && t!=='READY' && t!=='RESUMED') return
    last = s
    if (t==='READY' || t==='RESUMED') {
      if (phase !== 'IDENTIFYING') return lost(4009)
      if (t==='READY') {
        if (!snowflake(d?.user?.id) || d.user.bot!==true || d.user.id===cfg.owner ||
            self && self!==d.user.id || typeof d.session_id!=='string' || !d.session_id)
          return lost(4004)
        resume = gatewayURL(d.resume_gateway_url)
        session = d.session_id
        self = d.user.id
        handled = s
      } else if (!session) return lost(4009)
      timers.clearTimeout(deadline)
      phase = 'READY'
      const cut = generation
      pending = pending.then(async () => {
        if (stopped || generation!==cut) return
        await handlers.online(self)
        if (generation===cut) {
          failures = 0
          initial.resolve(true)
          handlers.notice(t)
        }
      }).catch(()=>{if (generation===cut) lost(0,'DISCORD_INBOX')})
      return
    }
    if (phase!=='READY' && !(phase==='IDENTIFYING' && session)) return
    const event = t === 'MESSAGE_CREATE' && handlers.normalize(d,self)
    if (event) {
      queue.push(event)
      if (queue.length>=128) flush()
      else window ??= timers.setTimeout(flush,40)
    }
  }

  function incoming(data) {
    if (data instanceof ArrayBuffer && data.byteLength <= 4194304)
      data = new TextDecoder('utf-8',{fatal:true}).decode(data)
    if (typeof data !== 'string' || data.length > 4194304) return lost(0,'DISCORD_FRAME')
    const packet = JSON.parse(data)
    switch (packet.op) {
      case 10: return hello(packet.d?.heartbeat_interval)
      case 11: awaiting = false;break
      case 1: emit(1,last ?? null);break
      case 7: return lost(0)
      case 9: return lost(packet.d===true ? 0 : 4009,'DISCORD_SESSION',1000+Math.floor(random()*4000))
      case 0: dispatch(packet)
    }
  }
  async function connect() {
    if (stopped) return
    const cut = ++generation
    phase = 'CONNECTING'
    last = handled
    try {
      const url = session ? resume : await api.discover()
      if (generation!==cut || stopped) return
      phase = 'HELLO'
      const current = ws = socketFactory(url)
      current.binaryType = 'arraybuffer'
      deadline = timers.setTimeout(()=>{ if (cut===generation) lost(0,'DISCORD_TIMEOUT') },20000)
      current.addEventListener('message',event=>{
        if (current!==ws) return
        try { incoming(event.data) } catch { lost(4009,'DISCORD_FRAME') }
      })
      current.addEventListener('close',event=>{ if (current===ws) lost(event.code) })
      current.addEventListener('error',()=>{ if (current===ws) lost(0) })
    } catch (error) {
      if (cut===generation) lost(error.code==='DISCORD_AUTH'?4004:0,'DISCORD_GATEWAY')
    }
  }
  void connect()
  return Object.freeze({
    ready:initial.promise,status:()=>phase,
    presence(data) {
      if (phase!=='READY' || !ws || ws.readyState!==1) return false
      emit(3,data)
      return true
    },
    drain(){ flush();return pending },
    close(){
      if (stopped) return
      stopped=true
      phase='CLOSED'
      timers.clearTimeout(reconnect)
      detach()
      queue=[]
      initial.resolve(false)
    },
  })
}
