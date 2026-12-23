// One still image per call, no tool calls, streaming or follow-up URLs. What
// may have reached the service is never asked for twice.
import { realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { localSettings } from '../security/local-settings.js'
import { containsSecret } from '../security/secret-scan.js'
import { imageBudget } from './image-budget.js'

const MiB = 1024*1024
const placeholder = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const fail = code => { throw Error(code) }

// Drawing takes 12 to 30 seconds. On a bad evening the line to another country
// needs longer than that for the picture alone. So there is one end for the
// wait until the first byte and another for the rest: nobody hangs up on a
// picture that is still arriving.
const patience = {answer:120000,silence:30000,whole:180000}
export const longestDrawing = patience.whole
// A request was made, and this is what became of it.
export const failedDrawing = new Set(['IMAGE_BAD_REQUEST','IMAGE_DECLINED','IMAGE_AUTH','IMAGE_BALANCE','IMAGE_RATE','IMAGE_PROVIDER',
  'IMAGE_RESPONSE_LIMIT','IMAGE_RESPONSE','IMAGE_BYTES','IMAGE_TIMEOUT','IMAGE_SLOW','IMAGE_LOST','IMAGE_TRANSPORT','IMAGE_ABORTED'])

// No connection came about, so nothing was asked and nothing is owed.
function unreached(error) {
  const cause = error?.cause
  const refused = e=>['connect','getaddrinfo'].includes(e?.syscall) || e?.code==='UND_ERR_CONNECT_TIMEOUT' ||
    /^(?:ERR_TLS|ERR_SSL|CERT_|UNABLE_TO|SELF_SIGNED|DEPTH_ZERO)/.test(e?.code)
  return refused(cause) || Array.isArray(cause?.errors) && cause.errors.length>0 && cause.errors.every(refused)
}

function configuration(file) {
  const {SEEDREAM_API_KEY:key, SEEDREAM_BASE_URL:base, SEEDREAM_MODEL:model,
    SEEDREAM_DAILY_CAP:raw='3',SEEDREAM_DAILY_SHARE:share='false'} = file
  if (!key || !base || !model || raw==='0') return null
  if (!/^[!-~]{12,512}$/.test(key) || !/^[a-z0-9._-]{1,128}$/i.test(model) ||
      model.includes(key) || base.includes(key) || !/^[1-9]\d{0,2}$/.test(raw) ||
      !['true','false'].includes(share) || process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')
    fail('SEEDREAM_CONFIG')
  let url
  try { url=new URL(base) } catch { fail('SEEDREAM_CONFIG') }
  if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
      !url.hostname.includes('.') || /^[\d.]+$/.test(url.hostname) ||
      !/^\/[a-zA-Z0-9_./-]*$/.test(url.pathname) || containsSecret(base) || containsSecret(model))
    fail('SEEDREAM_CONFIG')
  const prefix = url.pathname.replace(/\/+$/,'').replace(/\/images\/generations$/,'')
  const ark = prefix.endsWith('/api/v3') ||
    ['ark.ap-southeast.bytepluses.com','ark.cn-beijing.volces.com'].includes(url.hostname)
  const endpoint = url.origin + (prefix || (ark?'/api/v3':'/v1')) + '/images/generations'
  return {endpoint,model,key,cap:Number(raw),ark,share:share==='true'}
}

export function format(bytes) {
  if (bytes.length<24 || bytes.length>8*MiB) fail('IMAGE_BYTES')
  if (bytes.toString('hex',0,8)==='89504e470d0a1a0a' && bytes.toString('ascii',12,16)==='IHDR' &&
      bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND') return 'png'
  if (bytes.toString('hex',0,3)==='ffd8ff' && bytes.toString('hex',bytes.length-2)==='ffd9') return 'jpeg'
  fail('IMAGE_BYTES')
}

function decode(value) {
  if (typeof value!=='string' || !value.length || value.length>12*MiB ||
      value.length%4 || !/^[a-z0-9+/]+={0,2}$/i.test(value)) fail('IMAGE_BYTES')
  return Buffer.from(value,'base64')
}

function references(images) {
  if (!Array.isArray(images) || images.length>4) fail('IMAGE_REFERENCES')
  const out=[]
  let total=0
  for (const ref of images) {
    let data,kind
    if (ref instanceof Uint8Array && ref.byteLength<=8*MiB) data=Buffer.from(ref)
    else if (typeof ref==='string') {
      const prefix=/^data:image\/(png|jpeg);base64,/.exec(ref)
      if (!prefix) fail('IMAGE_REFERENCES')
      kind=prefix[1]
      data=decode(ref.slice(prefix[0].length))
    } else fail('IMAGE_REFERENCES')
    const type=format(data)
    total+=data.length
    if (total>8*MiB || kind && type!==kind) fail('IMAGE_REFERENCES')
    out.push('data:image/'+type+';base64,'+data.toString('base64'))
  }
  return out
}

function validSize(size) {
  if (typeof size!=='string') return false
  if (['1K','1.5K','2K','3K','4K','auto'].includes(size)) return true
  if (!/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(size)) return false
  const [w,h] = size.split('x').map(Number)
  return w*h<=16777216 && w*h>=262144 && w<=3*h && h<=3*w
}

// arrived is told of every piece, so that the caller sees it is still coming.
async function json(response,most,arrived) {
  const parts=[]
  let bytes=0
  if (!response.body) fail('IMAGE_RESPONSE')
  for await (const chunk of response.body) {
    bytes+=chunk.byteLength
    arrived(chunk.byteLength)
    if (bytes>most) fail('IMAGE_RESPONSE_LIMIT')
    parts.push(chunk)
  }
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts))) }
  catch { fail('IMAGE_RESPONSE') }
}

// Ark names the reason in a short body. Only its name for it is kept.
async function refusal(response,arrived) {
  let code=''
  try { code=String((await json(response,65536,arrived)).error?.code ?? '') } catch { /* The status has to do. */ }
  const kind = /SensitiveContentDetected/.test(code) ? 'IMAGE_DECLINED' : code==='AccountOverdueError' ? 'IMAGE_BALANCE' :
    ({400:'IMAGE_BAD_REQUEST',401:'IMAGE_AUTH',402:'IMAGE_BALANCE',403:'IMAGE_AUTH',404:'IMAGE_AUTH',
      429:'IMAGE_RATE'})[response.status] ?? 'IMAGE_PROVIDER'
  return Object.assign(Error(kind),{provider:/^[\w.-]{1,80}$/.test(code) ? code : null})
}

async function unpack(response,arrived) {
  if (!response.ok) throw await refusal(response,arrived)
  const body=await json(response,12*MiB,arrived)
  if (body.error || !Array.isArray(body.data) || body.data.length!==1 || body.data[0]?.error ||
      body.usage?.generated_images>1 || !body.data[0]?.b64_json) fail('IMAGE_RESPONSE')
  return decode(body.data[0].b64_json)
}

function image(bytes,mock) {
  const ext=format(bytes)
  return {bytes,mock,mime:'image/'+ext,filename:'seedream.'+(ext==='jpeg'?'jpg':ext)}
}

// told hears how each request went: the stage it reached, the status, times and
// size. Never a prompt, a key or an address.
export function createSeedream({live=false,signal,settings,told}={},io={}) {
  // No process env overrides. Explicit direct invocation or a local-file
  // enabled host is the only route to the fixed plugin/.env.local. The Desktop
  // plugin has no such file beside it and names the owner's one in settings.
  const file = live===true ? localSettings(settings) : {}
  const cfg = configuration(file)
  const fetcher = io.fetcher ?? globalThis.fetch
  const testTransport = io.fetcher && io.fetcher !== globalThis.fetch
  // The count of the day belongs to the key. It lies in data beside that file,
  // so everything that draws with the same settings shares it.
  const beside = cfg && settings ? join(realpathSync.native(dirname(settings)),'data') : undefined
  const budget = cfg && (testTransport ? imageBudget(cfg.cap,io.directory ?? beside,io.clock) : imageBudget(cfg.cap,beside))
  // Every key in that file, also one that belongs to something else.
  const secrets = Object.keys(file).filter(k=>/(?:KEY|TOKEN|SECRET)$/.test(k)).map(k=>file[k]).filter(v=>v.length>=8)
  const sensitive = value=>typeof value!=='string' || secrets.some(s=>value.includes(s))
  const mode = cfg?'seedream':'mock'
  const limits = {...patience,...io.patience}
  // until ends this one request, beside the signal of the whole session.
  async function generateImage(request,until) {
    if (!request || Object.getPrototypeOf(request)!==Object.prototype ||
        Reflect.ownKeys(request).some(k=>!['prompt','referenceImages','size'].includes(k))) fail('IMAGE_INPUT')
    const {prompt,referenceImages=[],size=cfg && !cfg.ark?'1024x1024':'2K'} = request
    if (sensitive(prompt) || containsSecret(prompt) || !prompt.trim() || prompt.length>2000 ||
        /[\x00-\x08\x0b-\x1f\x7f]/.test(prompt) || !validSize(size)) fail('IMAGE_INPUT')
    const refs = references(referenceImages)
    if (signal?.aborted || until?.aborted) fail('IMAGE_ABORTED')
    if (!cfg) return image(decode(placeholder),true)
    // Seedream 5 draws one image. Its API does not list the older streaming or
    // group controls, even with their disabled values. It sends a PNG unless it
    // is told otherwise, and a JPEG is several times smaller on a slow line.
    const five = /^(?:doubao-)?seedream-5-/i.test(cfg.model)
    const options = !cfg.ark ? {n:1} : five ? {output_format:'jpeg'} : {stream:false,sequential_image_generation:'disabled'}
    const body = JSON.stringify({
      model:cfg.model,prompt:prompt.trim(),size,response_format:'b64_json',
      ...options,
      ...(refs.length && {image:refs.length===1?refs[0]:refs}),
    })
    const ticket = budget.reserve()
    const called = [signal,until].filter(Boolean), hang = new AbortController()
    const stop = AbortSignal.any([hang.signal,...called])
    const begun = performance.now(), since = ()=>Math.round(performance.now()-begun)
    const record = {result:'OK',stage:'ANSWER',status:null,code:null,waited:null,reading:null,bytes:0}
    let timer
    const within = ms=>{clearTimeout(timer);timer=setTimeout(()=>hang.abort(),Math.max(0,ms))}
    const arrived = size=>{
      if (record.waited===null) Object.assign(record,{stage:'PICTURE',waited:since()})
      record.bytes+=size
      within(Math.min(limits.silence,limits.whole-since()))
    }
    async function ask(again) {
      try {
        return await fetcher(cfg.endpoint,{method:'POST',credentials:'omit',cache:'no-store',
          headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json'},
          redirect:'error',signal:stop,body})
      } catch (error) {
        // On a line that loses packets, the second knock often gets through.
        if (again && !stop.aborted && unreached(error)) return ask(false)
        throw error
      }
    }
    try {
      within(limits.answer)
      const response = await ask(true)
      record.status = response.status
      const data = await unpack(response,arrived)
      if (stop.aborted) fail('IMAGE_ABORTED')
      record.stage = 'CHECK'
      const drawn = image(data,false)
      record.stage = 'DONE'
      return drawn
    } catch (error) {
      const word = error?.message
      record.result = called.some(s=>s.aborted) ? 'IMAGE_ABORTED' :
        failedDrawing.has(word) && word!=='IMAGE_ABORTED' ? word :
          stop.aborted ? record.stage==='ANSWER' ? 'IMAGE_TIMEOUT' : 'IMAGE_SLOW' :
            unreached(error) ? 'IMAGE_TRANSPORT' : 'IMAGE_LOST'
      if (record.result==='IMAGE_TRANSPORT') record.stage = 'CONNECT'
      if (error?.provider && !sensitive(error.provider)) record.code = error.provider
      fail(record.result)
    } finally {
      clearTimeout(timer)
      if (record.waited===null) record.waited = since()
      else record.reading = since()-record.waited
      // A picture that is here must not be lost over the bookkeeping. If settle
      // fails, one stays counted, whatever became of it.
      for (const note of [()=>budget.settle(ticket,record),()=>told?.(record)]) try { note() } catch { /* See above. */ }
    }
  }
  // The smallest square a model draws. Only 4.5 insists on a larger one.
  const square = /seedream-4-5/i.test(cfg?.model) ? '2048x2048' : '1024x1024'
  return Object.freeze({generateImage,mode,square,sensitive,dailyShare:cfg?.share===true,attempts:()=>budget?.recent() ?? [],
    status:()=>({mode,...(budget ? budget.status() : {cap:0,used:0,remaining:0})})})
}

// Direct, trusted local use. The Discord bridge never exposes arbitrary
// generation prompts to chat, bot commands, agents or guest sessions.
export async function generateImage(request) {
  return createSeedream({live:true}).generateImage(request)
}
