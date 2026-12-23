import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSeedream,generateImage } from '../src/index.js'
import { base,lab,png,sample,dataURL,ok,localFile } from './fixtures/seedream-lab.mjs'

test('file only: incomplete settings and default factory are offline even with process variables present',async t=>{
  const file=localFile(t)
  const keys=['SEEDREAM_API_KEY','SEEDREAM_BASE_URL','SEEDREAM_MODEL']
  t.after(()=>{for (const k of keys) delete process.env[k]})
  Object.assign(process.env,file.settings)
  t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected network')})
  const cold=createSeedream()
  assert.equal((await cold.generateImage(sample)).mock,true)
  assert.equal(file.reads,0)
  for (const key of keys) {
    const prior=file.settings[key]
    delete file.settings[key]
    assert.equal((await generateImage(sample)).mock,true)
    file.settings[key]=prior
  }
  assert.equal(file.reads,3)
  file.settings.SEEDREAM_DAILY_CAP='0'
  assert.equal((await generateImage(sample)).mock,true)
})

test('Ark single, multiple and absent reference payloads. Files, credentials and endpoints stay out of requests',async t=>{
  const f=lab(t)
  const p=f.open()
  assert.equal(p.status().remaining,3)
  const r=await p.generateImage(sample)
  assert.equal(r.mock,false)
  assert.equal(r.mime,'image/png')
  assert.deepEqual(r.bytes,png)
  await p.generateImage({...sample,referenceImages:[png],size:'2048x2048'})
  await p.generateImage({...sample,referenceImages:[dataURL,png]})
  assert.equal(f.calls[0].url,base+'/images/generations')
  assert.deepEqual(f.calls[0].body,{model:f.file.settings.SEEDREAM_MODEL,prompt:sample.prompt,
    size:'2K',stream:false,sequential_image_generation:'disabled',response_format:'b64_json'})
  assert.equal(f.calls[1].body.image,dataURL)
  assert.equal(f.calls[1].body.size,'2048x2048')
  assert.deepEqual(f.calls[2].body.image,[dataURL,dataURL])
  assert.ok(f.auth)
  assert.ok(!JSON.stringify([f.calls,p,p.status()]).includes(f.file.settings.SEEDREAM_API_KEY))
})

test('Ark Beijing Seedream 5.5 single-image body omits stream and grouping parameters',async t=>{
  const endpoint='https://ark.cn-beijing.volces.com/api/v3'
  const model='doubao-seedream-5-5-261028'
  const f=lab(t,{SEEDREAM_BASE_URL:endpoint,SEEDREAM_MODEL:model})
  const p=f.open()
  await p.generateImage({...sample,size:'1K'})
  assert.equal(f.calls.length,1)
  assert.equal(f.calls[0].url,endpoint+'/images/generations')
  // A PNG is its default. A JPEG gets through a slow line several times faster.
  assert.deepEqual(f.calls[0].body,{model,prompt:sample.prompt,size:'1K',response_format:'b64_json',output_format:'jpeg'})
  // The same family under its other names, and one that knows no such setting.
  for (const [name,extra] of [['seedream-5-5-261028',{output_format:'jpeg'}],['doubao-seedream-5-0-pro-260628',{output_format:'jpeg'}],
    ['doubao-seedream-4-0-260415',{stream:false,sequential_image_generation:'disabled'}],['ep-20261222-abcde',{stream:false,sequential_image_generation:'disabled'}]]) {
    const other=lab(t,{SEEDREAM_BASE_URL:endpoint,SEEDREAM_MODEL:name})
    await other.open().generateImage({...sample,size:'1K'})
    assert.deepEqual(other.calls[0].body,{model:name,prompt:sample.prompt,size:'1K',response_format:'b64_json',...extra})
  }
})

test('Ark 400 exposes only a bounded diagnostic, is asked once and takes no picture away',async t=>{
  const f=lab(t,{},()=>new Response('private upstream response',{status:400}))
  const p=f.open()
  await assert.rejects(p.generateImage(sample),e=>e.message==='IMAGE_BAD_REQUEST')
  assert.equal(f.calls.length,1)
  assert.deepEqual([p.status().used,p.status().failed],[0,1])
})

test('Ark names a refusal, and only its kind is passed on',async t=>{
  for (const [status,code,want] of [[400,'InputTextSensitiveContentDetected.PolicyViolation','IMAGE_DECLINED'],[400,'OutputImageSensitiveContentDetected','IMAGE_DECLINED'],
    [400,'SensitiveContentDetected.Violence','IMAGE_DECLINED'],[400,'InvalidParameter','IMAGE_BAD_REQUEST'],[403,'AccountOverdueError','IMAGE_BALANCE'],
    [403,'AccessDenied','IMAGE_AUTH'],[404,'ModelNotOpen','IMAGE_AUTH'],[500,'InternalServiceError','IMAGE_PROVIDER']]) {
    const f=lab(t,{},()=>Response.json({error:{code,message:'private upstream words'}},{status}))
    await assert.rejects(f.open().generateImage(sample),e=>e.message===want,code)
  }
  const f=lab(t,{},()=>new Response('x'.repeat(200000),{status:400}))
  await assert.rejects(f.open().generateImage(sample),/^Error: IMAGE_BAD_REQUEST$/)
})

test('settings of another package: the named file only, and one count beside it for everything that uses it',async t=>{
  const root=mkdtempSync(join(tmpdir(),'beside-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  const settings=join(root,'.env.local'), key=randomUUID()
  writeFileSync(settings,'SEEDREAM_API_KEY='+key+'\nSEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3\nSEEDREAM_MODEL=doubao-seedream-5-5-261028\nSEEDREAM_DAILY_CAP=2\n')
  const seen=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{seen.push(init.headers.Authorization);return ok()})
  const a=createSeedream({live:true,settings}), b=createSeedream({live:true,settings})
  assert.equal((await a.generateImage(sample)).mock,false)
  assert.equal((await b.generateImage(sample)).mock,false)
  await assert.rejects(a.generateImage(sample),/IMAGE_DAILY_CAP/)
  assert.deepEqual(seen,['Bearer '+key,'Bearer '+key])
  assert.ok(existsSync(join(root,'data','seedream-budget.sqlite')))
  assert.equal(createSeedream({live:true,settings:join(root,'missing','.env.local')}).mode,'mock')
  mkdirSync(join(root,'folder.env'))
  assert.throws(()=>createSeedream({live:true,settings:join(root,'folder.env')}),/ENV_FILE/)
})

test('the smallest square is one that the model accepts',t=>{
  for (const [model,square] of [['doubao-seedream-5-5-261028','1024x1024'],['doubao-seedream-4-0-250828','1024x1024'],['seedream-4-5-251128','2048x2048']])
    assert.equal(lab(t,{SEEDREAM_MODEL:model}).open().square,square)
})

test('one request can be stopped by itself',async t=>{
  const f=lab(t,{},init=>new Promise((_,no)=>init.signal.addEventListener('abort',()=>no(init.signal.reason))))
  const p=f.open(), stop=new AbortController()
  const slow=p.generateImage(sample,stop.signal)
  stop.abort()
  await assert.rejects(slow,/IMAGE_ABORTED/)
  await assert.rejects(p.generateImage(sample,AbortSignal.abort()),/IMAGE_ABORTED/)
  assert.deepEqual([p.status().used,p.status().failed],[0,1])
})

test('compatible v1 endpoint and single-image count, no duplicate path suffix',async t=>{
  const f=lab(t,{SEEDREAM_BASE_URL:'https://gateway.invalid/v1/images/generations/'})
  await f.open().generateImage({...sample,referenceImages:[png]})
  assert.equal(f.calls[0].url,'https://gateway.invalid/v1/images/generations')
  assert.deepEqual(f.calls[0].body,{prompt:sample.prompt,model:f.file.settings.SEEDREAM_MODEL,
    n:1,size:'1024x1024',response_format:'b64_json',image:dataURL})
})

test('invalid settings never authorize transport',t=>{
  const f=lab(t)
  const valid={...f.file.settings}
  for(const bad of [{SEEDREAM_DAILY_CAP:'-1'},{SEEDREAM_DAILY_CAP:'3.5'},{SEEDREAM_DAILY_CAP:'  '},
    {SEEDREAM_DAILY_SHARE:'yes'},{SEEDREAM_BASE_URL:'http://example.invalid/v1'},
    {SEEDREAM_BASE_URL:'https://user:pw@example.invalid/'},{SEEDREAM_BASE_URL:base+'?credential=x'},
    {SEEDREAM_MODEL:'an invalid model'}]) {
    for (const k of Object.keys(f.file.settings)) delete f.file.settings[k]
    Object.assign(f.file.settings,valid,bad)
    assert.throws(()=>f.open(),/SEEDREAM_CONFIG/)
  }
  assert.equal(f.calls.length,0)
})

test('reject unsafe prompts, bad type signatures, over-budget references and raw paths before spending',async t=>{
  // The key of something else in the same file is as private as our own.
  const f=lab(t,{OTHER_SERVICE_SECRET:'moonlight-paper-boat',TINY_KEY:'a'})
  const p=f.open()
  for (const bad of [{prompt:''},{prompt:'x'.repeat(2001)},{prompt:'密码是'+randomUUID()},
    {prompt:f.file.settings.SEEDREAM_API_KEY},{prompt:'船上写着 moonlight-paper-boat'},{size:'9999x9999'},{size:'16:9'},{noCloud:true},
    {n:2},{referenceImages:[dataURL.replace('png','jpeg')]},{referenceImages:['D:/fixture.png']},
    {referenceImages:['https://example.invalid/photo']},{referenceImages:Array(5).fill(png)},
    {referenceImages:[Buffer.alloc(1024*1024*9)]},{referenceImages:[Buffer.from('<html>')]}])
    await assert.rejects(p.generateImage({...sample,...bad}),/IMAGE_/)
  assert.equal(f.calls.length,0)
  assert.equal(p.status().used,0)
  assert.equal((await p.generateImage({prompt:'a paper boat'})).mock,false)
})

test('atomic reservations across instances, restart, explicit cap and UTC+8 day rollover',async t=>{
  const f=lab(t,{SEEDREAM_DAILY_CAP:'2'})
  process.env.SEEDREAM_DAILY_CAP='20'
  t.after(()=>{delete process.env.SEEDREAM_DAILY_CAP})
  const a=f.open(), b=f.open()
  const results=await Promise.allSettled([a.generateImage(sample),b.generateImage(sample),a.generateImage(sample)])
  assert.deepEqual(results.map(r=>r.status),['fulfilled','fulfilled','rejected'])
  assert.equal(results[2].reason.message,'IMAGE_DAILY_CAP')
  assert.equal(f.calls.length,2)
  assert.deepEqual(f.open().status(),{mode:'seedream',day:'2026-04-12',used:2,failed:0,cap:2,remaining:0})
  await assert.rejects(f.open().generateImage(sample),/DAILY_CAP/)
  f.advance(1000)
  assert.equal(b.status().remaining,2)
  await a.generateImage(sample)
  assert.equal(f.open().status().used,1)
  f.advance(-1000)
  await assert.rejects(a.generateImage(sample),/DAILY_CAP/)
  const db=new DatabaseSync(join(f.directory,'seedream-budget.sqlite'),{readOnly:true})
  try {assert.deepEqual(Object.keys(db.prepare('SELECT * FROM budget').get()),['id','day','used'])}
  finally {db.close()}
})

for(const [name,response] of [
  ['auth',()=>new Response('private upstream response',{status:401})],
  ['quota',()=>new Response(null,{status:429})],
  ['invalid JSON',()=>new Response('broken')],
  ['multi-image',()=>Response.json({data:[{},{}]})],
  ['untrusted URL',()=>Response.json({data:[{url:'https://example.invalid/dont-fetch'}]})],
  ['spoofed image',()=>Response.json({data:[{b64_json:Buffer.from('<script>'.repeat(50)).toString('base64')}]})],
  ['uncertain transport',init=>{throw Error(init.headers.Authorization)}],
]) test('one request each time, no disclosure, and a limit for failed ones after '+name,async t=>{
  const f=lab(t,{SEEDREAM_DAILY_CAP:'1'},response)
  for (let i=1;i<=6;i++) {
    await assert.rejects(f.open().generateImage(sample),e=>/^IMAGE_[A-Z_]+$/.test(e.message) && !/DAILY/.test(e.message))
    assert.deepEqual([f.calls.length,f.open().status().used,f.open().status().failed],[i,0,i])
  }
  await assert.rejects(f.open().generateImage(sample),/^Error: IMAGE_DAILY_TRIES$/)
  assert.equal(f.calls.length,6)
})

test('cancel before dispatch is free; a late success after cancellation is unusable and counts as a failed try',async t=>{
  const gate=Promise.withResolvers()
  const f=lab(t,{},()=>gate.promise)
  const abort=new AbortController()
  await assert.rejects(f.open(AbortSignal.abort()).generateImage(sample),/ABORTED/)
  assert.equal(f.calls.length,0)
  const result=f.open(abort.signal).generateImage(sample)
  abort.abort()
  gate.resolve(ok())
  await assert.rejects(result,/ABORTED/)
  assert.deepEqual([f.open().status().used,f.open().status().failed],[0,1])
})
