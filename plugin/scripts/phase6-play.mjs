// Volatile, synthetic, explicitly opt-in. No account login or live agent.
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { deepSeekConnection, loopback, openPhase6 } from '../src/index.js'

const say = s => console.log('  ' + s)
const hour = 3600000, day = 24*hour
const time = n => new Date(n+8*hour).toISOString().slice(5,16).replace('T',' ')
const names = {'/1':'paint','/2':'music','/3':'verse'}
const labels = {AUTH:'密钥未通过验证', BALANCE:'请检查账户余额', RATE_LIMIT:'请求频率受限',
  ABORTED:'等待超时或对话已关闭', MODEL_FAILED:'未收到有效答复，请检查网络与模型设置',
  STALE:'对话状态已改变，旧回答已放弃', IDENTITY_BLOCKED:'这次回答未通过身份检查',
  CONTENT_REFUSED:'回答不符合安全要求', TRUNCATED:'回答未完成', DISPATCH_REFUSED:'本次调用已占用，不重复发送',
  CLOUD_DENIED:'这段内容只保留在本地', POLICY:'这条消息未通过本地检查', LOCAL:'已在本地保存，未发给模型',
  DEFERRED:'对方想晚点回。输入 /时光 推进一小时', UNKNOWN:'送达未知，不会自动重发',
  IN_CONVERSATION:'刚刚聊过', UNANSWERED:'上次分享后还没收到回音', GIVE_SPACE:'先缓一缓',
  DND:'勿扰中', CAP:'今天的额度已用完', SPACING:'距离上次分享太近', REPLY_PENDING:'还有待回复的消息',
  NO_DIARY:'还没有可读的日记', NOT_READY:'当前暂不可用', RESTRICTED_INPUT:'这段内容未通过检查'}
const explain = code => labels[code] ?? '本次没有可发送的内容'
const help = () => {
  say('/1 阿禾 · 水彩直球    /2 微澜 · 吉他慢热    /3 小满 · 短诗与好奇心')
  say('输入一句话聊天，试试「你喜欢什么？」或「如果今天是一种颜色呢？」')
  say('/主动 走到下午，试一次分享    /静音 关闭主动    /时光 前进一小时')
  say('/日记 次日上午读昨夜随笔    /本地 一句话 只存本地    /状态')
  say('/重启 重开本角色    /帮助    /退出 或 0 清理临时库')
}

async function run() {
  const data = fileURLToPath(new URL('../data/',import.meta.url))
  mkdirSync(data,{recursive:true})
  const root = mkdtempSync(join(data,'p6-trial-'))
  let role, world, model, ready = false, count = 0
  const shelves = new Map()
  const lines = createInterface({input:stdin,output:stdout,terminal:!!stdin.isTTY})
  function select(persona) {
    world?.close()
    if (!shelves.has(persona)) {
      const accountId = 'demo-' + persona
      const ownerId = 'demo-owner'
      shelves.set(persona,{persona,accountId,ownerId,now:Date.UTC(2026,3,12,2),
        directory:join(root,persona),channel:loopback({accountId,ownerId})})
    }
    role = shelves.get(persona)
    const shelf = role
    const {directory,channel} = role
    world = openPhase6({synthetic:true,create:!existsSync(directory),directory,channel,
      persona,clock:() => shelf.now,connection:model})
    say('当前 · ' + world.character.name + '  ' + time(role.now) + '  ' + (model ? 'DeepSeek 联网' : '离线'))
    return world.ready
  }
  function show() {
    const messages = role.channel.take()
    for (const m of messages) say((m.proactive ? '主动 · ' : '') + world.character.name + '  ' + m.text)
    return messages.length
  }
  async function step(s) {
    if (Object.hasOwn(names,s)) return select(names[s])
    if (s === '/重启') return select(role.persona)
    if (s === '/帮助') return help()
    if (s === '/状态') {
      const state = world.interaction.status()
      say(time(role.now) + '  ' + world.character.bio)
      say('主动' + (state.settings.enabled ? '已开启' : '已关闭') + ' · 今天 ' +
        state.used + '/' + state.settings.limit + '  来信 ' + world.router.history().length)
      return
    }
    if (s === '/静音') {
      world.interaction.configure({enabled:false})
      say('主动分享已关闭')
      return
    }
    if (s === '/日记') {
      role.now = Math.floor((role.now+8*hour)/day)*day+day+2*hour
      world.life.tick()
      const diary = world.life.diaries().at(-1)
      if (diary) say('昨夜 · ' + diary.text)
      const insight = await world.reflect()
      if (insight) say('再读 · ' + insight.text)
      return
    }
    if (s === '/主动' || s === '/时光') {
      if (s === '/主动') {
        world.interaction.configure({enabled:true})
        const target = Math.floor((role.now+8*hour)/day)*day+8*hour
        role.now = target > role.now ? target : target+day
      } else role.now += hour
      world.life.tick()
      say(time(role.now))
      const result = await world.interaction.poll()
      if (!show()) say(explain(result))
      return
    }
    const noCloud = s.startsWith('/本地 ')
    if (s.startsWith('/') && !noCloud) { say('输入 /帮助 查看命令'); return }
    const status = await world.onText({accountId:role.accountId,kind:'direct',type:'text',
      senderId:role.ownerId,chatId:role.ownerId,fromSelf:false,messageId:'c'+(++count),
      text:noCloud ? s.slice(4).trim() : s,noCloud,sentAt:role.now})
    if (!show()) say(explain(status?.code ?? status?.state))
  }
  const prompt = () => { if (stdin.isTTY) stdout.write('\n  你  › ') }
  lines.on('SIGINT',() => { world?.close();lines.close() })
  try {
    say('窗边来信  ·  合成角色体验  /  本地回环')
    say('请只编写合成对话。不要输入密钥、真实个人信息或过往聊天。')
    say('回车离线。输入大写 LIVE 开启本次联网，来信与获准的上下文将发给 DeepSeek，可能产生费用。')
    say('联网时每次正常回复、主动措辞和日记再读都可能计费。不会后台轮询。')
    prompt()
    for await (const raw of lines) {
      const s = raw.trim()
      if (s === '/退出' || s === '0') break
      if (!ready) {
        if (s === 'LIVE') {
          if (stdin.isTTY && stdout.isTTY) {
            try { model = deepSeekConnection({enabled:true,localFile:true}) }
            catch { say('配置未通过检查，请核对本地文件、模型和官方 HTTPS 地址。') }
          }
          if (!model) say('未配置密钥或当前不是交互终端，已切换离线模式。')
        }
        ready = true
        help()
        await select('paint')
      } else if (s) {
        try { await step(s) } catch (error) { say(explain(error?.code)) }
      }
      prompt()
    }
  } finally {
    lines.close()
    try { world?.close() } finally { rmSync(root,{recursive:true,force:true,maxRetries:4}) }
    say('本次临时库已清理。')
  }
}

run().catch(() => {
  console.error('试用未正常结束。请使用 Node 26.13.0 并检查本目录写入权限和临时库。')
  process.exitCode = 1
})
