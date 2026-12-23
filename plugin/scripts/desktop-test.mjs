// Run only inside a disposable profile. Do not inherit the user's profile,
// API keys, NODE_OPTIONS, proxies, account, package store or shell hooks.
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {pack,artifact} from './desktop-pack.mjs'
import {desktopApp} from './desktop-app.mjs'

const data=dirname(artifact)
const app=desktopApp()
const script=fileURLToPath(new URL('./desktop-host.mjs',import.meta.url))
mkdirSync(data,{recursive:true})
if (realpathSync.native(data)!==data) throw Error('ROOT')
const sandbox=mkdtempSync(join(data,'sw54-'))
try {
  const env={ELECTRON_RUN_AS_NODE:'1',DSH_TELEMETRY_DISABLED:'1',DEEPSEEK_API_KEY:randomUUID()}
  for (const k of ['SystemRoot','SystemDrive','WINDIR','COMSPEC','PATHEXT']) if (process.env[k]) env[k]=process.env[k]
  for (const k of ['HOME','USERPROFILE','DSH_HOME','LOCALAPPDATA','APPDATA','TEMP','TMP','TMPDIR','XDG_CONFIG_HOME',
    'XDG_CACHE_HOME','XDG_DATA_HOME','PNPM_HOME','NPM_CONFIG_CACHE']) {
    env[k]=join(sandbox,k)
    mkdirSync(env[k])
  }
  env.USERPROFILE=env.HOME
  env.PATH=join(env.SystemRoot,'System32')
  env.NPM_CONFIG_USERCONFIG=join(sandbox,'empty.ini')
  writeFileSync(env.NPM_CONFIG_USERCONFIG,'offline=true\n')
  // Where the Desktop app keeps its own profile.
  const project=join(env.DSH_HOME,'profiles','desktop')
  mkdirSync(project,{recursive:true})
  const release=process.argv.includes('--artifact')?artifact:join(sandbox,'test.tgz')
  if (release!==artifact) pack(release)
  for(const phase of ['install','restart']) {
    const res=spawnSync(join(app,'DeepSeek Harness.exe'),['--expose-internals',script,release,phase],{
      cwd:project,windowsHide:true,env,encoding:'utf8',timeout:95000,maxBuffer:4*1024*1024})
    for (const s of (res.stdout??'').split(/\r?\n/)) if (/^SW054 [A-Z0-9_ .:-]+$/.test(s)) console.log(s)
    if (res.status!==0 || !res.stdout?.includes('SW054 DONE')) {process.exitCode=1;break}
  }
} finally {
  if (realpathSync.native(sandbox)!==sandbox || dirname(sandbox)!==data) throw Error('CLEANUP')
  rmSync(sandbox,{recursive:true,maxRetries:6})
  console.log('SW054 CLEAN')
}
