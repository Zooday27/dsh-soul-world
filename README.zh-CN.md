# dsh-soul-world · 心世界

[English](README.md) | 中文

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）用的插件，让角色有自己的生活：自己写下的记忆、心情、日记、读到的东西，明天还在。所有内容存在你电脑上的 SQLite 数据库里。

它运行在 DSH 里面，用 DSH 自己的 Agent 和工具。不另开服务器，不用向量数据库，也没有要安装的 npm 依赖。

## 能做什么

- **用角色自己的话记事。** 记什么由模型决定，通过 `soul_remember`、`soul_recall` 等工具存取。记录只增加，不改写。看法变了，以新的为准，旧的仍然看得到。
- **DSH 桌面版里的设置页和「心世界」页面。** 在「设置 → Soul World · 心世界」里选人物说明、开关功能。左边栏的「心世界」可以看概览、搜索记忆、翻日记和图片，只看不改。
- **自己的时间，默认关闭。** 每天最多四次：记一件小事，上网读点东西并留下来源，写一页日记。
- **Discord 私信，可选。** 和你自己的机器人一对一聊天，与桌面版用同一个记忆库。有几段话的回复会分成几条短消息，中间显示「正在输入」。发 `!主动开` 后角色可以先来找你，发 `!静音` 立即停下。
- **画图，可选。** 填上你自己的 Seedream 5.5 密钥，角色可以画图、存图，也可以拿来当机器人的头像。每天有张数上限。

插件不带任何人物，人物说明由你自己写。

## 需要什么

| | |
|---|---|
| 系统 | Windows x64 |
| DSH | 桌面版 0.3.0-rc.5 或 0.3.0-rc.4，下面的功能都可用。0.2.2-rc.5 命令行版也能加载，但没有页面 |
| Node.js | 24 系列的 24.16 以上，或 26.1 以上。只有自己打包、跑测试或用 Discord 时才需要 |

DSH 还是候选版本，插件接口会变。其他版本没有测试过。

## 安装到桌面版

1. 从本仓库的 Releases 下载 `dsh-soul-world-<版本>.tgz`，或者自己打包，生成的文件在 `plugin\data`：

   ```powershell
   cd plugin
   npm run desktop:pack
   ```

2. 在 DSH 桌面版打开「插件 → + 添加插件 → 安装第三方插件」，粘贴 `.tgz` 的完整路径，安装并启用。
3. 打开「设置 → Soul World · 心世界」，选一份你写的人物说明，`.md` 或 `.txt`。其他都可以不填。
4. 新建「心世界聊天」会话，开始聊。

详细说明见 [plugin/DESKTOP.md](plugin/DESKTOP.md)。

## 接上 Discord

从源码文件夹启动，会用到同一台电脑上装好的 DSH 桌面版。

1. 在 [Discord Developer Portal](https://discord.com/developers/applications) 新建应用和机器人，复制令牌，把机器人装到一个你也在的服务器。只用私信时，不需要特权意图，也不需要管理员权限。
2. 复制模板，填上机器人令牌、你自己的数字用户 ID 和 DeepSeek API 密钥：

   ```powershell
   Copy-Item .env.local.example plugin\.env.local
   notepad plugin\.env.local
   ```

3. 启动，保持窗口开着，再用你的账号给机器人发私信。在窗口里输入 `/退出` 结束。

   ```powershell
   cd plugin
   npm run discord
   ```

找不到 DSH 桌面版时，把 `DSH_DESKTOP_DIR` 设成它的安装文件夹。命令和全部设置见 [plugin/DSH_NATIVE.md](plugin/DSH_NATIVE.md)，画图见 [plugin/SEEDREAM.md](plugin/SEEDREAM.md)。

这个模式会调用 DeepSeek API。配置了画图时还会调用绘图服务。费用都由你承担。

## 隐私

- **留在本机的。** 数据库、图片和设置都在你的电脑上，默认在 `%LOCALAPPDATA%\DSH-Soul-World`。桌面版的聊天原文不会复制进数据库，由 DSH 自己保存。Discord 的来信和回复会存进去，用来接上话题。插件自己没有遥测，DSH 的遥测由它自己的设置决定。数据库没有加密，请保护好 Windows 账户和备份。
- **会发出去的。** 人物说明、你的消息、最近的记录和 Discord 聊天的简短摘要、记忆工具的结果，会交给 DSH 所用的模型。用 Discord 时，消息还会经过 Discord。画面描述会发给绘图服务，网页搜索走 DSH 的搜索服务。
- **会拦下的。** 在 Discord 上，像密码或密钥的消息不会交给模型，以 `/本地 ` 开头的也不会。但 Discord 已经收到了它们。这些检查靠规则识别，可能漏掉，请不要在聊天里发机密。
- **只和谁说话。** Discord 只接你指定的那一个账号的私信，每发一条之前都会再核对一次收件人。
- **密钥**只在需要时从 `plugin\.env.local` 读取，不写进数据库和日志。Git 会忽略这个文件。
- 停用或卸载插件不会删除记忆库。要删除，先关掉 DSH 和 Discord 窗口，再删掉那个文件夹。

## 开发

```powershell
cd plugin
npm test
```

测试全程离线，只用合成数据。需要 DSH 桌面版的几项会用装好的程序另开一个临时配置，没有安装时自动跳过。

请不要把真实的聊天、人物说明、账号 ID 或密钥放进 issue、测试或 PR。

## 许可证

[MIT](LICENSE)。这是一个独立项目，基于 DeepSeek Harness 开发，与 DeepSeek、Discord 没有隶属关系，也未获其认可。
