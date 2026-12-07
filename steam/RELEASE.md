# Steam Windows x64 发行准备 · Causeway Zero V2.1

本分支保留 V2.1 玩法、素材与存档 schema；重新组织界面表现及桌面交付。尚未取得正式 Steam AppID、DepotID 或 Steamworks 审核权限；因此不能宣称已上架或 Steam 功能已实机验收。

## 构建（Windows，Node.js 22+）

1. 首次执行 `npm install --package-lock-only --ignore-scripts` 并审查、提交生成的完整 `package-lock.json`；以后使用 `npm ci`。
2. `npm run check:desktop`、`npm test`。
3. `npm run dist:steam` 生成 `dist/win-unpacked`；`npm run dist:win` 另外生成独立安装包及便携版。
4. `npm run smoke:desktop` 启动真实 Windows 包，检查离线启动、备份码、编队、路线 12 条真实边、战斗 4 张手牌及 1024×620 布局。截图位于 `dist/smoke-screenshots`。
5. GitHub Actions Windows 构建工作流生成 lockfile、执行测试和打包，将构建输出与真实截图作为 artifact 保存。首次 CI 通过后应将生成的 lockfile 纳入版本控制；在此之前仅顶层版本已固定。

依赖锁定：Electron 45.6.1、electron-builder 26.18.0、steamworks.js 0.4.0。Steam 原生模块保持 asar 解包，steam_api64.dll 同时位于 EXE 同目录。若 Windows Defender/SmartScreen 警告，先检查代码签名及发布者身份；不要让用户关闭安全软件。

## Steamworks 配置（手工审核后上传）

- Windows x64 depot 内容根为 dist/win-unpacked **整个目录**，不能只上传 exe、NSIS 安装器或 portable exe。
- Steamworks 启动选项：CausewayZero.exe，Windows 64-bit，无需附加命令行。
- 在仓库根目录执行 PowerShell：
  ```powershell
  .\steam\prepare-steampipe.ps1 -AppId <正式AppID> -DepotId <WindowsDepotID> -Preview
  ```
  使用官方 Steamworks SDK ContentBuilder 下的 steamcmd 登录拥有上传权限的构建账号，再执行 run_app_build 指向生成的 app_build_<AppID>.vdf。Preview 为 1 时仅预览；确认后去掉 -Preview 重新生成并上传。脚本无凭据、无 SetLive，不会自动发布。
- 新建私有测试分支，上传 depot 后手动选择对应 BuildID，开发者账号安装测试。不要将未验证的包设为 public/default。
- Steam 客户端正常启动时提供 SteamAppId / SteamGameId。开发环境可设置 CZ_STEAM_APP_ID；480 仅可用于未打包的开发测试，正式包拒绝 480。
- Web / 无 Steam 客户端继续可玩；Steam 原生初始化失败不阻止游戏。

## Steam 成就与 Auto-Cloud

Steamworks 后台按 js/data.js 的 CZ.ACHIEVEMENTS 注册 18 个 API Name（必须与代码同大小写），配置图标、解锁/隐藏状态和双语说明：
ach_first_blood, ach_outpost_breaker, ach_decoy_master, ach_ghost_hound, ach_dual_chip, ach_slim_deck, ach_act1_clear, ach_act2_clear, ach_act3_clear, ach_aegis_win, ach_chalk_win, ach_helios_win, ach_veil_win, ach_flawless_core, ach_overdrive_win, ach_risk_5, ach_risk_10, ach_risk_15。

主进程使用 Steamworks SDK，渲染进程仅经隔离 preload 请求成就。离线本地成就会在读取槽位时尝试补同步。正式账号验证前不标记 Steam Achievements 为已支持。

本地存档镜像：Windows AppData/Roaming 下 CausewayZero/saves/causeway_zero_slot_0.json 至 slot_2.json。设置 Steam Auto-Cloud Root = WinAppDataRoaming，Subdirectory = CausewayZero/saves，Pattern = causeway_zero_slot_*.json，Windows。仅同步 JSON，不同步 Electron Local Storage 数据库；为每用户设置合理的文件数与字节配额。游戏启动时比较本地浏览器和磁盘槽的 updatedAt，保留最新的有效版本；浏览器端仍能通过备份码迁移。真实双设备同步、冲突处理、恢复和 Steam Overlay 需实机验证；未通过前不要在商店标注 Steam Cloud。

## 商店审核

官方规格：https://partner.steamgames.com/doc/store/assets
- Header 920×430；Small 462×174；Main 1232×706；Vertical 748×896；只用游戏艺术与清晰可读的正式标题。
- Library capsule 600×900、Hero 3840×1240（无标题）、透明 Library Logo 1280 宽或 720 高、Library Header 920×430、客户端图标 256×256 PNG/ICO、App Icon 184×184 JPG。
- 至少 5 张 1920×1080 的**真实游戏截图**，建议主攻实际战斗、不同桥段、战术缓速、芯片、路线；概念图不能冒充实机截图。CI 的 UI 截图是 QA 证据，不自动作为商店图上传。
- 准备 30–60 秒纯实机预告；简中/英文描述、玩法类型和系统需求须与实际产品一致。当前界面仍有未本地化中文，未全量验收前不要宣称英语全量支持。
- 如使用 AI 生成的立绘、背景、配乐或 UI 素材，如实填写 Steam Content Survey 的预生成 AI 部分。确认每项素材、字体、配乐的商用授权，尤其 Suno 的生成时账户许可及版权记录。
- 如实填写内容分级、支持平台、控制器支持、实际测试过的最低配置及隐私情况。未测试的 macOS/Linux/Steam Deck 不列为正式支持。
- 提交商店页面及 build review；等待审核后手动发布。

## 发布阻断项

[ ] 完整 lockfile 已提交并通过 clean npm ci  
[ ] Windows 10/11 实际安装、离线启动、三个存档槽及重新启动  
[ ] 1024×620 / 1920×1080 / 2560×1440 UI、全屏、暂停、Q/R/1–4、拖拽操作  
[ ] 三幕全部剧情与常规/解密结局，芯片焊装、奖励和放弃远征路径  
[ ] 正式 AppID、Steam Overlay、18 项成就、双设备 Cloud 冲突  
[ ] 商店各尺寸胶囊、真实截图和实机预告已审核  
[ ] AI 与第三方素材商用授权已确认、内容调查已填写  
[ ] Steam 私有分支验证通过并获得商店与 build 审核
