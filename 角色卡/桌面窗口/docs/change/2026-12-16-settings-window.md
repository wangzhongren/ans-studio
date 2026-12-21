# 从托盘和工作台打开独立设置窗

2026-12-16 · [实施方案 P1.1](../../../../docs/planning/2026-12-16-settings-window.md) · [SW1 分工](../../../../docs/scheduling/2026-12-16-settings-window.md) · [多引擎会话](../feature/multi-runtime-desktop.md)

之前托盘设置由工作台抽屉处理，未导入项目时没有模型表单。每个工作台单独持有配置版本，保存后还要等普通会话开启才会更新进程环境。直接发起的任务可能继续读到旧模型。

托盘菜单（`app/desktop/external-ai-tray.ts`）、齿轮和缺配入口交给 `app/main.ts` 打开或恢复同一个非模态窗口。它使用原生边框、受限的 `app/preload.cjs` 分支与同一渲染入口。主进程只为它注册全局配置、启动和语言偏好。项目授权留在工作台。开窗失败可以再次点击，配置写失败不推进版本。

`app/desktop/runtime-config.ts` 复用共享字段定义及原子写入，按应用配置串行保存。提交后新任务读取新值，各项目共用引擎版本。旧会话沿用现有安全重建规则，工作台只收到引擎名。偏好继续使用原文件和服务，启动方式只影响下次普通启动。

验证依照 [B1](../../../../docs/acceptance/2026-12-16-settings-window-b1.md) 使用隔离路径，检查双项目取值、忙碌轮次、直交及 MCP、受限桥和实包新窗。无需迁移，旧版本仍可读取原文件。

调度在实包中发现切换语言后托盘悬停提示仍沿用旧语言。现在语言保存成功后，主进程按照新语言和当前服务状态更新提示，无需重启或切换服务。

## 窗口组自测

基线 `e20aa9dc`，Windows x64，Node 24.22.1。类型检查和七个相关测试文件通过，共 177 项。沙箱临时目录下有 47 项原工单用例失败，在普通系统临时目录隔离复测全部通过。主进程侧用例不启动应用，实包和原配置重启由调度及沟通衔接。

```powershell
npm.cmd run typecheck
node --test test/桌面应用/interface.test.ts test/桌面应用/multi-runtime.test.ts test/桌面应用/pi-config.test.ts test/桌面应用/diagnostics.test.ts test/桌面应用/session-structure.test.ts test/桌面应用/durable-acceptance-browser.test.ts test/测试/i18n-integration.test.ts
```

双项目测试中 A 在途轮次使用 previous，B 随后新建的适配器和 A 排队消息重建的适配器都使用 updated。未先开普通会话时，直交与回环 MCP 提交分别在 Claude 测试适配器入口观察到 desktop-test 和 mcp-test。没有向真实模型发请求。异常测试覆盖跨窗、子帧、来源变化、非白名单请求、过期写入、无效字段、读写失败与脱敏。
