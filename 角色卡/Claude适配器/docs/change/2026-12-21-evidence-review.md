---
id: claude-evidence-review-1221
type: change
title: Claude 新直交单逐项签收
created: "2026-12-21"
updated: "2026-12-21"
timezone: Asia/Shanghai
status: implemented
---

# Claude 新直交单逐项签收

桌面直交选用 Claude 验收时，旧单继续用七只工具和 SDK 结果回显。按[已确认方案](../../../../docs/planning/2026-12-21-evidence-review.md)，新单直接把第一项给模型，后续项随提交结果发出。只有本会话收到原文后的对应模型响应才能使引用生效。

[会话入口](../../../../src/provider/claude/session.ts)的 createClaudeRuntimeAdapter 校验五只专用工具，关联原生输入、响应、工具调用及结果，逐次反馈本地拒绝。中断、删改和预交不能取得签收。使用[隔离回环](../../../../test/claude-adapter/verifier-session.test.ts)检查这一链路与旧版兼容，不访问实际服务。

实测 PreToolUse 可早于响应结束，异常时先关闭查询会让 CLI 带错误结果继续请求。因此[签收逻辑](../../../../src/common/claude-adapter/lifecycle.ts)等待成功的 message_stop，并在故障时先中断。已关闭适配器重放、思考参数回退和 CLI 可配置的请求重试。503 回环只发一次。仅验证随包 SDK 与受控模型，未测真实服务，未部署。参见[当前流程](../feature/direct-role-capabilities.md)与[隔离复测](../../../../release-output/evidence-review-1221-check/A3/12-suite.txt)。
