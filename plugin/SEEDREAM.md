# Seedream 可选配图

角色可以自己画图、换头像，见 [DSH 原生试用和 Discord](DSH_NATIVE.md) 的「图片和头像」。桌面版和 Discord 用同一份设置和同一个每日次数。

## 配置

在 `plugin/.env.local` 增加以下设置，按自己的账号选择模型或推理接入点。前面三项缺任一项就不开启付费生成。**所有 SEEDREAM 设置只从这个文件读取**，进程环境、命令行、DSH 行配置和聊天内容都不能提供或替换它们。

```dotenv
SEEDREAM_API_KEY=<专用绘图密钥>
SEEDREAM_BASE_URL=https://ark.ap-southeast.bytepluses.com/api/v3
SEEDREAM_MODEL=<账号已开通的Seedream模型或推理接入点ID>
SEEDREAM_DAILY_CAP=3
SEEDREAM_DAILY_SHARE=false
```

- 国内火山方舟用 Seedream 5.5 时，填 `SEEDREAM_BASE_URL=https://ark.cn-beijing.volces.com/api/v3` 和 `SEEDREAM_MODEL=doubao-seedream-5-5-261028`。
- 以上示例为 [BytePlus ModelArk 图像生成接口](https://docs.byteplus.com/en/docs/ModelArk/image-generation-api)的地址。请核对账号区域、[可用模型与尺寸](https://docs.byteplus.com/en/docs/modelark/image-generation-tutorial)和单价。模型 ID 随账号权限和版本而异。
- 只填自己信任的 HTTPS 地址。服务会收到专用 Bearer 密钥、提示词及所选参考图。插件拒绝重定向及带用户名、密码或查询参数的端点。文件已被 Git 忽略，仍须限制本机读取权限。
- 每次请求一张。默认整个安装共用每日 3 张，按 UTC+8 零点重置。可设 1～999，`0` 关闭。模型、账号、服务器、日记、头像、横幅和直接调用共享额度。网络请求前 SQLite 原子占用一张，没有画成就退回，另记一次失败，一天满 6 次停到零点。请求没有发出去的不算失败。画的时候程序被关掉，那一张仍算用掉。输入验证失败和纯离线演示不占用。
- 可能已经送到服务方的请求不会自动重发。只有连接没有建立时会再连一次。
- 供应商只对成功生成的图片收费，但生成以后没有传到本机的图片也可能收费。所以失败次数另有上限。
- `plugin/data/seedream-budget.sqlite` 存日期、次数和最近 60 次请求的结果：时间、停在哪一步、HTTP 状态、供应商的错误名、等待和取图的毫秒数、收到的字节数。不存密钥、描述、图片或地址。桌面版也读这个 `.env.local`，所以记在同一处。`npm run drawing` 用一行话列出最近几次，不联网。`npm run drawing -- --pay` 会真的画一张测试图片，会计费。
- 这是本机请求预算。另一个安装、其他应用、删除额度文件或供应商自行计费都不在其控制内。建议在供应商侧也设消费上限。

- 方舟默认会在图片右下角加「AI 生成」水印，这里没有改这个设置。头像是圆形裁切，一般看不到，原图上看得到。
- DSH 入口画 `1024x1024` 的方图，文件小于头像上限。服务方不肯画、余额不足、密钥不对会分别说明，不占张数，算一次失败。

## 本机代码接口

下列示例用于可信本机代码。不要把参考图、密钥或提示词入口暴露给外部消息。仅用有权发送的合成素材。调用配置完备的 `generateImage` 会立即尝试计费。

```js
import { createSeedream, generateImage } from './src/index.js'

const preview = createSeedream()
const request = { prompt: '窗边一只靛蓝色纸船，温暖的水彩小景', referenceImages: [], size: '2K' }
const sample = await preview.generateImage(request) // 始终离线
// const result = await generateImage(request)       // 读取本机配置
```

- 返回 `{ bytes, mime, filename, mock }`。先看 mock。`referenceImages` 接受最多 4 张 PNG/JPEG 的 Buffer、Uint8Array 或 base64 数据 URI，合计不超过 8 MiB。不读取路径、远程地址或其他附件。提示词最长 2,000 个 UTF-16 单元。
- Ark 请求禁用组图和流式响应，默认 `2K`。兼容代理可填 `https://受信域名/v1`，默认 `1024x1024`，只请求一张。两者均使用 `/images/generations`、`response_format=b64_json`，参考图使用 Ark 的 `image` 字段。兼容代理需支持相同字段。仅接收单张 PNG/JPEG，限制响应体 12 MiB、图片 8 MiB。120 秒没有开始回图就停，回图中断 30 秒就停，总共不超过 180 秒。只返回下载 URL 的服务不受支持。Seedream 5 系列请求 JPEG，它比默认的 PNG 小几倍，跨境网络慢时差别很大。
- `openDiscordBot({synthetic:true, directory, live:true, localFile:true})` 会启用文件中的绘图设置。DSH 隔离宿主默认关闭，须另在对应行显式设置 `seedream:true` 才会尝试读取本地绘图文件。DSH 的 Discord 和 DeepSeek 凭据仍按原规则读取。
- 资料更新只开放给可信本机程序。还须启用 `DISCORD_ALLOW_PROFILE=true`，沿用原有 Discord 账户和服务器范围。以下每一项都是独立的付费操作，成功后会直接修改机器人资料。不要连续执行全部示例。

```js
// bot 为已就绪的 openDiscordBot 实例
// await bot.images.updateAvatar({ prompt })                 // 全局头像
// await bot.images.updateAvatar({ prompt }, guildId)        // 服务器头像
// await bot.images.updateBanner(guildId, { prompt })        // 服务器横幅
// bot.images.status()                                      // 只查额度
```

头像默认 `2048x2048`，横幅默认 `3200x1280`。可传适合所选模型的 size 和 referenceImages。Discord 资料图片沿用本地 4 MiB 限制，超限不会自动压缩或重画。群内消息、私聊内容及普通模型回复都不能直接修改资料。

## 验证范围

`npm run test:seedream` 运行专项测试。`npm test` 运行全量合成回归。所有网络、图片响应和 PATCH 均由替身模拟，未使用真实密钥或收费服务。

- **A** 为避免重复计费，响应丢失可能损失一次本地额度。自动配图失败可以退回文字。
- **C** 必须实机核对供应商支持的模型、参考图、尺寸、实际费用和 Discord 权限。格式检查只验证容器特征，不保证图像质量或内容合适。自动换图前应评估公开展示风险。
- **U** 不能使用真实角色隐私、聊天附件、禁云资料、未获授权的参考图或盲测材料。
