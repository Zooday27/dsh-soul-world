import test from 'node:test'
import assert from 'node:assert/strict'
import { archive, installArchive } from '../scripts/phase5-history.mjs'
import { lab, day } from './fixtures/phase5-lab.mjs'
import { localDialogue } from '../src/phase5/voice.js'

test('TST-023 synthetic: speaker, concrete history, style, prior relationship, no re-introduction or invented facts', async t => {
  const f = lab(t,{start:false,persona:'阿禾，喜欢水彩，说话含蓄。'})
  const profile = f.world.get(1)
  const { total,admitted,last } = installArchive(f.world,f.now)
  assert.deepEqual([total,admitted],[20,16])
  assert.match(await f.chat('你好。'), /小舟.*旧书摊/)
  assert.equal(f.requests[0].perspective.style,'含蓄')
  assert.match(await f.chat('我们的暗号还记得吗？'), /月亮忘带伞/)
  assert.match(await f.chat('我们第一次做了什么？'),/绿单车/)
  assert.match(await f.chat('我那天做了什么？'),/蓝风筝/)
  assert.doesNotMatch(f.chatlog.at(-1).text,/评弹/)
  assert.match(await f.chat('你那天做了什么？'), /评弹/)
  assert.ok(f.world.priors('relation').some(r => r.facet==='familiarity'))
  assert.equal(f.world.migrationInfo().last,last)
  assert.deepEqual(f.world.get(1),profile)
  assert.throws(() => f.world.previewMigration(archive(f.now)), {code:'ALREADY_INITIALIZED'})
  assert.equal(f.world.life.diaries()[0].priorOnly,true)
  assert.deepEqual(f.world.life.evolution(),[])
  assert.equal(f.world.life.development().length,1)
  assert.ok(f.world.priors('emotion').every(r => r.remaining===0))
  assert.equal(f.world.emotions().length,0)
})

test('TST-023 synthetic: filtered turns, permitted technical topics and denied cloud history, no invented gap', async t => {
  const f = lab(t,{start:false})
  installArchive(f.world,f.now)
  const recall = q => f.world.recall(q,{history:true})
  assert.equal(recall('不应留下的甲').length,0)
  assert.equal(recall('机器人').length,0)
  assert.ok(recall('AI绘画').length)
  assert.ok(recall('纸鹤').every(r => r.noCloud))
  assert.equal(f.world.life.events().filter(r => !r.priorOnly).length,0)
  assert.match(await f.chat('那段空白你做了什么？'),/记不清/)
  assert.doesNotMatch(f.chatlog[0].text,/睡觉|忙着|迁移|补算|初始化/)
  assert.doesNotMatch(JSON.stringify(f.requests), /私人纸鹤|人工智能|机器人|不应留下的甲|迁移|导入|补算|priorOnly|halfLife|强度|\d+\.\d+/)
  assert.doesNotMatch(f.world.views.exportData(), /不应留下的甲|我是人工智能|你是机器人/)
})

test('TST-023 synthetic: maximum 128-row batch, restart and distinct offline model registration', async t => {
  const f = lab(t,{start:false})
  assert.equal(installArchive(f.world,f.now,54).admitted,124)
  assert.equal(f.world.recall('风景第54页',{history:true}).length,1)
  const initial = await f.chat('上回还没聊完什么？')
  assert.match(initial,/旧书摊/)
  f.offline(28*day)
  const requests = []
  f.open({connection:{ ...localDialogue(input => requests.push(input)), model:'second-fixture' }})
  assert.equal(await f.chat('上回还没聊完什么？'),initial)
  assert.equal(requests.length,1)
  assert.equal(f.world.life.events().filter(r => r.mode==='chapter').length,1)
  const r = f.world.views.anchors().find(e => e.kind==='thread')
  assert.equal(r.past,true)
  assert.match(f.world.get(r.source).text,/旧书摊/)
  f.world.forget(r.source)
  f.open()
  assert.doesNotMatch(await f.chat('上回还没聊完什么？'),/旧书摊/)
})

test('TST-023 synthetic: unknown remains unknown without matching evidence', async t => {
  const f = lab(t,{start:false})
  const p = f.world.previewMigration(archive(f.now).slice(0,2))
  f.world.publishHistory(p.ticket)
  f.world.life.start({offset:0})
  assert.match(await f.chat('我们一起去过月球吗？'),/没有把握/)
  assert.equal(f.world.relationship().trust,null)
  assert.deepEqual(f.world.commitments(),[])
})
