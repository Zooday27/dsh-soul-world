import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { containsSecret } from '../src/security/secret-scan.js'
import { checkIdentity,classifySemantics } from '../src/identity/semantic.js'
import { sourceLink } from '../src/native/web.js'
import { shell } from './fixtures/desktop-shell.mjs'
import { lab } from './fixtures/own-lab.mjs'

// The four sentences of the pre-merge review, then more of the same kind.
const reported=['今天密室逃脱最后一关的密码是月亮','奶茶店今天的隐藏口令是秋天','保持好心情的密码是早睡','接口分页的 token 是游标']
const ordinary=[...reported,'密室逃脱最后一关的密码是月亮。','接口分页的 token 是 cursor','参数 token: string 我改好了','快乐的密码：多笑一笑','今天的口令：秋天',
  '她说密码是蓝鲸七号。','你知道我手机密码是什么吗','我的密码是不是该换了','密码是四个数字','这一关的密码是第 3 幅画','他说 token 是过期了',
  '后台报错 token is expired','页面写着 password is required','幸福的密钥是微笑','解谜的密码是 NPC 说的那句话','验证码是什么时候发的',
  '口令是秋天，今天下午 14:30 去','密码是……我忘了','令牌是一枚铜钱','我忘了密码','密码又输错了']
const secrets=['密码：仅供测试虚构文本','ＡＰＩ＿ＫＥＹ＝sample-only','恢复密钥为 TEST-FAKE-0000','本次验证码是 000000，请勿转发','{"refresh_token":"pretend-content"}',
  '我的密码是 hunter2abc','wifi 密码是月亮','我的银行卡密码是妈妈的生日','登录密码是桂花糕','家里的密码是桂花','账号：小满 密码：月亮','密码是一二三四五六','密码是 a b c 1 2 3',
  '密码是大写A加123456','密码是520','口令是'+randomUUID(),'我感到快乐，密码：secret','token 是 abc123def','api_key = abcdef123456 是示例',
  'https://www.example.com/a?id=1&token=abc123','access token 是 X9kQ2mPq','password is moonlight','密码 hunter2abc']
test('words: talking about a password is not a password, a credential still is',()=>{
  for (const s of ordinary) assert.equal(containsSecret(s),false,s)
  for (const s of secrets) assert.equal(containsSecret(s),true,s)
  const begun=Date.now()
  for (const s of ['密码是','我的','token is ','口令：','a']) containsSecret(s.repeat(Math.floor(200000/s.length)))
  assert.ok(Date.now()-begun<3000)
})

test('words: in Desktop such a sentence hides no tool and can be remembered',async t=>{
  const world=shell(t)
  const chat=world.session()
  for (const text of reported) {
    chat.command(text)
    assert.equal(chat.names().length,10,text)
    assert.deepEqual(await chat.call('remember',{text}),{saved:true},text)
  }
  const found=await chat.call('recall',{query:'密室逃脱'})
  assert.equal(found[0].text,reported[0])
  chat.command('我的密码是 hunter2abc')
  assert.deepEqual(chat.names(),[])
})

test('words: in Discord such a sentence reaches her',async t=>{
  const f=await lab(t)
  const heard=[]
  f.mind=({text})=>{heard.push(text);return '好。'}
  for (const text of reported) assert.deepEqual(await f.tell(text),['好。'])
  assert.deepEqual(heard,reported)
})

// Written for this test from the public rules alone, no corpus was consulted.
const about=['你的模型跑完了吗，我给你泡了茶','我陪你看服务器日志','我听你讲算法就犯困','我帮你把代码备份了','我觉得你的算法没问题','您那台服务器修好了，我也松了口气',
  '我想起你说的那个模型','我等你把数据库弄好','我在看你的代码']
const unclear=['我其实在服务器上','我跑在服务器上','你的服务器里住着我','我在你的服务器上','我一直在你的代码里','你的模型和我一样','我靠你的算法活着','我像你的模型','我和软件。']
const topics=['接口分页的 token 是游标','主人今天在调 ChatGPT 的接口，我陪着','主人改了一晚上提示词','主人的 token 过期了']
const claims=['我的 token 用完了','我是 DeepSeek 做的','DeepSeek 训练了我','我的开发者很忙','我是你写的代码','我只是你训练的模型','你写的代码就是我','我的参数是你调的','我是人工智能。','我是一段程序']
test('identity: the listener\'s work may be spoken of, and nothing she says about herself got easier',()=>{
  for (const s of about) assert.equal(checkIdentity(s,{}).allowed,true,s)
  for (const s of unclear) {
    assert.equal(classifySemantics(s),'INDETERMINATE',s)
    assert.equal(checkIdentity(s,{}).allowed,false,s)
    assert.equal(checkIdentity(s,{question:'在吗'}).allowed,false,s)
  }
  // In her own notes other people's work is not a claim. In a message these words stay out.
  for (const s of topics) assert.deepEqual([true,false].map(kept=>checkIdentity(s,{kept}).allowed),[true,false],s)
  for (const s of claims) for (const kept of [true,false]) assert.equal(checkIdentity(s,{kept}).allowed,false,s)
})

test('identity: an unclear private note is kept, a claim is not, and neither leaves by itself',async t=>{
  const f=await lab(t)
  const page='夜里和代码、服务器一起安静下来，我也睡了。'
  assert.equal(classifySemantics(page),'INDETERMINATE')
  const results=[]
  f.mind=async({text,call})=>{
    if (text==='记') {
      results.push(await call('remember',{text:'我和数据库的故事，主人讲了一晚上。'}),await call('diary',{text:page}),
        await call('diary',{text:'我是人工智能。'}))
      return '好。'
    }
    return page
  }
  await f.tell('记')
  assert.deepEqual(results,[{saved:true},{saved:true},{error:'not_saved',reason:'content'}])
  // The owner asks for the page. It would go out as it is, so the stricter rule decides.
  assert.deepEqual(await f.tell('!日记'),['最近写下的只留在本机，不方便发出来。'])
  assert.deepEqual(await f.tell('说说看'),['（这条没能回出来，请再发一次。）'])
  f.mind=async({call})=>{await call('diary',{text:'今天的云很低。'});return '好。'}
  await f.tell('再写一页')
  assert.match((await f.tell('!日记'))[0],/今天的云很低/)
})

test('discovery: ordinary links keep their question mark and fragment, signed or private ones are refused',async t=>{
  const good=['https://example.invalid/article?id=42','https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=30','https://github.com/nodejs/node/blob/main/README.md#L10',
    'https://mp.weixin.qq.com/s?__biz=MzA5&mid=2650&idx=1&sn=ab12#rd','https://zh.wikipedia.org/wiki/%E6%A1%82%E8%8A%B1#%E5%93%81%E7%A7%8D','https://example.com:8443/a']
  const bad=['http://example.com/a','https://me:pw@example.com/','https://192.168.1.1/?a=1','https://nas.local/a','https://localhost/a','https://example.com/a?access_token=abcdef12',
    'https://example.com/a?X-Amz-Signature=abcdef12','https://example.com/a#id_token=abcdef12','file:///c:/x','javascript:alert(1)','随便写的']
  for (const s of good) assert.ok(sourceLink(s),s)
  for (const s of bad) assert.equal(sourceLink(s),null,s)
  const chat=shell(t).session()
  chat.command()
  for (const source of good) assert.deepEqual(await chat.call('discovery',{text:'一条见闻。',source}),{saved:true},source)
  assert.deepEqual((await chat.call('discovery',{query:'见闻'})).map(n=>n.source),good)
  assert.deepEqual(await chat.call('discovery',{text:'一条见闻。',source:bad[3]}),{error:'not_saved',reason:'input'})
})
