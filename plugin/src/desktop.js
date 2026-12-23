// Desktop's package resolver supplies the same Schemastery instance as Cordis.
import z from '@deepseek-ai/schemastery'
import { mountDesktop } from './native/desktop.js'

export const name = 'dsh-soul-world'
export const inject = ['agents','tools','systemPrompt','profileContext']
export const Config = z.object({
  dataDir:z.string().default('').description('独立数据父目录（本机绝对路径）。留空使用本机应用数据目录。切换后新建会话。').volatile(),
  personaFile:z.string().default('').description('「心世界聊天」的人物说明（本机绝对路径，.md 或 .txt，UTF-8，不超过 64 KB）。全文会交给当前模型。留空或无法读取时，只用一句中性设定。').volatile(),
  autonomy:z.boolean().default(false).description('自己的时间。默认关闭。打开后，DSH 开着时，角色每天最多有四次自己的时间，用来记一点生活、上网搜索和看公开网页、晚上写日记。使用默认模型，会产生少量用量。没有人物说明时，要先有几条自己的记录才会开始。关闭后立即停下。').volatile(),
  seedreamFile:z.string().default('').description('可选的绘图设置（本机绝对路径），指向写有 SEEDREAM 设置的 .env.local。留空时不能画新图片。密钥只留在那个文件里。每画一张都会计费，默认每天最多 3 张，和 Discord 合计。').volatile(),
  handoverDir:z.string().default('').description('可选的书面背景目录（本机绝对路径）。留空关闭。仅读取可交给当前模型的 Markdown。').volatile(),
})
export const apply = mountDesktop
