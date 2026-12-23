import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname,join,resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { discordConfig } from '../src/discord/config.js'
import { trialSettings } from '../src/native/settings.js'
import { publicFiles } from '../scripts/desktop-pack.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const read=file=>readFileSync(join(root,file),'utf8')
const manifest=JSON.parse(read('plugin/package.json'))

test('release: MIT, in the license file, the manifest and the package',()=>{
  assert.match(read('LICENSE'),/^MIT License\r?\n/)
  assert.equal(manifest.license,'MIT')
  // An accident with npm publish stays impossible.
  assert.equal(manifest.private,true)
  assert.match(read('plugin/scripts/desktop-pack.mjs'),/'\.\.\/LICENSE'/)
})

test('release: batch files get Windows line ends in every copy',()=>{
  assert.match(read('.gitattributes'),/^\*\.cmd text eol=crlf\r?$/m)
})

test('release: the Desktop package has nothing of the Discord bridge in it',()=>{
  const files=publicFiles()
  assert.ok(files.includes('src/native/desktop.js') && files.includes('src/client/settings.js'))
  assert.deepEqual(files.filter(f=>/discord\/(?!handover\.js)|native\/(?:discord|session|mount)\.js/.test(f)),[])
})

test('release: the settings template holds no value that belongs to somebody',()=>{
  const env=parseEnv(read('.env.local.example'))
  for (const [name,value] of Object.entries(env)) {
    if (/_(?:KEY|TOKEN|SECRET|ID|IDS|FILE|DIR)$/.test(name)) assert.equal(value,'',name)
    assert.doesNotMatch(value,/\d{15}|(?<![a-z])[A-Za-z]:[\\/]/,name)
  }
  for (const name of ['DISCORD_BOT_TOKEN','ALLOWED_DISCORD_USER_ID','DEEPSEEK_API_KEY','SEEDREAM_API_KEY']) assert.equal(env[name],'')
})

test('release: the template works as it is, once the three values are filled in',t=>{
  const names=['DEEPSEEK_API_KEY','DISCORD_BOT_TOKEN','ALLOWED_DISCORD_USER_ID','SOUL_WORLD_PERSONA_FILE']
  const saved=names.map(k=>[k,process.env[k]])
  names.forEach(k=>{delete process.env[k]})
  t.after(()=>{for (const [k,v] of saved) if (v!==undefined) process.env[k]=v})
  const env=parseEnv(read('.env.local.example'))
  assert.equal(discordConfig(true,env),null)
  const file={...env,DEEPSEEK_API_KEY:'local-key-0001',DISCORD_BOT_TOKEN:'x'.repeat(30),ALLOWED_DISCORD_USER_ID:'100000000000000002'}
  assert.deepEqual(trialSettings({file,discord:true}),{DEEPSEEK_API_KEY:'local-key-0001',DEEPSEEK_MODEL:'deepseek-flash',
    DISCORD_BOT_TOKEN:'x'.repeat(30),ALLOWED_DISCORD_USER_ID:'100000000000000002',DISCORD_CHAT_MODE:'owner_only'})
  // Every setting in it is one that the program knows.
  const source=['src/discord/config.js','src/native/settings.js','src/model/seedream.js'].map(f=>read('plugin/'+f)).join('\n')
  for (const name of Object.keys(env)) assert.ok(source.includes(name),name)
})

const git=(cwd,...args)=>spawnSync('git',args,{cwd,encoding:'utf8',windowsHide:true})
test('release: Git ignores keys, personas, stores, pictures, logs and scratch',{skip:git(root,'--version').status!==0},t=>{
  const dir=mkdtempSync(join(tmpdir(),'ignore-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}))
  assert.equal(git(dir,'init','-q').status,0)
  copyFileSync(join(root,'.gitignore'),join(dir,'.gitignore'))
  const ignored=file=>git(dir,'check-ignore','-q','--no-index',file).status===0
  for (const file of ['.env','.env.local','plugin/.env.local','plugin/.env.local.bak','.persona-local/a.md','plugin/.persona-local/notes/b.md',
    'main.sqlite','x/w.sqlite-wal','w.sqlite-shm','w.sqlite.bak','media/a.png','plugin/data/media/b.jpg','plugin/data/dsh-soul-world-0.4.0.tgz',
    'a.tgz','logs/x.txt','run.log','plugin/data/node-test-1/x','keys.vault','secrets/x','node_modules/a/index.js','backups/x','RESUME.md'])
    assert.ok(ignored(file),file)
  for (const file of ['.env.local.example','README.md','LICENSE','plugin/package.json','plugin/src/native/album.js','plugin/src/storage/database.js',
    'plugin/test/fixtures/own-lab.mjs']) assert.ok(!ignored(file),file)
})

const readable=['README.md','README.zh-CN.md','plugin/DESKTOP.md','plugin/DSH_NATIVE.md','plugin/SEEDREAM.md']
test('release: links between the public pages lead somewhere, and no internal number is left',()=>{
  for (const file of readable) {
    const text=read(file)
    for (const [,to] of text.matchAll(/\]\((?!https?:|#)([^)#]+)/g)) {
      const path=resolve(root,dirname(file),to)
      assert.ok(existsSync(path),file+' -> '+to)
      if (to.endsWith('.md')) assert.ok(readable.includes(path.slice(resolve(root).length+1).replaceAll('\\','/')),file+' -> '+to)
    }
    assert.doesNotMatch(text,/DSH-20\d\d-|DEC-\d|\bPkg\b|\bPhase \d/,file)
  }
  for (const file of ['README.md','README.zh-CN.md','plugin/DSH_NATIVE.md'])
    for (const [,script] of read(file).matchAll(/npm run ([\w:-]+)/g)) assert.ok(manifest.scripts[script],script)
})

test('release: nothing in the program or its tests points into one computer or at one account',()=>{
  const walk=dir=>readdirSync(join(root,dir),{withFileTypes:true}).flatMap(e=>e.isDirectory() ? walk(dir+'/'+e.name) : dir+'/'+e.name)
  // Checks of scripts that are not part of the public tree have their own folder.
  const files=['plugin/src','plugin/scripts','plugin/locale','plugin/test'].flatMap(walk)
    .filter(f=>!/fixtures\/w1-3\/|(?:runtime-scripts|internal-[\w-]+)\.test\.js$/.test(f))
  assert.ok(files.length>200)
  for (const file of [...files,...readable]) {
    const text=read(file)
    assert.doesNotMatch(text,/\b[A-Za-z]:[\\/]+Users[\\/]+\w/i,file)
    for (const [id] of text.matchAll(/(?<![\w.])\d{17,20}(?![\w.])/g)) assert.match(id,/^\d0{12,}\d*$|^(\d)\1+$/,file+' '+id)
  }
})
