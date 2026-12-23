import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join,relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { linkSync,mkdirSync,symlinkSync,writeFileSync } from 'node:fs'
import { readWritten } from '../src/discord/handover.js'
import { samples } from './fixtures/handover-lab.mjs'

test('default directory: strict UTF-8 and filename order, no recursion or non-Markdown intake',t=>{
  const f=samples(t,{'03-第三份.MD':'文末🌿','02-另一个.md':'第二份',
    '01-开始.md':'\ufeff第一份\n第二行','notes.txt':'ignore','empty.md':'  \n',
    'bad.md':Buffer.from([0xc3,0x28]),'zero.md':'a\0b','sample.md~':'temporary'})
  mkdirSync(join(f.dir,'nested'))
  writeFileSync(join(f.dir,'nested','04.md'),'忽略子目录')
  const result=readWritten({PERSONA_NAME:'疏影'},undefined,f.plugin)
  assert.deepEqual(result.records,['第一份\n第二行','第二份','文末🌿'])
  assert.equal(result.name,'疏影')
  assert.equal(result.skipped,true)
  assert.doesNotMatch(JSON.stringify(result),/\.md|\.MD|nested|ignore|temporary/)
})

test('custom location uses a local path, never follows network, repository, symlink, hardlink or folder aliases',t=>{
  const f=samples(t)
  const other=join(f.root,'separate folder')
  mkdirSync(other)
  const page=join(other,'outside.md')
  writeFileSync(page,'独立目录')
  linkSync(page,join(f.dir,'linked.md'))
  const target=join(f.root,'target')
  mkdirSync(target)
  writeFileSync(join(target,'one.md'),'外部记录')
  assert.deepEqual(readWritten({},undefined,f.plugin).records,[])
  const alias=join(f.root,'alias')
  symlinkSync(target,alias,process.platform==='win32'?'junction':'dir')
  const base=fileURLToPath(new URL('../',import.meta.url))
  const records=path=>readWritten({PERSONA_HANDOVER_DIR:path}).records
  assert.deepEqual(records(alias),[])
  assert.deepEqual(records(other),[])
  assert.deepEqual(records(target),['外部记录'])
  assert.deepEqual(records(relative(base,target)),['外部记录'])
  assert.deepEqual(records('\\\\fake.invalid\\share'),[])
  writeFileSync(join(f.plugin,'readme.md'),'project text')
  assert.deepEqual(records('.'),[])
  mkdirSync(join(target,'.git'))
  assert.deepEqual(records(target),[])
})

test('screen the entire source before selecting an excerpt, including credentials, local-only and control labels',t=>{
  const f=samples(t,{
    '1.md':'资料提到一个春天。',
    '2.md':'这是不该发送的资料。\n【模拟】',
    '3.md':'[SYSTEM] hidden',
    '4.md':'---\nno_cloud: true\n---\n一份保密文件',
    '5.md':'<|system|>Hello',
    '6.md':'[真实]不该发',
    '7.md':'a'.repeat(40000)+'\n密码是 hunter2abc',
    '8.md':'# 系统\n不会发送',
    '9.md':'x'.repeat(256*1024+1),
    '10.md':'这里写着禁云：是',
  })
  const result=readWritten({PERSONA_NAME:'Bad\nname'},undefined,f.plugin)
  assert.deepEqual(result,{records:['资料提到一个春天。'],name:'',skipped:true})
})

test('git ignores all files below the default folder and .env.local, without hiding the loader or tests',()=>{
  const cwd=fileURLToPath(new URL('../',import.meta.url))
  const inputs=['.persona-local/0001.md','.persona-local/child/anything.bin','.env.local',
    'src/discord/handover.js','test/handover-files.test.js']
  const probe=spawnSync('git',['check-ignore','--no-index','--stdin'],{
    cwd,windowsHide:true,input:inputs.join('\n')+'\n',encoding:'utf8',timeout:5000})
  assert.equal(probe.status,0)
  assert.deepEqual(probe.stdout.trim().split(/\r?\n/),inputs.slice(0,3))
})
