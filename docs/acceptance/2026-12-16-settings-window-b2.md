# 独立设置窗口 B2

**通过**。按[客户确认](../communication/2026-12-16-settings-window.md)、[P1.1](../planning/2026-12-16-settings-window.md)和 [B1](2026-12-16-settings-window-b1.md) 核验 [SW1、SW2 冻结交接](../scheduling/2026-12-16-settings-window.md)，跨窗口与权限按 T3。单一验收主上下文复核，未并行取证。无未解决的标准偏差。

候选 C 为 `e20aa9dc` 上的 37 项变更。证据目录为 `release-output/settings-1216-check/`，S 指其下 `sw-ZIyMve/`，指纹为 SHA-256 前 12 位。独立重算 `changed-hashes.json`（85B521C78CC1）37/37 匹配，含两组范围内代码、测试、接口和变更说明。核对 `renderer-final.log`（1CCCF13A73C9）、`builder-final.log`（1F53EF50943D），S 的 `manifest.json`（3050759739EE）中 306 个应用文件均与工作树、`release-output/settings-1216-win/win-unpacked/resources/app/` 和隔离副本相符。原包及副本 EXE 均为 91B11EA014DF。环境为 Windows x64、Node 24.22.1、Electron 44.7.0。

| ID | 标准 | 所需证据 | 实际证据及指纹 | 候选 | 产出 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| W1 | 入口与生命周期 | 实包窗口记录 | S/smoke.json 70FFE0F2BEFA、S/run.jsonl F352625D2714、S/events.jsonl BAF1339ED1C1 | C | 统筹 | 原包 19 项全过。后台零工作台打开唯一设置窗，最小化恢复聚焦且保留草稿。有无项目齿轮、缺配定位、关闭再开、导入和退出正常。 | pass |
| W2 | 全局模型和安全生效 | 磁盘、重启及双项目实际取值 | S/events.jsonl、S/settings.png、S/saved.png、regression-frozen.log E9BF7D31EFD8 的 SW1 W2 | C | 统筹、桌面窗口、验收复测 | 三引擎切页未写盘，只有 ANS_CLAUDE_MODEL 变动，重开及重启读回 fixture-new。首轮 previous、后建项目 updated、首项目排队轮次 updated。忙碌 Pi 凭据延后测试通过。 | pass |
| W3 | 补配同步及新任务 | 菜单、缺配提示与适配器入参 | S/events.jsonl、S/configured.png、regression-frozen.log 的 SW1 W3 | C | 统筹、桌面窗口、验收复测 | Codex 补齐后提示消失，菜单已配置。读错时显示未知。未先开普通会话，桌面直交与 MCP 受控适配器分别取得 desktop-test、mcp-test。 | pass |
| W4 | 偏好与项目授权 | 跨进程启动、语言与隔离状态 | S/events.jsonl、settings-test.mjs C656BD9C182A、regression-frozen.log | C | 统筹、桌面窗口 | 五轮启动退出码均为 0。后台、独立及询问均生效，停止后切换并重启仍暂停。英文重启保留，切回中文同步。授权 A 后 B 仍未授权，设置窗无项目能力。 | pass |
| W5 | 失败、权限与兼容 | 结构、异常、路径、旧桥、类型与回归 | S/events.jsonl、regression-frozen.log 的 SW1 W5 及路径用例、下述复测 | C | 统筹、两组、验收复测 | 主进程限定来源、当前主帧、字段与登记通道，路径由主进程决定。非法字段、过期及越权被拒。打开失败可重试，读错禁保存，写错保留草稿，凭据不回显。开发和实包路径、旧桥均通过。 | pass |

冻结后原始回归 263/263。前次长临时路径下的失败保留在 regression.log，采用冻结复跑和独立复测。验收逐项审阅 `run.mjs`（4AA428EDE224）、夹具、截图、受限预加载与主进程注册、配置版本共享和工作台刷新逻辑，并复跑以下检查。

- `node --test --test-name-pattern 'SW1 W|D1 profile success|startup modes:' test/桌面应用/interface.test.ts test/桌面应用/multi-runtime.test.ts` 11/11，通过两项目、直交、MCP、Pi 忙碌和权限检查。
- `ANS_STARTUP_RENDERER_SMOKE=1` 下 `node --test test/桌面UI/startup-modes.test.ts` 1/1，隐藏双窗实测通过，含打开失败、重试和旧桥。
- `node node_modules/typescript/bin/tsc --noEmit`、`node node_modules/typescript/bin/tsc -p app/renderer/tsconfig.json`、`git diff --check` 全部退出 0。构建日志仍有分块、依赖定位及 asar 提示。

仅 Windows 实包。五轮使用副本入口夹具，触发真实托盘菜单回调，替代目录选择并屏蔽剪贴板，未手点系统托盘。适配器离线取值，未请求线上模型。未操作在用实例、客户配置或项目。由沟通衔接原配置本地重启并核对保留项。本结论仅适用于 C，不授权发布或推送。
