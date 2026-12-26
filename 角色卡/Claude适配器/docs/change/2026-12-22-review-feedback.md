---
id: claude-review-feedback-1222
type: change
title: Claude 验收引用纠错回交
created: "2026-12-22"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented
---

# Claude 验收引用纠错回交

按[反馈方案](../../../../docs/planning/2026-12-22-review-feedback.md)和[指派 A3](../../../../docs/scheduling/2026-12-22-review-feedback.md)，[直交验收](../feature/direct-role-capabilities.md)新版需让验收员知道错误位置、理由和改法。反馈不应代填证据，也不得带出原始参数。

现有[响应处理](../../../../src/common/claude-adapter/lifecycle.ts)已将原参数交给核心，已拒同号重放会复核摘要。[会话入口](../../../../src/provider/claude/session.ts)的 PreToolUse 读取核心拒绝原文，工具层将主机退回的消息送回 SDK。拟先在[受控测试](../../../../test/claude-adapter/verifier-session.test.ts)核对两条路径上的实际文本、摘要、字节及改正后签收，发现不符才改生产。保留旧版与等待机制，不操作正式项目或打包。

## 自测结果

两条路径均能交回原文，未改生产代码。使用受控 SDK 消息流、真实 Claude 适配器、内存 SDK 工具注册与客户端、运行时核心、桌面 reviewSession 和 rejectSubmission。结构错误在 PreToolUse 拒绝，业务错误从工具返回。材料、证明判断和存储为夹具，测试只核交接，不代表已经核实业务证明或在线模型。

中英文各一次查询，逐项核对第二条引用、未知页、搜索页、目录、用途、行、UTF-16 偏移及长度、代理对、通道、组合和联合项。结束行 0 首先报参数结构错误，173 报可改为 86–172。两次同号同参重放保持原账，连续 13 次拒绝均不刷新进展。新号改成 172 后确认保存、交付、收轮。另测同号改参触发冲突停办。

Windows，Node v24.22.1。[签收与反馈 14/14](../../../../release-output/review-feedback-1222-check/A3/03-feedback.txt) 含实收文本、摘要、字节和改正结果，[定向严格类型](../../../../release-output/review-feedback-1222-check/A3/04-types.txt)通过。见[命令](../../../../release-output/review-feedback-1222-check/A3/05-commands.txt)及[候选](../../../../release-output/review-feedback-1222-check/A3/06-candidate.sha256)。未打包、未启动外部进程或正式服务。
