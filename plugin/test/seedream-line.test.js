// The drawing request on a bad line. The service is a small HTTP server on this
// machine, so the waiting, the broken connections and the errors are real ones.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSeedream } from '../src/index.js'
import { imageBudget,mostFailed } from '../src/model/image-budget.js'
import { drawingLine } from '../src/native/pictures.js'
import { png,sample } from './fixtures/seedream-lab.mjs'

const pause=ms=>new Promise(go=>setTimeout(go,ms))
const answer=JSON.stringify({data:[{b64_json:png.toString('base64')}],usage:{generated_images:1}})
// Short, but far longer than a busy computer keeps a test waiting.
const quick={answer:1500,silence:1500,whole:10000}

// serve answers each request in turn, the last one again and again.
async function line(t,...serve) {
  const root=mkdtempSync(join(tmpdir(),'line-')), settings=join(root,'.env.local'), key=randomUUID()
  writeFileSync(settings,'SEEDREAM_API_KEY='+key+'\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028\n')
  const s={root,key,settings,asked:[],tried:0,told:[],at:Date.UTC(2026,11,22,13)}
  const server=createServer(async(q,r)=>{
    let body=''
    for await (const part of q) body+=part
    s.asked.push(JSON.parse(body))
    r.on('error',()=>{})
    await (serve[s.asked.length-1] ?? serve.at(-1))(r,q)
  })
  await new Promise(go=>server.listen(0,'127.0.0.1',go))
  s.url='http://127.0.0.1:'+server.address().port
  s.close=()=>{server.closeAllConnections();return new Promise(go=>server.close(go))}
  t.after(async()=>{await s.close();rmSync(root,{recursive:true,force:true,maxRetries:4})})
  s.open=(io={})=>createSeedream({live:true,settings,told:r=>s.told.push(r)},{directory:join(root,'data'),clock:()=>s.at,patience:quick,
    fetcher:(url,init)=>{s.tried++;return fetch(s.url+new URL(url).pathname,init)},...io})
  s.draw=(...args)=>s.open(s.io).generateImage(sample,...args)
  s.fails=async(code,...args)=>{
    const begun=performance.now()
    await assert.rejects(s.draw(...args),{message:code})
    s.took=performance.now()-begun
    return s.told.at(-1)
  }
  s.rows=(table='attempt')=>{
    const db=new DatabaseSync(join(root,'data','seedream-budget.sqlite'),{readOnly:true})
    try {return db.prepare('SELECT * FROM '+table).all().map(r=>({...r}))} finally {db.close()}
  }
  return s
}
const refuse=(status,body='')=>r=>{r.writeHead(status,{'content-type':'application/json'});r.end(body)}
const good=r=>refuse(200,answer)(r)
const trickle=(parts,every,wait=0)=>async r=>{
  await pause(wait)
  r.writeHead(200,{'content-type':'application/json'})
  const step=Math.ceil(answer.length/parts)
  for (let i=0;i<answer.length && !r.destroyed;i+=step) {r.write(answer.slice(i,i+step));await pause(every)}
  r.end()
}

test('line: a picture that keeps arriving is waited for, longer than the wait for its first byte',async t=>{
  const s=await line(t,trickle(12,150,300))
  const begun=performance.now(), picture=await s.draw()
  assert.ok(performance.now()-begun>quick.answer)
  assert.deepEqual([picture.mock,picture.bytes.equals(png)],[false,true])
  const [record]=s.told
  assert.deepEqual([record.result,record.stage,record.status,record.code,record.bytes],['OK','DONE',200,null,answer.length])
  assert.ok(record.waited>=290 && record.waited<quick.answer && record.reading>=1400,JSON.stringify(record))
  assert.deepEqual(s.asked,[{model:'doubao-seedream-5-5-261028',prompt:sample.prompt,size:'2K',response_format:'b64_json',output_format:'jpeg'}])
  const {used,remaining,failed}=s.open().status()
  assert.deepEqual([used,remaining,failed],[1,2,0])
})

test('line: no answer, an answer without a picture, silence halfway and a picture without an end are told apart',async t=>{
  await Promise.all([
    [()=>{},'IMAGE_TIMEOUT','ANSWER',null,{answer:600},590],
    [r=>{r.writeHead(200);r.flushHeaders()},'IMAGE_TIMEOUT','ANSWER',200,{answer:600},590],
    [r=>{r.writeHead(200);r.write(answer.slice(0,40))},'IMAGE_SLOW','PICTURE',200,{silence:600},590],
    [trickle(1000,100),'IMAGE_SLOW','PICTURE',200,{silence:2000,whole:2500},2400],
  ].map(async([serve,code,stage,status,patience,least],i)=>{
    const s=await line(t,serve)
    s.io={patience:{...quick,...patience}}
    const record=await s.fails(code)
    assert.deepEqual([record.stage,record.status,s.asked.length],[stage,status,1],String(i))
    // Silence ends it long before the end of the whole request would.
    assert.ok(s.took>=least && s.took<8000,i+': '+s.took)
    assert.ok(i<2 ? record.bytes===0 : i===2 ? record.bytes===40 : record.bytes>0,i+': '+record.bytes)
    const {used,remaining,failed}=s.open().status()
    assert.deepEqual([used,remaining,failed],[0,3,1])
  }))
})

test('line: a connection that breaks is never asked for twice, one that never came about costs nothing',async t=>{
  const s=await line(t,(r,q)=>q.socket.destroy(),r=>{r.writeHead(200);r.write(answer.slice(0,30),()=>setTimeout(()=>r.destroy(),40))},good)
  assert.deepEqual([(await s.fails('IMAGE_LOST')).stage,(await s.fails('IMAGE_LOST')).stage],['ANSWER','PICTURE'])
  assert.deepEqual([s.asked.length,s.tried],[2,2])
  // Nobody listens there any more.
  const right=s.url, gone=createServer()
  await new Promise(go=>gone.listen(0,'127.0.0.1',go))
  s.url='http://127.0.0.1:'+gone.address().port
  await new Promise(go=>gone.close(go))
  const none=await s.fails('IMAGE_TRANSPORT')
  assert.deepEqual([none.stage,none.status,s.tried-2],['CONNECT',null,2])
  assert.deepEqual([s.open().status().used,s.open().status().failed],[0,2])
  // The second knock gets through, for names, time and certificates as well.
  for (const cause of [{code:'ENOTFOUND',syscall:'getaddrinfo'},{code:'UND_ERR_CONNECT_TIMEOUT'},{code:'ERR_TLS_CERT_ALTNAME_INVALID'},
    {code:'ETIMEDOUT',errors:[{code:'ETIMEDOUT',syscall:'connect'},{code:'ENETUNREACH',syscall:'connect'}]}]) {
    s.at+=86400000
    let knocks=0
    const drawn=await s.open({fetcher:(url,init)=>{
      if (!knocks++) throw Object.assign(TypeError('fetch failed'),{cause})
      return fetch(right,init)
    }}).generateImage(sample)
    assert.deepEqual([knocks,drawn.mock],[2,false],cause.code)
  }
  // It may have been sent. So it stays with the one try.
  for (const cause of [{code:'ECONNRESET',syscall:'read'},{code:'UND_ERR_SOCKET'},undefined]) {
    let knocks=0
    await assert.rejects(s.open({fetcher:()=>{knocks++;throw Object.assign(TypeError('fetch failed'),{cause})}}).generateImage(sample),/^Error: IMAGE_LOST$/)
    assert.equal(knocks,1)
  }
})

test('line: what the service answers is kept as a status and its own short name, nothing more',async t=>{
  const cases=[[400,'InputTextSensitiveContentDetected.PolicyViolation','IMAGE_DECLINED'],[400,'InvalidParameter','IMAGE_BAD_REQUEST'],
    [401,'AuthenticationError','IMAGE_AUTH'],[403,'AccountOverdueError','IMAGE_BALANCE'],[404,'ModelNotOpen','IMAGE_AUTH'],
    [429,'ModelAccountIpmRateLimitExceeded','IMAGE_RATE'],[500,'InternalServiceError','IMAGE_PROVIDER'],[502,'private words, not a name','IMAGE_PROVIDER']]
  const s=await line(t,...cases.map(([status,code])=>refuse(status,JSON.stringify({error:{code,message:'private upstream words'}}))),refuse(503),refuse(200,'broken'),refuse(200,'{"data":[]}'))
  for (const [status,code,want] of cases) {
    const record=await s.fails(want)
    assert.deepEqual([record.status,record.code],[status,/ /.test(code) ? null : code])
    if (s.open().status().failed===mostFailed) s.at+=86400000
  }
  assert.deepEqual([(await s.fails('IMAGE_PROVIDER')).status,(await s.fails('IMAGE_RESPONSE')).status,(await s.fails('IMAGE_RESPONSE')).stage],[503,200,'PICTURE'])
  assert.equal(s.asked.length,cases.length+3)
  assert.doesNotMatch(JSON.stringify(s.rows()),/private|纸船/)
  assert.ok(!readFileSync(join(s.root,'data','seedream-budget.sqlite')).includes(s.key))
})

test('count: only pictures use up the day, failed tries have a limit of their own, and both start again at midnight',async t=>{
  const s=await line(t,good,refuse(500),refuse(500),good,refuse(500),refuse(500),refuse(500),refuse(500),good)
  const day=()=>{const {used,remaining,failed}=s.open().status();return [used,remaining,failed]}
  await s.draw();await s.fails('IMAGE_PROVIDER');await s.fails('IMAGE_PROVIDER');await s.draw()
  assert.deepEqual(day(),[2,1,2])
  for (let i=0;i<4;i++) await s.fails('IMAGE_PROVIDER')
  assert.deepEqual(day(),[2,0,mostFailed])
  await assert.rejects(s.draw(),/^Error: IMAGE_DAILY_TRIES$/)
  assert.equal(s.asked.length,8)
  // 24:00 in UTC+8.
  s.at=Date.UTC(2026,11,22,15,59,59)
  await assert.rejects(s.draw(),/IMAGE_DAILY_TRIES/)
  s.at+=1000
  for (let left=2;left>=0;left--) {await s.draw();assert.deepEqual(day(),[3-left,left,0])}
  await assert.rejects(s.draw(),/^Error: IMAGE_DAILY_CAP$/)
  // A clock that is set back earns nothing.
  s.at-=86400000
  await assert.rejects(s.draw(),/IMAGE_DAILY_/)
  assert.equal(s.asked.length,11)
})

test('count: a drawing cut off by the end of the process stays counted, one that fails after midnight belongs to its own day',t=>{
  const root=mkdtempSync(join(tmpdir(),'count-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  let at=Date.UTC(2026,11,22,15,59,58)
  const open=()=>imageBudget(3,join(root,'data'),()=>at), fail={result:'IMAGE_TIMEOUT',stage:'ANSWER',waited:120000,bytes:0}
  open().reserve()
  const late=open().reserve()
  assert.deepEqual([open().status().used,open().status().failed],[2,0])
  at+=5000
  open().settle(late,fail)
  assert.deepEqual([open().status().used,open().status().failed],[0,0])
  const next=open().reserve()
  open().settle(next,fail)
  open().settle(open().reserve(),{...fail,result:'IMAGE_TRANSPORT'})
  assert.deepEqual([open().status().used,open().status().failed],[0,1])
  const db=new DatabaseSync(join(root,'data','seedream-budget.sqlite'),{readOnly:true})
  try {
    const results=['OPEN','IMAGE_TIMEOUT','IMAGE_TIMEOUT','IMAGE_TRANSPORT']
    assert.deepEqual(db.prepare('SELECT result FROM attempt ORDER BY id').all().map(r=>r.result),results)
    assert.deepEqual(open().recent().map(r=>r.result),results.reverse())
    // What 0.3.5 and older read.
    assert.deepEqual({...db.prepare('SELECT * FROM budget WHERE id=1').get()},{id:1,day:'2026-12-23',used:0})
  } finally {db.close()}
  for (let i=0;i<70;i++) open().settle(open().reserve(),{...fail,result:'IMAGE_TRANSPORT'})
  const again=new DatabaseSync(join(root,'data','seedream-budget.sqlite'),{readOnly:true})
  try {assert.equal(again.prepare('SELECT count(*) AS n FROM attempt').get().n,60)} finally {again.close()}
})

test('line: a picture that arrived is not lost when the count or the window fails',async t=>{
  const s=await line(t,good)
  const told=()=>{throw Error('window gone')}
  const service=createSeedream({live:true,settings:s.settings,told},{directory:join(s.root,'data'),clock:()=>s.at,patience:quick,
    async fetcher() {
      // The file is replaced while the drawing is under way.
      rmSync(join(s.root,'data'),{recursive:true})
      writeFileSync(join(s.root,'data'),'not a folder')
      return new Response(answer)
    }})
  assert.equal((await service.generateImage(sample)).mock,false)
})

test('line: called off by the owner is neither a timeout nor a lost line',async t=>{
  const s=await line(t,()=>{})
  const stop=new AbortController()
  setTimeout(()=>stop.abort(),100)
  assert.equal((await s.fails('IMAGE_ABORTED',stop.signal)).stage,'ANSWER')
  assert.deepEqual(s.rows().map(r=>[r.result,r.stage,r.status]),[['IMAGE_ABORTED','ANSWER',null]])
})

test('window: one plain line for every way a drawing can go',()=>{
  const base={stage:'ANSWER',status:null,code:null,waited:120000,reading:null,bytes:0}
  for (const [record,want] of [
    [{result:'OK',stage:'DONE',status:200,waited:28400,reading:6100,bytes:421000},'画好一张。等绘图服务 28 秒，取图 6 秒，412 KB。'],
    [{result:'IMAGE_TIMEOUT'},'没有画成：连上了，等了 120 秒，绘图服务一直没有回图（IMAGE_TIMEOUT）。'],
    [{result:'IMAGE_SLOW',stage:'PICTURE',status:200,waited:31000,reading:149000,bytes:1873920},'没有画成：等了 31 秒 开始回图，可是网络太慢，又过 149 秒 只收到 1830 KB（IMAGE_SLOW，HTTP 200）。'],
    [{result:'IMAGE_TRANSPORT',stage:'CONNECT',waited:20000},'没有画成：连不上绘图服务，请求没有发出去（IMAGE_TRANSPORT）。'],
    [{result:'IMAGE_LOST',waited:63000},'没有画成：等了 63 秒，连接断了（IMAGE_LOST）。'],
    [{result:'IMAGE_LOST',stage:'PICTURE',status:200,waited:30000,reading:9000,bytes:20480},'没有画成：回图回到一半断了，收到 20 KB（IMAGE_LOST，HTTP 200）。'],
    [{result:'IMAGE_ABORTED',waited:4000},'没有画成：等了 4 秒，中途停下了（IMAGE_ABORTED）。'],
    [{result:'IMAGE_BAD_REQUEST',stage:'PICTURE',status:400,code:'InvalidParameter',waited:900,reading:0,bytes:120},'没有画成：绘图服务没有接受（IMAGE_BAD_REQUEST，HTTP 400，InvalidParameter）。'],
    [{result:'OPEN',stage:null,waited:null,bytes:null},'没有画成：还没有结果，可能还在画，也可能画的时候窗口关了（OPEN）。'],
    [{result:'IMAGE_BYTES',stage:'CHECK',status:200,waited:900,reading:0,bytes:120},'没有画成：回来的内容用不了（IMAGE_BYTES，HTTP 200）。'],
  ]) assert.equal(drawingLine({...base,...record}),want)
})
