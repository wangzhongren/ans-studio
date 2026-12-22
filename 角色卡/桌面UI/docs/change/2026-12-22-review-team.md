---
id: desktop-ui-review-team-1222
type: change
title: 在执行契约中核对验收分组
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented-unverified
related: [ui-contract-surface]
events:
  - date: "2026-12-22"
    kind: created
    summary: 对照 P1.1 和 C1、C2 确认契约展示入口
  - date: "2026-12-22"
    kind: implemented
    summary: 中英文渲染自测通过，生成本地 dist，待装配和独立验收
---

# 在执行契约中核对验收分组

在规划会话展开执行契约，原来能看实施工单和验收标准，却无法对照由谁独立核验。按[已确认方案](../../../../docs/planning/2026-12-22-review-team.md)与[分工 U](../../../../docs/scheduling/2026-12-22-review-team.md)，[现有渲染界面](../feature/ui-contract-surface.md)做了以下调整。

- [视图类型](../../../../app/renderer/src/lib/platform.ts)按桌面窗口投影读取可选的 reviewTeams。[契约详情](../../../../app/renderer/src/chat/PlanningDeliveryReply.tsx)将验收组与实施工单分列，逐组展示编号、职责与所负责的验收标准编号。待批、复用开发角色与历史回看使用各自契约，旧版无分组时维持原样。
- [规划对话](../../../../app/renderer/src/chat/PlanningDeliveryTurn.tsx)会保留初版，重订完成后不会再插入一条完成消息。[任务面板](../../../../app/renderer/src/chat/DirectDeliveryPanel.tsx)在这种情况下提供当前分组契约详情。重订待批仍以审批卡中的修订方案为准。沿用原决定入口，界面不解析审批文本、不补组、不授予写权。

对照 [B1](../../../../docs/acceptance/2026-12-22-review-team-b1.md)，[组件与本地化自测](../../../../release-output/review-team-1222-check/U/test-final.txt) 30 项通过。中英文静态渲染核对待批、角色复用后的完成状态、历史初版、修订单组和无分组的旧契约。标签随语言切换，职责保留契约原文，特殊字符以文本显示。审批卡仍呈现[桌面窗口](../../../桌面窗口/docs/feature/direct-role-capabilities.md)提供的原文。未连真实 IPC 或操作审批。

渲染类型检查和[构建](../../../../release-output/review-team-1222-check/U/build.txt)通过。Vite 提示主脚本较大且决策中心模块静态与动态导入并存。已更新本地 dist，打包、实机与独立验收另核。
