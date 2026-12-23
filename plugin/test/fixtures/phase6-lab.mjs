import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { deepSeekConnection, loopback, openPhase6 } from '../../src/index.js'

export const accounts = {ownerId:'owner-demo',accountId:'actor-demo'}
export const epoch = Date.UTC(2026,3,12,2)
export const hour = 3600000
export const incoming = (id,text,extra={}) => ({type:'text',kind:'direct',fromSelf:false,
  accountId:accounts.accountId,senderId:accounts.ownerId,chatId:accounts.ownerId,
  messageId:String(id),sentAt:epoch,text,...extra})
export const completion = (content,extra={}) => Response.json({
  choices:[{message:{role:'assistant',content},finish_reason:'stop'}],
  usage:{prompt_tokens:50,completion_tokens:12}, ...extra,
})

export function syntheticEnv(t) {
  const keys = ['DEEPSEEK_API_KEY','DEEPSEEK_BASE_URL','DEEPSEEK_MODEL']
  const original = keys.map(k => process.env[k])
  keys.forEach(k => { delete process.env[k] })
  t.after(() => keys.forEach((k,i) => {
    if (original[i] == null) delete process.env[k]
    else process.env[k] = original[i]
  }))
  process.env.DEEPSEEK_API_KEY = randomBytes(24).toString('hex')
}

export function temp(t) {
  const root = mkdtempSync(join(tmpdir(),'p6-demo-'))
  t.after(() => rmSync(root,{recursive:true,force:true,maxRetries:4}))
  return join(root,'story')
}

export function lab(t,{live=false,persona='paint',deliver,fetcher,at=epoch}={}) {
  let world
  t.after(() => world?.close())
  const directory = temp(t)
  const channel = loopback({...accounts,deliver})
  const requests = []
  if (live) syntheticEnv(t)
  const connection = deepSeekConnection({enabled:live,fetcher:(url,init) => {
    requests.push(JSON.parse(init.body))
    return fetcher ? fetcher(url,init) : completion('我刚画完一朵小花。')
  }})
  function open(extra) {
    world?.close()
    world = openPhase6({directory,connection,channel,synthetic:true,persona,clock:() => at,...extra})
    return world
  }
  open({create:true})
  let next = 0
  return { directory,channel,connection,requests,open,get world(){ return world },
    say:(text,extra) => world.onText(incoming(++next,text,{sentAt:at,...extra})),
    tick:ms => { at += ms; return world.life.tick() },
    shift:ms => { at += ms },
    sql(fn) {
      const db = new DatabaseSync(join(directory,'main.sqlite'))
      try { return fn(db) } finally { db.close() }
    },
  }
}
