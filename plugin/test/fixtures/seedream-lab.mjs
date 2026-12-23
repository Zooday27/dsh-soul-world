import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createSeedream } from '../../src/index.js'

export const base = 'https://ark.ap-southeast.bytepluses.com/api/v3'
export const sample = {prompt:'纸船在明亮的窗边，淡蓝色水彩。'}
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
// Only what the plugin looks at: how a JPEG begins and ends.
export const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffdb00430001ffd9','hex')
export const dataURL = 'data:image/png;base64,'+png.toString('base64')
export const ok = () => Response.json({data:[{b64_json:png.toString('base64')}],usage:{generated_images:1}})

// Never open the developer's .env.local, including on a live-shaped test.
export function localFile(t,extra={}) {
  const settings={SEEDREAM_API_KEY:randomUUID(),SEEDREAM_MODEL:'seedream-4-5-251128',
    SEEDREAM_BASE_URL:base,...extra}
  const local=new URL('../../.env.local',import.meta.url)
  const stat=fs.lstatSync,read=fs.readFileSync
  let count=0
  const metadata=t.mock.method(fs,'lstatSync',(file,...args)=>file.href===local.href ?
    {size:250,nlink:1,isFile:()=>true}:stat(file,...args))
  const contents=t.mock.method(fs,'readFileSync',(file,...args)=>{
    if (file.href!==local.href) return read(file,...args)
    count++
    return Object.entries(settings).map(([k,v])=>k+'='+v).join('\n')
  })
  syncBuiltinESMExports()
  t.after(()=>{
    metadata.mock.restore()
    contents.mock.restore()
    syncBuiltinESMExports()
  })
  return {settings,get reads(){return count}}
}

export function lab(t,extra={},response=ok) {
  const directory=mkdtempSync(join(tmpdir(),'seedream-lab-'))
  t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:4}))
  let at=Date.UTC(2026,3,12,15,59,59),auth=true
  const calls=[]
  const file=localFile(t,extra)
  const io={directory,clock:()=>at,fetcher:async (url,init)=>{
    auth &&= init.headers.Authorization === 'Bearer '+file.settings.SEEDREAM_API_KEY &&
      init.method==='POST' && init.headers['Content-Type']==='application/json' &&
      init.redirect==='error' && init.credentials==='omit'
    calls.push({url,body:JSON.parse(init.body)})
    return response(init)
  }}
  return {file,calls,directory,open:(signal)=>createSeedream({live:true,signal},io),
    advance:ms=>{at+=ms},get auth(){return auth}}
}
