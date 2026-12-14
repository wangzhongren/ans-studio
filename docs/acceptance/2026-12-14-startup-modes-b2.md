# 启动方式 B2

**S1–S5 通过。** Windows 实包副本在单体模式下拒绝了已授权客户端的任务。手动启用后台并关闭工作台后，同一授权可接单，托盘与客户端均显示规划中。明确停止并退出后，客户端无法再次唤醒应用。macOS 仅核验菜单逻辑与路径分支。

依据[客户确认](../communication/2026-12-14-startup-modes.md)、[B1](2026-12-14-startup-modes-b1.md)（fd45c218a718）和[调度交接](../scheduling/2026-12-14-startup-modes.md)。本机证据在 `release-output/` 下，哈希取 SHA-256 前 12 位。未改动运行中的客户应用、项目或授权。

## 版本与实测范围

- 桌面窗口 SM1 和桌面 UI SM2 的清单位于 `mcp-shared-contract-check/`。逐项复算 `studio-sm1-candidate.json` 5fccf1f21f66、`studio-sm2-candidate.json` 207a044db05d，14 项和 22 项分别一致，见 `mcp-startup-check/b2-candidate-check.json` eef34bb9279e。对应 `studio-sm1-evidence.json` e37f30cee936、`studio-sm2-evidence.json` a6c0a0e95840。
- 原包位于 `mcp-startup-preview-win/`。归档 `ANS-Studio-startup-preview-win-x64.zip` 5a4075fe6819 与 `local-smoke.json` 2b0e71c4acbb 一致，`local-verify.log` c9d6801b0fae 记录原包冒烟通过，15 项检查含启动偏好、预加载、IPC 和页面加载。冒烟绕过选择窗。
- 以下为独立验收在 `mcp-startup-check/` 的实测。核对 `package-hashes.json` 2087c93c6fd7 中 43 项与当前源码或构建产物、原包、实测副本均一致，见 `b2-hashes.json` ad606dd828a1。副本 `b2-xUVl1C/` 内应用目录 297 个文件逐个对原包，见 `manifest.json` ba4e2d766f82。主进程 b736930e1101，预加载 088b39c4b342。
- Windows x64、Node 24.22.1、Electron 44.7.0。副本只替换入口配置并增加 `accept-fixture.mjs` bc3a34714815，导入原 `app/main.ts`。使用私有桌面、临时 profile、临时项目、回环测试模型地址及独立授权。真实 Electron 窗口、托盘对象、原生菜单回调和 MCP SDK 参与。通过事件触发右键菜单，调用菜单项和页面控件，拦截系统复制与目录选择，复制结果仅供临时客户端使用。未人工点击 Windows 通知区域，未读写系统剪贴板。托盘故障由夹具注入。任务止于接单和状态读取，未验模型生产交付。

## 逐项核对

下表实测均由独立验收执行。主记录 `b2-native.log` 59d58b14650e 与 `b2-xUVl1C/checks.jsonl` 一致，窗口事件 `events.jsonl` f30a3d4d77dc，截图位于同一子目录。

| ID | 标准 | 所需证据 | 实际证据及哈希 | 候选 | 产出 | 观察结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | 默认询问，可取消 | 首屏、关闭和重启 | `chooser.png` 264e904c4681，进程 21276、11884 | SM1 | 桌面窗口 | 544×408 无溢出，提供单体、后台、默认未选记住和关闭。关闭后进程退出，未记住的选择下次再问。 | 通过 |
| S2 | 单体离线，最后一窗关闭即退出 | 已授权 SDK 启停前后调用与进程 | `standalone.png` f454f9e1ce73，进程 5780、9292 | SM1、SM2 | 窗口、UI | 直接进入聊天。单体列项目和提交均返回 `access-unavailable`，关闭后退出。手动启用后台后关闭仅隐藏，可继续接单。 | 通过 |
| S3 | 后台无主窗，可管理项目及服务 | 托盘、状态、回执、打开和退出 | `project.png` 4f10e6f7425e、`import.png` 2203088f0ce1，主记录 `accepted-hidden`、`status-hidden`、`fallback` | SM1、SM2 | 窗口、UI | 后台启动无工作窗。复制、工作台、授权项目、冷开设置与导入、启停、退出均执行。导入只调一次且不自动授权。隐藏收单 `direct-5ab79f97-13ff-44bc-af52-69961e2e3b9e`，项目从空闲变为规划中，重开可见原任务。托盘故障回退单体且可退出。 | 通过 |
| S4 | 授权冷启动，停止不可唤醒，防重复 | 原授权、拒绝、取消、失效及重复进程 | `approval.png` aa3cd321aa2e，`b2-race.log` dfb036cf0ae8，主记录 `cannot-wake` | SM1 | 桌面窗口 | 22388、4144 由合法请求无窗唤起，分别保持无偏好文件及单体设置。无效请求退出。B 拒绝与 C 关闭均为 `denied`，越权及替换目录后旧 ID 均为 `project-not-authorized`。停止中断待授权，原连接不可用，退出后新客户端不能再拉起。重复打开选择窗或单体只保留原主进程与一窗。 | 通过 |
| S5 | 三种偏好仅影响下次，保留应用设置 | 实际保存、重启、损坏恢复及失败反馈 | `saved-ask.png` 8863df789626、`saved-standalone.png` 20c70e124cce、`saved-background.png` 6ab3cc137a09，UI 属主 `studio-sm2-save-error.png` e667ec55cba8 | SM1、SM2 | 窗口、UI | 记住单体与后台、设置三种选项均经重启。已停止的后台偏好仍保留停止状态。异常文件回退询问。旧语言及代审批设置 6fa0d9e03aca 和模型配置 8ab57e9fa85a 前后相同。保存失败反馈由隔离渲染测试覆盖。 | 通过 |

## 复现和限制

从仓库根目录在独立桌面运行以下命令，两个脚本均退出 0。主脚本 `accept-run.mjs` def470d4bd91，复测脚本 `accept-race.mjs` dbe10d11be55，桌面启动器 dfc2fc5b662c。

```powershell
$p = 'release-output/mcp-startup-check'
$app = 'release-output/mcp-startup-preview-win/win-unpacked'
python release-output/mcp-workbench-projects-check/run-on-isolated-desktop.py "$p/b2-native.log" "$p/accept-run.mjs" $app
python release-output/mcp-workbench-projects-check/run-on-isolated-desktop.py "$p/b2-race.log" "$p/accept-race.mjs" $app
node --test --test-isolation=none --test-name-pattern="startup modes:|external AI MCP launch accepts the packaged Windows" test/桌面应用/interface.test.ts
```

- 旧包叠加开发源码试跑 `trial3.log` 005c69b69797 中，关闭授权窗后一次列项目超过夹具 18 秒限时。正式候选恢复覆盖 45 秒协议期，关闭后不加等待，主测查询 594 毫秒返回，另在 `b2-NPndug/` 连续复测 10 轮均仅返回原授权 A，耗时 544–570 毫秒。早前超时未复现，未确认根因。
- 独立分支测试 `b2-branch.log` 98e28fb652b0 共 6 项通过。macOS 用模拟的 Electron 托盘检查菜单和操作，未在实机验证菜单栏及 Dock。属主 SM1 回归 `studio-sm1-regression.log` ea8a5961fcf7 通过 192 项，跳过 2 项可选联网安装。SM2 `studio-sm2-renderer-suite.log` 54e3c733cc13 通过 457 项，跳过 8 项，另跑 7 项适用的 Electron 用例，含 `studio-sm2-smoke.log` 60e60d1a7954。
- SM3 共享测试维护仅移除 `packaged-smoke.ts` 的陈旧豁免并同步说明。核对 `test/项目管理/shared/i18n-guard-allowlist.ts` cbbbb4498df1、`studio-sm3-guard.log` 80dba7b95c6e 和变更前 `studio-sm2-before-guard.log` dd940d19d1c8。独立复跑 `node --test --test-isolation=none test/项目管理/shared/i18n-guard.test.ts`，见 `b2-guard.log` 2d3a0b1347b4。豁免纪律通过，扫描 252 个文件、豁免 55 项，**全局守卫仍为 8 过 2 败**。既有硬编码涉及 `app/desktop/` 下的 `direct-delivery.ts`、`external-ai-approval-window.ts`、`mcp-workbench.ts`、`shared-contract.ts`，另有 `direct-delivery.ts` 协议字面量 77 项与预期 76 项及指纹不符。两项失败均存在于变更前，原托盘文件的硬编码命中已消失。复核生产哈希未变。
