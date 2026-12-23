import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync,mkdirSync,rmSync,symlinkSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { apply,chatPrompt,inject,neutral,personaReader } from '../src/native/chat.js'
import { clockLine,dated } from '../src/native/notes.js'
import { sandbox,shell } from './fixtures/desktop-shell.mjs'

const written='她叫小满，说话慢，喜欢雨天。她的手机密码是妈妈的生日。'
function prompt() {
  const made={sections:[],contexts:new Map(),quiet:0}
  return {made,systemPrompt:{section:s=>made.sections.push(s),suppressRuntimeContext:()=>{made.quiet++},
    context:c=>made.contexts.set(c.name,c)}}
}

test('chat: without a persona file the whole prompt is the approved neutral line',()=>{
  assert.equal(neutral,'请用中文自然地聊天。')
  assert.equal(personaReader(()=>'')(),neutral)
})

test('chat: the persona is the owner\'s file, word for word, and an edit applies from the next message',t=>{
  const {root}=sandbox(t)
  const file=join(root,'persona.md'), log=[]
  writeFileSync(file,'\uFEFF'+written+'\n')
  const persona=personaReader(()=>file,{report:line=>log.push(line)})
  assert.equal(persona(),written)
  appendFileSync(file,'她怕打雷。\n')
  assert.equal(persona(),written+'\n她怕打雷。')
  assert.deepEqual(log,[])
  rmSync(file)
  assert.equal(persona(),neutral)
  assert.equal(persona(),neutral)
  assert.equal(log.length,1)
  writeFileSync(file,written)
  assert.equal(persona(),written)
})

test('chat: an unusable persona file means the neutral line and one log entry without path or text',t=>{
  const {root}=sandbox(t)
  const put=(name,data)=>{writeFileSync(join(root,name),data);return join(root,name)}
  mkdirSync(join(root,'folder.md'))
  for (const path of [put('persona.json',written),put('empty.md',' \n'),put('large.md','雨'.repeat(30000)),
    put('binary.md',Buffer.from([0xff,0xfe,0x41,0x00])),put('marked.md','【禁云】'+written),put('local.txt',written+'\n仅限本地'),
    put('key.md',written+'\nsk-'+'a1b2'.repeat(8)),put('control.md',written+'\x07'),join(root,'folder.md'),join(root,'missing.md'),
    'persona.md','\\\\server\\share\\persona.md','//server/share/persona.md']) {
    const log=[]
    const persona=personaReader(()=>path,{report:line=>log.push(line)})
    assert.equal(persona(),neutral,path)
    assert.equal(persona(),neutral)
    assert.deepEqual(log,['persona file not used, neutral prompt instead'],path)
  }
  assert.equal(personaReader(()=>join(root,'missing.md'),{refuse:()=>true})(),neutral)
})

// The independent re-review of e7ee860 (R-B3-1).
test('chat: a persona file in a DSH home, behind a linked folder or in a hidden stream is not read',t=>{
  const {root}=sandbox(t)
  const put=(...parts)=>{
    mkdirSync(join(root,...parts.slice(0,-1)),{recursive:true})
    writeFileSync(join(root,...parts),written)
    return join(root,...parts)
  }
  const profile={home:join(root,'host'),dir:join(root,'host','owner')}
  const read=path=>{
    const log=[], persona=personaReader(()=>path,{report:line=>log.push(line),profile})
    const text=persona()
    assert.equal(persona(),text)
    assert.deepEqual(log,text===neutral ? ['persona file not used, neutral prompt instead'] : [])
    return text
  }
  const good=put('mine','persona.md')
  assert.equal(read(good),written)
  symlinkSync(join(root,'mine'),join(root,'linked'),'junction')
  mkdirSync(join(root,'mine','deep'))
  writeFileSync(join(root,'mine','deep','persona.md'),written)
  writeFileSync(good+':stream.md',written)
  for (const path of [put('.dsh','persona.md'),put('.dsh','profiles','desktop','notes','persona.md'),put('.DSH-x','..','.dsh','again.md'),
    put('host','persona.md'),put('host','owner','persona.md'),join(root,'linked','persona.md'),join(root,'linked','deep','persona.md'),
    join(root,'mine','persona.md')+':stream.md']) assert.equal(read(path),neutral,path)
  // A name that only looks similar is fine, and so is a file next to the DSH home.
  for (const path of [put('my.dsh.notes','persona.md'),put('persona.md')]) assert.equal(read(path),written,path)
})

test('chat: a persona file that holds a key is not read, one that tells of a password is',t=>{
  const {root}=sandbox(t)
  const file=join(root,'persona.md')
  const read=text=>{writeFileSync(file,text);return personaReader(()=>file)()}
  const random='3f29a8d0-7c1b-4e55-9a10-c0ffee123456'
  for (const line of ['SEEDREAM_API_KEY='+random,'Authorization: Bearer '+random,'bearer abcdefghijklmnopqrstuvwxyz','DEEPSEEK_API_KEY=ds_custom_abcdef',
    'DEEPSEEK_API_KEY = "abcd1234"','DISCORD_BOT_TOKEN='+random,'DEEPSEEK_API_KEY＝'+random,'client_secret: '+random,'{"apiKey":"'+random+'"}',
    'Basic dXNlcjpwYXNzd29yZA==','sk-'+'a1b2'.repeat(8)]) assert.equal(read(written+'\n'+line),neutral,line)
  for (const line of ['她把口令写成了一首诗。','She has basic knowledge of piano, the bearer of good news.','她的小秘密：半夜偷偷吃冰淇淋。',
    'secret: she hums when nobody listens','她总说密码是月亮。']) assert.equal(read(written+'\n'+line),written+'\n'+line,line)
})

test('chat: one complete prompt, then local time and recent state, without the host\'s work notes',()=>{
  const {made,systemPrompt}=prompt()
  const at=new Date(2026,11,22,9,5).getTime()
  chatPrompt(systemPrompt,{persona:()=>written,state:()=>'近况：快乐',clock:()=>at})
  assert.equal(made.sections.length,1)
  const [section]=made.sections
  assert.deepEqual([section.name,section.complete,section.interpolate,section.text()],['deployment:persona-prefix',true,false,written])
  assert.equal(made.quiet,1)
  assert.equal(made.contexts.get('working-directory:current').required,false)
  const own=made.contexts.get('soul-world')
  assert.equal(own.required,true)
  assert.equal(own.text({}),'现在是2026年12月22日 星期二 09:05。\n近况：快乐')
})

test('chat: clock and dates follow this computer\'s local time through midnight and new year',()=>{
  assert.equal(clockLine(new Date(2026,11,31,23,59).getTime()),'现在是2026年12月31日 星期四 23:59。')
  assert.equal(clockLine(new Date(2027,0,1,0,0).getTime()),'现在是2027年1月1日 星期五 00:00。')
  assert.equal(clockLine(new Date(2027,0,3,12,30).getTime()),'现在是2027年1月3日 星期日 12:30。')
  assert.equal(dated(new Date(2027,0,3,7,5).getTime()),'2027-01-03 07:05')
})

test('chat: the 心世界聊天 preset carries persona, soul tools and compaction, and no wording of its own',async t=>{
  const world=shell(t)
  const [preset,...others]=await world.presets()
  assert.equal(others.length,0)
  assert.equal(preset.id,'soul-world')
  assert.deepEqual(preset.plugins.map(p=>p.name),['dsh-soul-world/src/native/chat.js','@deepseek-ai/dsh-tool-registry-native','cordis:group'])
  assert.deepEqual(preset.plugins[2].config.map(p=>p.name),['@deepseek-ai/dsh-compaction-basic','@deepseek-ai/dsh-command-compact'])
  assert.doesNotMatch(JSON.stringify(preset),/agent powered|coding agent|人工智能/i)
  // The row finds its settings through the profile it was made for, also
  // after they change, and stays usable once the plugin is switched off.
  const {made,systemPrompt}=prompt()
  assert.deepEqual(inject,['systemPrompt'])
  apply({systemPrompt},preset.plugins[0].config)
  const [section]=made.sections, own=made.contexts.get('soul-world')
  assert.equal(section.text(),neutral)
  const file=join(world.root,'persona.txt')
  writeFileSync(file,written)
  world.config.personaFile=file
  assert.equal(section.text(),written)
  const chat=world.session()
  chat.command()
  await chat.call('feel',{emotion:'快乐',text:'散步很开心。'})
  assert.match(own.text({agent:chat.agent}),/^现在是\d{4}年\d{1,2}月\d{1,2}日 星期[日一二三四五六] \d\d:\d\d。\n近况：快乐$/)
  assert.equal(chat.facts(),'近况：快乐')
  world.stop()
  assert.match(own.text({agent:chat.agent}),/^现在是.*。$/)
  assert.equal(section.text(),written)
})
