import test from 'node:test'
import assert from 'node:assert/strict'
import {recallWindow} from '../src/phase6/recall.js'
import {samples} from './fixtures/handover-lab.mjs'
import {lab} from './fixtures/discord-lab.mjs'
import {completion,hour} from './fixtures/phase6-lab.mjs'

function select(lines,q) {
  const rows=lines.concat(Array(6).fill('刚刚的一句话')).map((body,i)=>({body,created:i*22000}))
  return recallWindow(rows,q).map(r=>r.body)
}
test('a later correction and the introduction survive retrieval in chronological order',()=>{
  const first='我准备周一去拿唱片。'
  const revised='我改主意了，周二去拿唱片。'
  const lines=[first,'不要迟到','好','对啦','出发了',revised]
  const hit=select(lines,'我之前说哪天去拿唱片？')
  assert.equal(hit[0],first)
  assert.equal(hit.at(-1),revised)
  assert.deepEqual(select(lines,'你吃过饭了吗？'),[])
})
test('a short subject can recover a more specific noun, including its next message',()=>{
  const hit=select(['一把旧雨伞，比我还高','我给它起名叫乌云。','没什么啦','好的','隔天','伞终于用上了'],'还记得那把伞叫什么吗')
  assert.ok(hit.includes('我给它起名叫乌云。'))
  assert.ok(hit.includes('伞终于用上了'))
})
test('bounded recall uses message time and skips arbitrary fragments of English',()=>{
  const rows=['海边相册','同一小段','晚上的话',...Array(7).fill('闲聊')].map((body,i)=>({body,created:i,occurred:i*61000}))
  assert.deepEqual(recallWindow(rows,'还记得相册吗').map(r=>r.body),['海边相册','同一小段'])
  assert.deepEqual(select(['A'],'记得AB吗'),[])
  assert.deepEqual(select(['单词'.repeat(121)],'记得单词吗'),[])
  const many=select(Array.from({length:130},(_,i)=>'旧物'+i+'旧'.repeat(90)),'还记得旧物吗')
  assert.ok(many.length>1 && many.length<=8)
  assert.ok(many.join('').length<=720)
  assert.ok(!many.includes('旧物0'+'旧'.repeat(90)))
})
test('restrictions and send state fence old matches, even after reopening the synthetic world',async t=>{
  samples(t,{'01.md':'虚拟测试用的旅行札记。'})
  const f=await lab(t,{handover:true,model:(_,i)=>i===2?new Response(null,{status:401}):completion('嗯。')})
  await f.say('红围巾挂在玄关。')
  await f.say('红围巾藏在地窖。')
  await f.say('/本地 红围巾在车库。')
  for(let i=0;i<7;i++) await f.say('先聊别的'+i)
  f.advance(12*hour)
  await f.open()
  await f.say('还记得红围巾吗？')
  const pack=JSON.parse(f.prompts.at(-1).messages[1].content)
  assert.ok(pack.earlier.some(e=>e.user==='红围巾挂在玄关。'))
  assert.doesNotMatch(JSON.stringify(pack),/车库|地窖/)
})
