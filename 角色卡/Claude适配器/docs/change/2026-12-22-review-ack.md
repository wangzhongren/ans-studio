---
id: claude-review-ack-1222
type: change
title: 同批补查保留首笔等待签收
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented
---

# 同批补查保留首笔等待签收

按[方案 P1.2](../../../../docs/planning/2026-12-22-review-ack.md)与[指派 A3](../../../../docs/scheduling/2026-12-22-review-ack.md)，仅更新[直交验收](../feature/direct-role-capabilities.md)中 ackRule 为 1 的会话。原规则在同批搜索与另一查询时先拒绝后笔，首笔尚未签收，桌面可能因此停组。此路径能复现原卡表象，无法确定原卡成因。

[生命周期](../../../../src/common/claude-adapter/lifecycle.ts)的 createClaudeReviewTurn 将原参数交给运行时核对等待与重放，区分明确错配和缺回显。[会话入口](../../../../src/provider/claude/session.ts)在 PreToolUse 返回对应拒绝反馈。第一笔仍要完整回显及后继响应。不会因流中断补签，补查资格留给主机判断。旧规则和授权不变。

按 [B1 A1–A3](../../../../docs/acceptance/2026-12-22-review-ack-b1.md)用[受控测试](../../../../test/claude-adapter/verifier-session.test.ts)核后笔查询、无引用预交、同号重放、身份错配、断流与提交收轮。未操作正式客户端、项目或服务。

## 自测结果

已接通随包 CLI 和 SDK、真实五工具及桌面 reviewSession。模型使用本机 HTTP 回环，材料、报告和存储用内存夹具，会话切换由测试驱动。两次拒绝各记一笔，首笔搜索核准签收后重放预交不再计费，新号提交才保存。改参数重放、错调用号、错原文均停办。缺回显及断流在关闭旧会话前不能作废，隔离后作废、拒迟到、重放账本并重新签包、查目录、提交成功。已存提交缺回执或未收轮均不结算。

[中间探针](../../../../release-output/review-ack-1222-check/A3/05-ack.txt)发现第二次 HTTP 请求历史中同号回显只保留一份。直接核对 SDK 用户消息，签收前后各一次原拒绝，主机只计一次。终版[适配器全套](../../../../release-output/review-ack-1222-check/A3/08-suite.txt) 155/155，[定向严格类型](../../../../release-output/review-ack-1222-check/A3/09-types.txt)通过。[命令](../../../../release-output/review-ack-1222-check/A3/10-commands.txt)与[候选](../../../../release-output/review-ack-1222-check/A3/11-candidate.sha256)。未部署，未独立验收。
