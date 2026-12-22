---
id: claude-review-receipts-1222
type: change
title: 验收按组进展计时
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented
---

# 验收按组进展计时

按[方案 P1.1](../../../../docs/planning/2026-12-22-review-receipts.md)和[指派 A3](../../../../docs/scheduling/2026-12-22-review-receipts.md)，仅修改[直交验收](../feature/direct-role-capabilities.md)中完整启用 receiptRule 的新会话。以前即使连续查到新材料，Claude 单轮达到一小时也会被中止。现在由主机按组核实进展，已有进展的长轮可继续。

[会话入口](../../../../src/provider/claude/session.ts)的 createClaudeRuntimeAdapter 核对验收会话、自动绑定、补查和回执版本，仅匹配时取消整轮兜底与相关退避预算判断。沿用 waitForTurn 的取消机制，保留构造、请求失联、SDK 和工具签收约束。旧版和普通会话不变。

[隔离测试](../../../../test/claude-adapter/verifier-session.test.ts)用可控时钟在真实适配入口验证新增签收跨 600 秒且单轮超过一小时，同时核对旧版时限、取消和请求异常。无选装、无正式服务操作。

## 自测

Windows、Node v24.22.1。使用真实 Claude 适配器、SDK 内存工具注册、运行时核心和桌面 reviewSession，模拟 query、材料及存储。一次查询每 599 秒签收一页新命中，累计七页、4,193 秒。流活动未刷新组进展时间。旧补查版在 3,600 秒中止。首字节 90 秒、流空闲 300 秒和主动取消均有效。回显后断流仅在旧会话已隔离时可作废，原文冲突停办。

[时钟与签收](../../../../release-output/review-receipts-1222-check/A3/03-receipts.txt) 10/10，[重试与请求检测](../../../../release-output/review-receipts-1222-check/A3/05-retry.txt) 24/24，[定向类型](../../../../release-output/review-receipts-1222-check/A3/04-types.txt)通过。适配器复核退避前后剩余时限，验收仍只允许一次请求尝试，显式禁止 SDK 自动重试。见[命令](../../../../release-output/review-receipts-1222-check/A3/06-commands.txt)和[清单](../../../../release-output/review-receipts-1222-check/A3/07-candidate.sha256)。未连接在线模型、启动原生 CLI 或做独立验收。
