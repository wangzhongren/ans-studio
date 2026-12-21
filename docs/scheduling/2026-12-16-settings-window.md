# 独立设置窗口调度

按[沟通确认范围](../communication/2026-12-16-settings-window.md)、[方案 P1.1](../planning/2026-12-16-settings-window.md)及[既有分工](2026-12-14-startup-modes.md)在原分支执行变更。沿用两组，边界变更为零。进程、权限和配置生效由窗口组维护，展示与操作由 UI 组维护。两组写集分离，复用既有桥和配置，无需增组或合并。跨窗权限和持久化按 T3 核验，独立验收 B1 后实施，B2 判断交付。

| 节点 | 第 1 节内独占预留 | 交付 |
| --- | --- | --- |
| SW1 [桌面窗口](../../角色卡/桌面窗口/boundary.md) | `app/main.ts`、`app/preload.cjs`、`app/desktop/` 相关模块、`test/桌面应用/` 下已列明的 interface、multi-runtime、pi-config 等相关测试及本组 api-spec 和功能、变更文档 | 单例窗口、托盘、受限桥、配置及进程内生效、实包冒烟 |
| SW2 [桌面 UI](../../角色卡/桌面UI/boundary.md) | `app/renderer/`、`test/桌面UI/`、本组第 1 节列明的渲染测试及本组 api-spec 和功能、变更文档 | 设置页、工作台入口与授权、摘要刷新、失败反馈和双语 |

## 并行交接

- 工作台 `desktop.openSettings(runtime?: RuntimeId): Promise<boolean>`。托盘设置直接开窗。设置窗用同一渲染入口，专用受限预加载标记 `desktop.isSettingsWindow === true` 路由，不初始化工作台。原生标题栏。仅设置窗 `onSettingsRuntime(callback)` 接收引擎字符串并返回退订函数，冷开缓存到就绪。无提示不换页，保留草稿。
- 设置桥复用 getRuntimeConfig、saveRuntimeConfig、getStartupMode、setStartupMode、getPreferences、setLocale、onLocaleChanged。校验受信主帧，禁项目权限。偏好仅下次启动生效，语言同步。成功保存后主进程更新直交、MCP 和会话配置，忙碌轮次延后，向工作台 `onRuntimeConfigChanged(callback)` 仅发引擎字符串，返回退订函数。工作台重读摘要和缺配，失败显示未知。项目授权单独留在当前项目。
- 实包冒烟从工作台 `#tab-pi` 打开，设置窗保留 `#startup-mode-select`、`#pi-language-select`、`#pi-engine-panel`、`#pi-save`、`.pi-engine-tabs`，无外部授权控制。保留打包检查字段，核验无项目时项目设置不可用。
- 各组交回自测命令和未覆盖项，调度合并复测，在 `release-output/settings-1216-win` 本地打包，隔离用户数据，交沟通衔接独立验收。禁止触碰实际配置、旧程序目录和在用实例，禁止发布、推送。

## 冻结交接

2026-12-16，基线 `e20aa9dc`，按 [B1](../acceptance/2026-12-16-settings-window-b1.md) 交独立验收。Windows x64、Node 24.22.1、Electron 44.7.0。下列本地记录相对 `release-output/settings-1216-check/`，指纹取 SHA-256 前 12 位。

- 两组 37 项源文件、测试和说明见 `changed-hashes.json`（85B521C78CC1）。类型检查、渲染类型检查和变更空白检查通过。两组分别回传窗口 177 项、渲染 461 项通过（8 项按环境跳过），另跑隐藏双窗 3 项和旧桥配置 21 项通过。
- 沙箱长临时路径下直交测试出现失败。冻结后用普通临时目录及 Node 分进程重跑窗口接口、配置、会话、渲染、国际化相关 16 个测试文件，`regression-frozen.log`（E9BF7D31EFD8）263 项均过。SW1 W2 在两个项目分别取得旧模型和新模型，旧轮次后排队的新轮次取得新值。W3 直交和 MCP 经受控 Claude 适配器分别取得 desktop-test 和 mcp-test，未向线上模型发请求。
- `npm.cmd run build:renderer` 后用本机 Electron 构建 Windows 目录，禁发布。见 `renderer-final.log`、`builder-final.log`。最终用 `node release-output/settings-1216-check/run.mjs` 复测。仅采用 `sw-ZIyMve/` 的本轮结果。原包冒烟 19 项通过。副本仅替换入口配置并加临时夹具，`manifest.json`（3050759739EE）核对应用目录 306 个文件与原包和工作树一致。
- `events.jsonl`（BAF1339ED1C1）记录五轮启动。触发原生托盘右键与菜单回调，拦截复制和目录选择，未手动点击系统通知区域。验证无项目只显示设置、三引擎切页、最小化恢复、读写失败保护、仅改 Claude 模型、重开与重启、补配同步及读取异常、项目授权不串用、双语和托盘提示、三种启动方式及暂停保留。未触碰在用实例和客户配置。
