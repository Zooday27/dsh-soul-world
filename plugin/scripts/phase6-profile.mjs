// Prepare an offline overlay for a new, dedicated DSH home. Never launch
// DSH, read credentials or modify an existing profile.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const data = fileURLToPath(new URL('../data/',import.meta.url))
mkdirSync(data,{recursive:true})
const home = mkdtempSync(join(data,'p6-host-'))
const patch = join(home,'trial.yml')
const discord = process.argv.includes('--discord')
const entry = discord ? 'discord' : 'phase6'
const name = fileURLToPath(new URL('../src/'+entry+'/host.js',import.meta.url)).replaceAll('\\','/')
const config = discord ? { synthetic:true, directory:join(home,'story'), persona:'paint', live:false } : {
  synthetic:true, directory:join(home,'story'), persona:'paint',
  accountId:'actor-demo', ownerId:'owner-demo', live:false, scheduler:false,
}
writeFileSync(patch, JSON.stringify([{insert:[{id:'soulworldtrial',name,config}]}],null,2) + '\n',
  {flag:'wx',mode:0o600})
console.log(home)
