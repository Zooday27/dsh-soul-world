# dsh-soul-world

English | [中文](README.zh-CN.md)

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) that gives a character a life of its own: notes it writes itself, moods, a diary, things it read, and a past that is still there tomorrow. Everything is kept in a SQLite database on your computer.

It runs inside DSH, on DSH's own agent and tools. There is no second server, no vector database and no npm dependency to install.

## What it does

- **Memory in the character's own words.** The model decides what to note and calls tools such as `soul_remember` and `soul_recall`. Notes are added, not rewritten. When a view changes, the new one counts and the old one stays readable.
- **A settings page and a dashboard in DSH Desktop.** Choose a persona file and switch features on or off under *Settings → Soul World · 心世界*. The 心世界 page in the sidebar shows the overview, notes with search, diary and pictures. It only reads, it never changes a record.
- **Time of its own, off by default.** Up to four private moments a day: a small event, some reading on the web with sources, a diary page.
- **A Discord bridge, optional.** A private one-to-one chat with your own bot, on the same store as Desktop. Replies with several paragraphs arrive as a few short messages, with a typing indicator in between. `!主动开` lets the character write first, `!静音` stops that at once.
- **Pictures, optional.** With your own Seedream 5.5 key the character can draw, keep the pictures and wear one as the bot's avatar. There is a daily limit.

The user interface, the prompts and the detailed guides are in Chinese. No persona is included. You write your own.

## Requirements

| | |
|---|---|
| System | Windows x64 |
| DSH | Desktop 0.3.0-rc.5 or 0.3.0-rc.4 for everything below. The plugin also loads in the 0.2.2-rc.5 command line runtime, without the pages |
| Node.js | 24.16 or newer in the 24 line, or 26.1 and newer. Only to build the package, run the tests or use the Discord bridge |

DSH is at release-candidate stage and its plugin interfaces still change. Other versions are not tested, and DSH does not load the plugin on them. After an update of DSH, look for a new release here.

## Quick start: DSH Desktop

1. Get `dsh-soul-world-<version>.tgz` from the releases of this repository, or build it:

   ```powershell
   cd plugin
   npm run desktop:pack
   ```

   The package is written to `plugin\data`. Nothing has to be installed first.
2. In DSH Desktop open the plugins page and choose to add a third-party plugin (插件 → + 添加插件 → 安装第三方插件). Paste the full path of the `.tgz` file, install it and enable it.
3. Open *Settings → Soul World · 心世界* and choose a persona file, a `.md` or `.txt` that you wrote. Everything else is optional.
4. Start a session with the *心世界聊天* preset and talk.

Details, in Chinese: [plugin/DESKTOP.md](plugin/DESKTOP.md).

## Discord bridge

The bridge runs from the source folder and uses the DSH Desktop app installed on the same computer.

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), add a bot, copy its token, and install the bot on a server that you share with it. For private messages it needs no privileged intents and no administrator permission.
2. Copy the template and fill in the bot token, your own numeric user ID and a DeepSeek API key:

   ```powershell
   Copy-Item .env.local.example plugin\.env.local
   notepad plugin\.env.local
   ```

3. Start it and leave the window open. Then write to the bot from your own account. `/退出` in the window ends it.

   ```powershell
   cd plugin
   npm run discord
   ```

If DSH Desktop is not found, set `DSH_DESKTOP_DIR` to its folder. Commands such as `!状态` and `!帮助`, and all settings, are described in [plugin/DSH_NATIVE.md](plugin/DSH_NATIVE.md). For pictures see [plugin/SEEDREAM.md](plugin/SEEDREAM.md).

This mode calls the DeepSeek API and, if you set it up, the picture service. Both are billed to you.

## Privacy

- **What stays local.** The database, pictures and settings stay on your computer, by default in `%LOCALAPPDATA%\DSH-Soul-World`. Desktop chats are not copied into the database, DSH keeps those itself. Discord messages and replies are stored there, so that a conversation can be picked up again. The plugin has no telemetry of its own; DSH has its own settings for that. The database is not encrypted, so protect your Windows account and your backups.
- **What leaves the computer.** The persona text, your messages, a short digest of recent notes and Discord chats, and the results of memory tools go to the model that DSH uses. On Discord, the messages also pass through Discord. A picture description goes to the picture service, and web searches go through DSH's search service.
- **What is held back.** On Discord, a message that looks like a password or key is not given to the model, and neither is one that starts with `/本地 `. Discord itself has seen both. These checks work on patterns and can miss things. Do not use the chat for secrets.
- **Who it talks to.** The bridge answers one Discord account, the one you name, in a private chat. It checks the recipient again before every message.
- **Keys** are read from `plugin\.env.local` only when needed, and never written to the database or logs. That file is ignored by Git.
- Disabling or uninstalling the plugin does not delete the store. To delete it, close DSH and the bridge and remove the folder.

## Development

```powershell
cd plugin
npm test
```

The suite is offline and uses synthetic data only. Tests that need DSH Desktop use the installed app in a throwaway profile and are skipped if it is missing.

| Folder | |
|---|---|
| `plugin/src/native` | the DSH plugin: tools, journal, private time, pages, Discord lane |
| `plugin/src/discord` | gateway, REST, message splitting, a mock Discord |
| `plugin/src/client` | the pages in the Desktop window |
| `plugin/src/phase2` … `phase6` | the store and the rules for memory, mood, days and outreach, in the order they were built |
| `plugin/test`, `plugin/scripts` | tests, packaging and checks against the installed app |

Please never put real chats, personas, IDs or keys into issues, tests or pull requests.

## License

[MIT](LICENSE). An independent project, built on DeepSeek Harness and not affiliated with or endorsed by DeepSeek or Discord.
