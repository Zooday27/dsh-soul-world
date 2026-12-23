import test from 'node:test'
import assert from 'node:assert/strict'
import { relation,search } from '../src/native/notes.js'
import { shell } from './fixtures/desktop-shell.mjs'

// The independent re-review of e7ee860 (R-B2-1): characters such as 上, 可 and
// 说 counted as mere filling, so 上海 fell apart and the 海 that was left over
// matched a note about the sea. Synthetic notes only.
const home=['纸船叫银杏。','主人的猫叫年糕，今年三岁。','主人不吃香菜。','主人下周三要去复诊。','主人正在写毕业论文。',
  '主人喜欢在雨天听爵士乐。','主人的生日是三月十四。','我们约好春天一起去看海。','主人的弟弟在杭州读大学。','她最怕打雷。',
  '楼下的面包店周一休息。','主人养了一盆薄荷。','她小时候学过两年钢琴。','主人把钥匙放在玄关的蓝碗里。']
const daily=['主人在上海工作。','主人最爱喝冰可乐。','主人在学前端开发。','主人喜欢看推理小说。','主人周末喜欢做饭。',
  '重要文件锁在书房抽屉。','主人的猫平时只吃冻干。','今天一直在下雨。','申请的条件是英语流利。','姐姐是学会计的。']
const asked=[['他在上海吗',0],['上海出差',0],['上海冷不冷',0],['家里有可乐吗',1],['可乐放冰箱了吗',1],['前端项目忙吗',2],['有小说吗',3],
  ['做饭买什么菜',4],['猫爱吃什么',6],['下雨带伞了吗',7],['有什么条件',8],['会计考试难吗',9]]
const store=texts=>texts.map((text,i)=>({text,i}))
const found=(texts,question)=>{const r=search(store(texts),question);return r.matched ? r.notes.map(n=>n.text) : null}

test('recall: half of a word is no word, so a subject that was never noted does not match another note',async t=>{
  const chat=shell(t).session()
  chat.command()
  for (const text of home) { chat.command();assert.deepEqual(await chat.call('remember',{text}),{saved:true}) }
  for (const [query,wrong] of [['他在上海吗','看海'],['家里有可乐吗','爵士乐'],['有小说吗','小时候']]) {
    chat.command()
    const answer=await chat.call('recall',{query})
    assert.equal(answer.matched,false,query+' matched '+wrong)
    assert.ok(answer.recent.length>=4)
  }
  // The same trap with other everyday words. None of them is in this store.
  for (const query of ['成都冷吗','有太阳吗','有被子吗','买地图了吗','过年呢','他个子高吗','坐地铁吗','后天有空吗','前台在哪','他去年去哪了',
    '要求是什么','下午有事吗','中秋怎么过','邮件发了吗','面条好吃吗','有时间吗','对象是谁','机会','理想','重要吗','床上','山东','花生','海鲜','书店','酒吧几点关',
    '工资什么时候发','来信了吗','条约','向日葵','到场','可颂']) assert.equal(found(home,query),null,query)
})

test('recall: ordinary questions find the note that answers them',async t=>{
  const chat=shell(t).session()
  for (const text of daily) { chat.command();await chat.call('remember',{text}) }
  for (const [query,i] of asked) {
    chat.command()
    const answer=await chat.call('recall',{query})
    assert.ok(Array.isArray(answer),query+' found nothing')
    assert.deepEqual(answer.map(n=>n.text),[daily[i]],query)
  }
  for (const [notes,query,want] of [
    [['主人对花生过敏。','主人的爸爸爱种花。'],'他对什么过敏','主人对花生过敏。'],
    [['主人对花生过敏。','主人的爸爸爱种花。'],'花开了吗','主人的爸爸爱种花。'],
    [['主人的妈妈住在成都。','主人完成了作业。'],'成都好玩吗','主人的妈妈住在成都。'],
    [['主人小时候住在海边。','主人每天坐一小时公交。'],'小时候住哪','主人小时候住在海边。'],
    [['主人弹吉他五年了。','主人在学做菜。'],'吉他学多久了','主人弹吉他五年了。'],
    [['主人的车停在地下二层。','巷口有家书店。'],'车停在哪','主人的车停在地下二层。'],
    [['主人买了一把新伞。','今天很累。'],'带伞了吗','主人买了一把新伞。'],
    [['主人不太能吃辣。','今天很累。'],'辣','主人不太能吃辣。'],
    [['主人晚上不吃主食。','主人晚上常失眠。','主人不吃葱。'],'晚上吃什么','主人晚上不吃主食。'],
    [['主人每周三晚上打羽毛球。','主人周五晚上开会。'],'周三晚上有空吗','主人每周三晚上打羽毛球。'],
  ]) assert.deepEqual(found(notes,query),[want],query)
})

test('recall: without the note that answers it, the same question claims no match',()=>{
  for (const [i,text] of daily.entries()) for (const [query] of asked.filter(a=>a[1]===i))
    assert.equal(found([...home,...daily].filter(t=>t!==text),query)?.find(t=>!t.includes('猫')) ?? null,null,query)
  // What was said most, such as 喜欢 or 最近, proves nothing next to a real subject.
  assert.equal(found(['主人喜欢看推理小说。','主人喜欢听雨。'],'最喜欢的电影'),null)
  assert.deepEqual(found(['主人喜欢看推理小说。','主人在上海工作。'],'喜欢什么'),['主人喜欢看推理小说。'])
})

test('recall: a new note is linked to what it draws on, not to half a word',()=>{
  const all=['主人的猫很粘人。','我们约好春天一起去看海。','主人喜欢在雨天听爵士乐。','主人在上海工作。','主人今天很累。']
  const drawn=text=>relation(text,all.map((_,i)=>i),all).map((score,i)=>score>0 && i).filter(Number.isInteger)
  assert.deepEqual(drawn('猫打翻了水杯。'),[0])
  assert.deepEqual(drawn('主人从上海回来了。'),[3])
  assert.deepEqual(drawn('主人今天喝了可乐，觉得很开心。'),[])
})
