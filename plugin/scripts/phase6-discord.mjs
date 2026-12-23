import { stdin,stdout } from 'node:process'
import { createInterface } from 'node:readline'
import { mkdirSync,mkdtempSync,rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { openDiscordBot } from '../src/index.js'
import { demo } from '../src/discord/mock.js'

const options = {owner:'主人',friend:'好友',guest:'访客'}
const labels = {
  WORLD_BINDING:'本机会话库绑定不匹配，请核对模型、服务地址和账号。原库保留。',
  WORLD_STORAGE:'本机会话库不完整或一致性检查失败，已隔离。请勿删除或混用数据库。',
  WORLD_START:'本地角色或会话恢复失败，请检查目录、时钟及运行状态。',
  DISCORD_DM:'未通过私信类型或收件人核验',DISCORD_ACCESS:'Discord REST 无法读取频道或服务器',
  DISCORD_PRIVATE:'频道私密性核验未通过',DISCORD_ROOM:'服务器频道不匹配',
  DISCORD_TRANSPORT:'Discord 网络错误',DISCORD_BUSY:'Discord 服务繁忙',DISCORD_COOLDOWN:'Discord 限流等待中',
  DISCORD_ATTACH:'会话接入失败，原因未确认',DISCORD_CLOSED:'连接已关闭',
  HANDOVER_SKIPPED:'部分本地交接资料未通过读取或内容检查，已跳过。',
  HANDOVER_LIMIT:'本次交接资料已按上下文容量节选或略过。',
  SEEDREAM_CONFIG:'绘图设置无效，已禁用付费绘图', SEEDREAM_SKIPPED:'本次主动分享跳过配图',
  READY:'网关已就绪',RESUMED:'已恢复网关会话',DISCORD_HALTED:'已停止重连，请检查设置',
  DISCORD_INTENT:'事件权限不足，请核对 Message Content Intent',
  DISCORD_AUTH:'机器人鉴权失败',DISCORD_GATEWAY:'无法获取网关地址',DISCORD_RECONNECT:'等待重连',
  DISCORD_HEARTBEAT:'心跳中断',DISCORD_FRAME:'收到异常数据',DISCORD_SESSION:'正在恢复会话',
  DISCORD_DENIED:'发信受限，请检查频道权限',DISCORD_LIMIT:'平台限频',
  DISCORD_UNKNOWN:'回执未知，已停止重发',DISCORD_SCOPE:'未能确认频道或用户权限',
  DISCORD_INBOX:'收件状态待检查',DISCORD_SLOW:'访客发言已限速',DISCORD_TIMEOUT:'网关超时',
  LOCAL:'仅保存在本地，不发给模型',AUTH:'模型鉴权失败',RATE_LIMIT:'模型限频',BLOCKED:'回答未通过检查',
  MODEL_FAILED:'模型调用未成功',UNKNOWN:'未能确认送达',FAILED:'发信失败',
}
const say = line => console.log('  '+line)
const prompt = () => {if (stdin.isTTY) stdout.write('\n  › ')}
const data = fileURLToPath(new URL('../data/',import.meta.url))

async function run() {
  mkdirSync(data,{recursive:true})
  const root = mkdtempSync(join(data,'discord-demo-'))
  const lines = createInterface({input:stdin,output:stdout,terminal:!!stdin.isTTY})
  let bot, who='owner',server=false,at=Date.UTC(2026,3,12,2)
  const io = {demoClock:()=>at}
  const opts = {synthetic:true,directory:join(data,'discord-trial-048'),demoDirectory:join(root,'story'),
    notice:code=>{ if (labels[code]) say(labels[code]) }}
  lines.on('SIGINT',()=>{ bot?.close(); lines.close() })
  try {
    say('窗边来信 · Discord 官方机器人 · 仅限合成聊天')
    say('回车离线。输入大写 LIVE 连接 Discord 与 DeepSeek，可能计费。请勿粘贴密钥、历史记录或私人信息。')
    say('LIVE 会把可用的本地交接摘录随主人私信发给 DeepSeek。只放允许上云的合成资料。')
    say('如在 .env.local 中启用 Seedream，配图可能另行计费。主人私信 !画额 查看额度。')
    say('联网内容可能被平台留存。仅邀请已知情并同意使用云模型和本地记忆的试用者。')
    prompt()
    for await (const raw of lines) {
      const line = raw.trim()
      if (line==='0' || line==='/退出') break
      if (!bot) {
        const live = !!(stdin.isTTY && stdout.isTTY && line==='LIVE')
        try { bot=openDiscordBot({...opts,live,localFile:live},io) }
        catch (e) {
          if (!['DISCORD_CONFIG','ENV_FILE','DEEPSEEK_CONFIG'].includes(e.code ?? e.message)) throw e
          say('配置不合格，保持离线。')
          bot=openDiscordBot(opts,io)
        }
        if (bot.mode==='offline') {
          say('离线模拟 · 不连接外部服务。样例允许主人与好友，访客没有权限。')
          if (live) say('缺少有效的 Discord 或 DeepSeek 配置。')
          say('/主人  /好友  /访客  /私聊  /频道  /下午  /明天  /退出')
          say('试试「以后叫我小河吧」后切换身份再问「我的称呼」。主人私聊可用 !帮助。')
          say('输入 /明天 后试 !配图日记 或 !配图发现。离线只演示附件，不出图。')
          await bot.ready
        } else {
          say('联网模式 · '+bot.access+'。请在 Discord 里给机器人发私信。主人私信发送 !帮助。')
          say(bot.images.mode==='seedream' ? 'Seedream 已配置，配图会消耗额度。' : 'Seedream 付费绘图已关闭。')
          say('本机命令只有 /状态 和 /退出。请保持此窗口打开。')
        }
      } else if (line==='/状态') say(bot.status()+' · '+bot.mode+' · '+bot.access)
      else if (bot.mode==='offline') {
        if (['/主人','/好友','/访客'].includes(line)) who=Object.keys(options).find(k=>options[k]===line.slice(1))
        else if (line==='/私聊' || line==='/频道') server=line==='/频道'
        else if (line==='/下午' || line==='/明天') {
          at = Math.floor((at+8*3600000)/86400000)*86400000 +
            (line==='/明天'?26:8)*3600000
          say('时间推进到 '+(line==='/明天'?'次日上午':'下午四点')+'。输入 !检查 或 !发布日记。')
        } else if (line) {
          await bot.type(line,who,server)
          const sent = bot.take()
          if (!sent.length) say('本次没有发送消息。')
          for (const out of sent) {
            const label = out.channel===demo.diary?'日记栏':out.channel===demo.discovery?'发现栏':
              out.channel===demo.chat?'频道':'私聊'
            say(label+' · '+out.text+(out.mockImage?' [模拟配图]':''))
          }
        }
        if (line.startsWith('/')) say('当前 · '+options[who]+' / '+(server?'频道':'私聊'))
      }
      prompt()
    }
  } finally {
    lines.close()
    try { bot?.close() } finally { rmSync(root,{recursive:true,force:true,maxRetries:4}) }
    say('已退出，临时模拟库已清理。联网库单独保留。')
  }
}
run().catch(()=>{
  console.error('试用中断。请核对 Node 26、目录权限与独立库绑定。')
  process.exitCode=1
})
