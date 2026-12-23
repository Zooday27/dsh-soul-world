import {createHash,randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {openNativeWorld,openSharedWorld} from '../phase2/runtime.js'
import {requireWorld} from '../phase2/ledger.js'
import {containsSecret} from '../security/secret-scan.js'
import {copyCheck,readNotesDirectory,readWritten} from '../discord/handover.js'
import {flash} from '../model/official.js'
import {dateAt,day} from '../phase4/calendar.js'
import {registerSoul} from './tools.js'
import {localOnly,personaReader} from './chat.js'
import {heartbeat,moments,zone} from './heart.js'
import {privateMoment} from './solo.js'
import {ensureStore,localDirectory,patiently,presence} from './store.js'
import {drawingState,pictureStudio} from './pictures.js'

const digest=value=>createHash('sha256').update(value).digest('hex')
const grace=5000
const nearby=10*60000
// A new agent starts with an empty chat and a short digest, so rebuild rarely:
// when something was withdrawn, after many messages, or when several answers
// in a row could not be sent. A single refused or failed answer never ends a chat.
const longest=200, stuck=3
// Three messages on Discord. Nobody types more than that in one go.
const widest=6000

// Stage directions inside the owner's chat. They ask, and she may decline.
const again='（刚才那句没有发出去。换个说法，短一点，直接回对方。）'
const offer=text=>'（对方这会儿没有发来消息。你之前想告诉对方：「'+text+'」\n'+
  '现在说合适，就直接写要发过去的那句话，像平时聊天一样，短一点，不用铺垫，也别催对方回。觉得不合适，只回「不说」。）'
const declined=/^[「『"“（(\s]*不说[」』"”）)。.\s]*$/u

export const help='主人私信命令  !主动开  !静音  !检查  !状态  !日记  !发现  !帮助'
export const commands=new Set(['!主动开','!静音','!检查','!状态','!日记','!发现','!帮助'])
const outcome={OFF:'现在是静音，我不会主动找你。发 !主动开 可以打开。',DND:'现在是勿扰时段。',REST:'这会儿在休息。',
  CAP:'今天的额度用完了。',UNANSWERED:'上条分享还没有回应，先不追着说。',SPACING:'离上次联系太近了。',
  IN_CONVERSATION:'我们刚刚还在聊。',REPLY_PENDING:'先回你刚才的话。',GIVE_SPACE:'先给彼此一点时间。',
  SILENT:'这会儿没有特别想说的。',DECLINED:'这会儿没有特别想说的。',DUPLICATE:'想说的前几天已经说过了。',
  ELSEWHERE:'我们正在桌面版里聊。',FAILED:'这次没有发出去。',UNCERTAIN:'没能确认是否送达，不会重发。'}

// A single owner and one DSH agent per lane. The host owns history and the
// entire tool loop. Never replay a partially completed message on reconnect.
// contact is the way to the owner outside a reply. Only a lane that has one
// may have days of its own, and only after the owner has switched them on.
// shared is the store of the Desktop plugin, {directory,identity}. Without it
// the lane keeps a synthetic store of its own under store. holds finds one of
// the keys in use. For the persona that is enough, as in Desktop. pictures says
// where her drawing settings are and how a picture gets onto Discord.
export function nativeLane(ctx,{home,store=home,shared,identity,handover=false,handoverDir='',secret=()=>false,holds=secret,scheduler=true,clock=Date.now,
  personaFile='',model=flash,contact,pictures,limit=120000,ownLimit}) {
  const peerId=digest('dsh-native-v1:'+identity)
  const directory=join(store,'soul-'+peerId)
  const route={provider:'deepseek-official',model}
  let handle,active,closed=false,tail=Promise.resolve(),pending=0,arriving=0,registered=[],heard=0,last=-Infinity
  let seen=new Set(),mark,notes=[],thread=[],misses=0,unsent=false,cut=false,asked=false,enclosed
  const near=shared && presence(shared.directory,'discord'), away=shared && presence(shared.directory,'desktop')
  const elsewhere=()=>!!away && !asked && clock()-away.last()<nearby
  if (shared) ensureStore(shared.directory,shared.identity)
  const open=shared ? options=>patiently(()=>openSharedWorld({directory:shared.directory,alive:()=>on,...options})) :
    options=>openNativeWorld({directory,create:!existsSync(directory),peerId,...options})
  let on=false
  const world=open({scheduler,clock,
    contact:contact && {...contact,waiting:()=>arriving>0,compose:text=>queue(()=>compose(text)),
      ...(contact.prepare && {async prepare(offer) {await contact.prepare(offer);return enclosed}}),
      async send(packet) {
        const ack=await contact.send(packet)
        if (ack?.delivered!==false) unsent=false
        return ack
      },
      // While the two of them are talking in Desktop she does not also write here.
      ...(shared && {online:()=>!elsewhere() && contact.online?.()!==false})}})
  const journal=world.native
  const report=line=>ctx.logger?.warn?.('Soul World: '+line)
  const persona=personaReader(()=>personaFile,{refuse:holds,report})
  on=!!contact && world.interaction.status().settings.enabled
  const background=!handover ? null : handoverDir ? ()=>readNotesDirectory(localDirectory(handoverDir,{}),t=>localOnly(t) || secret(t)) :
    ()=>readWritten({},secret,home)
  const studio=pictures && pictureStudio({now:clock,refuse:t=>localOnly(t) || secret(t),...pictures,
    folder:()=>join(shared?.directory ?? directory,'media'),told:record=>{
      report('drawing '+[record.result,record.stage,record.status].filter(Boolean).join(' '))
      pictures.told?.(record)
    }},pictures.io)
  const heart=contact && heartbeat({now:clock,seed:peerId,on:()=>on && !closed,timer:scheduler,report,spent:journal.spent,
    busy:()=>pending>0 || clock()-last<nearby || elsewhere(),
    run:(moment,signal)=>privateMoment({ctx,journal,persona,now:clock,secret,report,studio,model:route,web:ctx.get?.('web'),limit:ownLimit},moment,signal)})

  function queue(job) {
    requireWorld(!closed && pending<32,'BUSY')
    pending++
    const task=tail.then(job)
    tail=task.catch(()=>{}).finally(()=>{pending--})
    return task
  }
  // Beside clock and state: where the chat had been, once for a new agent,
  // and one thing she had wanted to tell.
  const extra=()=>[thread.length && heard<=1 && '之前聊过的：\n'+thread.join('\n'),
    active?.wish && '想告诉对方：'+active.wish.text,
    unsent && '你上一句没有发出去，对方没有看到。',
    cut && '你上一条回复只发出了前面一部分，后面的对方没有看到。'].filter(Boolean).join('\n')
  async function retire() {
    const previous=handle
    handle=null
    seen=new Set()
    notes=[]
    misses=0
    if (previous) await previous.dispose()
  }
  // End what is left of a turn and keep the chat. The next message continues it.
  async function settle() {
    const agent=handle?.agent
    if (!agent) return
    agent.cancel?.({kind:'user'})
    let timer
    await Promise.race([Promise.resolve(agent.whenIdle()).catch(()=>{}),
      new Promise(go=>{timer=setTimeout(go,grace)})])
    clearTimeout(timer)
    if (agent.status!=='idle') await retire()
  }
  async function acquire() {
    const current=journal.check()
    if (handle && (mark!==current || heard>=longest || misses>=stuck)) await retire()
    if (handle) return
    mark=current
    heard=0
    thread=journal.recent({input:1,mark,seen},{talk:true,from:clock()-3*day,most:12})
    handle=await ctx.agents.create({
      sessionId:randomUUID(),agentOptions:route,
      setup(scope,agent) {
        registered=registerSoul(scope,agent,{journal,active:()=>active,readNotes:background,secret,report,persona,clock,studio,extra})
      }
    })
    requireWorld(!closed,'CLOSED')
  }
  // One complete DSH turn. Only its last message counts as said.
  async function converse(turn,text,kind) {
    const agent=handle.agent
    const from=agent.session.seq
    let timer
    turn.ends=performance.now()+limit
    try {
      requireWorld(agent.status==='idle','BUSY')
      agent.followup({id:randomUUID(),role:'user',content:[{type:'text',text}],source:{kind}})
      await Promise.race([agent.whenIdle(),new Promise((_,reject)=>{
        // Drawing takes a while. It moves the end of the turn back.
        const look=()=>{
          const left=turn.ends-performance.now()
          if (left>0) timer=setTimeout(look,left)
          else reject(Error('TIMEOUT'))
        }
        look()
      })])
      requireWorld(!closed && !turn.cancelled,'CLOSED')
      const events=await agent.session.readEvents(from)
      const end=events.findLast(e=>e.type==='turn/end')
      const final=events.findLast(e=>e.type==='assistant/message')
      requireWorld(end?.data.reason?.kind==='completed' && final &&
        final.data.turn===end.data.turn && events.filter(e=>e.type==='turn/start').length===1 &&
        events.filter(e=>e.type==='turn/end').length===1,'INCOMPLETE')
      const parts=final.data.message.content
      requireWorld(!parts.some(b=>b.type==='tool-call'),'INCOMPLETE')
      return parts.filter(b=>b.type==='text' && typeof b.text==='string').map(b=>b.text).join('').trim()
    } finally { clearTimeout(timer) }
  }
  function sayable(turn,answer) {
    // One line of the written background may be quoted. Reciting it may not.
    if (!answer || answer.length>widest || secret(answer) || copyCheck(notes,48)(answer)) return false
    try { journal.check(turn,answer) }
    catch (error) {
      if (['STALE','NOT_READY','DENIED'].includes(error.code)) throw error
      return false
    }
    return true
  }
  // One more try after an answer that may not leave. The chat goes on either
  // way, and she is told which of her words the owner never saw.
  async function answered(turn,text,kind) {
    for (const [line,from] of [[text,kind],[again,'soul-world']]) {
      const answer=await converse(turn,line,from)
      if (sayable(turn,answer)) {
        misses=0
        return answer
      }
    }
    misses++
    unsent=true
    throw Error('OUTPUT')
  }
  async function during(turn,job) {
    active=Object.assign(turn,{calls:0,notes,cancelled:false,extend:ms=>{turn.ends+=ms}})
    try {return await job()}
    catch {
      turn.cancelled=true
      await settle()
      throw Error('DSH_TURN')
    } finally { active=null }
  }
  // Bookkeeping about a chat that already happened must not undo the chat.
  function keep(job,what) {
    try {job()} catch {report(what+' not kept')}
  }

  async function processOne({id,text,local=false}) {
    requireWorld(!closed && typeof id==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) &&
      typeof text==='string' && text.trim() && text.length<=2000 &&
      !containsSecret(text) && !secret(text),'INPUT')
    const onlyLocal=local || /^\/本地(?:\s|$)/u.test(text.trim())
    if (!onlyLocal) await acquire()
    let turn
    try {
      turn=journal.begin('native:'+digest(peerId+':'+id),text,onlyLocal,seen)
    } catch (error) {
      if (error.code==='DUPLICATE') return {state:'DUPLICATE'}
      throw error
    }
    if (!turn) return {state:'LOCAL'}
    heard++
    return during(turn,async()=>{
      if (contact) turn.wish=journal.wish()
      const answer=await answered(turn,text,'user')
      unsent=cut=false
      keep(()=>journal.replied(turn,answer),'reply')
      if (turn.wish) keep(()=>journal.told(turn.wish.id),'wish')
      return {state:'REPLIED',text:answer,...(turn.show && {picture:turn.show})}
    })
  }
  // Called back by the outreach policy. null means she would rather not.
  async function compose(text) {
    enclosed=undefined
    await acquire()
    const turn=Object.assign(journal.open(),{seen})
    heard++
    return during(turn,async()=>{
      const answer=await answered(turn,offer(text),'soul-world')
      // Until it has been handed over, the owner has not seen this.
      unsent=!declined.test(answer)
      if (unsent) enclosed=turn.show
      return unsent ? answer : null
    })
  }
  const reach=async()=>{
    try {
      const state=await world.interaction.poll()
      return state==='OFFLINE' && elsewhere() ? 'ELSEWHERE' : state
    } catch {return 'SILENT'}
  }

  // Off takes effect at once, even if writing it down should fail.
  function turnOn(value) {
    if (!value) {on=false;heart.stop()}
    world.interaction.configure({enabled:value})
    on=value
  }
  function drawings() {
    const left=pictures ? drawingState(pictures.settings(),pictures.io) : null
    return !left ? '' : left==='SETUP' ? '绘图设置有问题，画不了图。' :
      '画了 '+left.used+'/'+left.cap+' 张图'+(left.failed ? '，没画成 '+left.failed+' 次' : '')+(left.halted ? '，今天先不画了' : '')+'。'
  }
  async function command(name) {
    requireWorld(!closed && contact && commands.has(name),'COMMAND')
    if (name==='!主动开') {
      turnOn(true)
      return '已打开。白天我会有自己的时间，写写日记、上网看看，有想说的会来找你。每天最多 15 条，22:00 到 08:00 不打扰。发 !静音 随时停下。'
    }
    if (name==='!静音') {
      turnOn(false)
      return '已静音。我不会主动找你，日记和上网也先停下。聊天照常，发 !主动开 恢复。'
    }
    if (name==='!检查') {
      // Nothing to tell yet: take one of today's moments now, then look again.
      asked=true
      try {
        let state=await reach()
        if (state==='SILENT' && await heart.visit()==='DONE') state=await reach()
        return state==='SENT' ? null : outcome[state] ?? '此刻不主动打扰。'
      } finally {asked=false}
    }
    if (name==='!状态') {
      const {settings,used,quiet}=world.interaction.status()
      const spent=journal.spent(dateAt(clock(),zone)).length
      return '主动私信和自己的时间'+(settings.enabled ? '已打开' : '已关闭')+(quiet ? '，现在是勿扰时段' : '')+
        '。\n今天主动发了 '+used+'/'+settings.limit+' 条，自己的时间用了 '+spent+'/'+moments.length+' 次。'+drawings()
    }
    if (name==='!帮助') return help
    const page=journal.latest(name==='!日记' ? 'diary' : 'discovery')
    if (!page) return name==='!日记' ? '还没有日记。' : '还没有读到合适的内容。'
    if (page.kept) return '最近写下的只留在本机，不方便发出来。'
    return (name==='!日记' ? '我的日记  ' : '读到的  ')+page.when+'\n'+page.text+(page.source ? '\n来源 '+page.source : '')
  }
  return Object.freeze({
    send(input) {
      const request={...input}
      const task=queue(()=>processOne(request))
      arriving++
      last=clock()
      near?.mark(last)
      return task.finally(()=>{arriving--})
    },
    // Only the first messages of the last reply reached the owner.
    broken() {cut=true},
    // Whether this Discord account may use the store it was opened with.
    ...(shared && {link:(who,renew)=>journal.link(digest('discord-owner:'+who),renew)}),
    ...(contact && {command,mute:()=>{if (on) turnOn(false)},
      // What the timers do, in one step. For tests and the self-check.
      async beat() {return {moment:await heart.beat(),outreach:await reach()}}}),
    tools:()=>registered.slice(),
    async close() {
      if (closed) return
      closed=true
      heart?.close()
      if(active) {active.cancelled=true;handle?.agent.cancel?.({kind:'disposed'})}
      await tail
      try {await retire()} finally {world.close()}
    },
  })
}
