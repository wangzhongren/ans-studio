---
id: desktop-ui-delegation-recovery-1226
type: change
title: 在原工单查看模型故障和下一步
created: "2026-12-26"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented-unverified
related: [delegation-recovery-1226]
events:
  - date: "2026-12-26"
    kind: created
    summary: 核对桌面窗口的故障投影和原卡重试入口
  - date: "2026-12-26"
    kind: implemented
    summary: 中英文静态渲染、类型和本地构建通过，待独立验收
---

# 在原工单查看模型故障和下一步

按[客户确认的 P1.0](../../../../docs/planning/2026-12-26-delegation-recovery.md)、[分工 U](../../../../docs/scheduling/2026-12-26-delegation-recovery.md)和[验收标准](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md)，在规划会话和任务面板单列最近故障。按[窗口契约](../../../桌面窗口/api-spec.md)和运行时模型核对结构，只把可信数值及枚举转成中英文。旧卡没有代决策原因时不从别的阶段推断。

重试沿用「让规划重试」及原卡编号，遵从窗口的禁止重试标记、存储失败状态和「替我决策」开关。本人操作保留，授权动作以 MCP 查询为准。用受控 React 渲染检查中英文、来源隔离和旧记录兼容，再跑渲染类型、源码守卫和构建。未打包，原单与独立验收另核。

[当前流程](../feature/direct-role-capabilities.md)保留历史故障与当前决定各自的入口。用运行时模型直接导入会让渲染类型检查依赖 Node，已改为按原渲染桥声明消息形状，由测试用真实模型类型构造输入。没有新增桥方法和依赖。

[本轮证据](../../../../release-output/delegation-recovery-1226-check/U/README.md)含命令、输入、改动清单和结果。自测 30 项通过，包含中英文的 HTTP 429、重发安全性、旧版无原因及恢复后保留历史。仅验证了受控组件输出，未在实机点击重试。
