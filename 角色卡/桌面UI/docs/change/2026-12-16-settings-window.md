# 设置独立窗口

2026-12-16 · [实施方案 P1.1](../../../../docs/planning/2026-12-16-settings-window.md) · [SW2](../../../../docs/scheduling/2026-12-16-settings-window.md) · [引擎配置](../feature/runtime-choice.md)

原工作台齿轮和缺配提示都进 `drawer-store.ts`，打开抽屉后依赖项目才读模型。托盘后台也得先打开工作台。

按已确认方案，`main.tsx` 依据预加载标记挂载独立设置页，复用 `SettingsPanel.tsx`、启动方式和语言控件。切换引擎保留输入，显式保存当前页，读取失败禁止保存并提供重试。工作台齿轮和缺配按钮只请求开窗，失败允许重试。项目授权留在工作台抽屉，旧桥仍可用原入口。

`chat/ipc.ts` 接收主进程的引擎变更，`settings-store.ts` 重读摘要和当前引擎提示，失败显示未知，丢弃过期回包。只经受限桥消费配置，不处理磁盘路径和授权判定。按 [B1](../../../../docs/acceptance/2026-12-16-settings-window-b1.md) 核对无项目表单、草稿、保存、失败、语言和授权隔离。实包检查由统筹衔接。
