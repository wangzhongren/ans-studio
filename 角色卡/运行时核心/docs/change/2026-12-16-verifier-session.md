# 直交验收在同一会话查证和交项

2026-12-16 · 运行时核心 R · T3 变更 · [P1.1](../../../../docs/planning/2026-12-16-verifier-session.md) · [B1](../../../../docs/acceptance/2026-12-16-verifier-session-b1.md) · [功能](../feature/direct-role-capabilities.md)

## 用户会看到的变化

桌面直交工单开始独立验收时，[原治理入口](../../../../src/pipeline/orchestration/run-role.ts)为 verifier 选 snapshot。原来没有工具，每轮重开会话。核心现在支持在绑定本次尝试后连续查证、逐项提交并单独交总结。未绑定的 snapshot 仍为空。其他角色、通用工具、审批和写回权限不变，无选装。

## 接口及代码位置

- [Model](../../../../src/model/runtime.ts) 的 VerifierSessionBinding 只含 version=2、projectId、taskId、revisionId（无修订为 null）、candidateId、jobId 和正整数 attempt。[Service](../../../../src/service/runtime/session.ts) 的 createRuntimeAdapter 接收 verifierSession 绑定，仅允许内置 verifier、snapshot、无持久化的专用会话。给适配器的是 verifierSession=true 和以下固定清单。无文件、搜索网络、命令或外来 MCP 能力。
- [声明](../../../../src/provider/runtime/schema.ts)和[传输](../../../../src/provider/runtime/tools.ts)只校验结构和传递数据。Provider 自持内存队列。RoleSession.events() 中的 SessionEvent.verifier 携带 phase、binding、requestId、callId、tool 和 args。每次请求分配唯一 requestId，真实调用号 callId 用于宿主重核与幂等。request 阶段从治理会话取得请求，保存后以 respondVerifier({requestId,ok,message}) 应答，返回布尔值。过期答复被拒。
- ToolResult.verifierReplyId 为传输私有标识。原工具的 confirmVerifierDelivery(replyId, toolCallId, message) 仅供 Provider 层在确证实际结果后调用。核对轮次、原生调用号、工具与原文成功才产生 delivered 事件，无需二次答复。拒绝、取消、结束或发送不明不得激活引用。模型不得提供交付标识，也不通过消息文本提交。

| 工具 | 参数 |
| --- | --- |
| verify_list | id、items，可选 offset |
| verify_search | id、items、query，可选 line、offset |
| verify_read | id、items，可选 line、end、offset |
| verify_receipt | id、items、channel（stdout 或 stderr），可选 line、end、offset |
| verify_progress | 空对象 |
| verify_submit | id、status（pass、missing 或 defect）、detail、refs 数组，可选 repairPaths。每个引用提供 id、use（implementation、assertion、result、call 或 evidence），可选 line、end、offset、length |
| verify_finish | 非空 summary |

## 三端交接和验证

[Pi](../../../../src/common/pi-adapter/real-adapter.ts)需核原生工具结果，[Codex](../../../../src/provider/codex/session.ts)需核动态工具实际返回及 Chat 下一轮传输，[Claude](../../../../src/provider/claude/session.ts)需核 PreToolUse 和 SDK user 消息中的 tool_result。仅处理器返回成功不足以激活引用。未获确证的片段须重取。授权、证明、保存和重放由对应属主核对。

核心已实现。先运行 `node --test test/runtime-core/verifier-session.test.ts` 分层检查，再与直接角色、原直交入口和工具展示同跑，[40 项通过](../../../../release-output/verifier-session-1216-check/R/07-core.txt)，[主工程类型检查通过](../../../../release-output/verifier-session-1216-check/R/08-typecheck.txt)。三端均使用受控工厂替身，验证同一会话多次调用、空正文收尾、交付顺序、错配、中断和取消。无部署。完整回归、真实适配器、独立验收和原单由对应节点另验。
