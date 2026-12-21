# Claude 直交验收在同一会话查证和交项

2026-12-16 · A3 · T3 变更 · [方案 P1.1](../../../../docs/planning/2026-12-16-verifier-session.md) · [B1](../../../../docs/acceptance/2026-12-16-verifier-session-b1.md) · [运行时契约](../../../运行时核心/docs/change/2026-12-16-verifier-session.md)

原适配器给调用号加轮次前缀，仅对原生或外部工具处理 SDK 结果回显。绑定内置 verifier 后，[Claude 入口](../../../../src/provider/claude/session.ts)只注册核心提供的七项 MCP 工具，禁用内置工具、外来服务、项目技能和持久化。保留同一原生查询供补问，允许工具执行后以空正文结束。是否已交总结、保存、结算及写回由上层核定。

通过 UserPromptSubmit 关联活动轮次和 SDK 会话，再取 PreToolUse 原始调用号。处理器返回时只保留待核对的结果。核对同轮 SDK user.tool_result 的会话、调用号、成功状态与原文后，才向运行时确认交付。取消、错误、迟到、截断及回显缺失均不能激活引用。

准备阶段已核 [输入版本](../../../../release-output/verifier-session-1216-check/A3/00-input.txt)、SDK 类型与原有本机回环路径。[回环测试](../../../../test/claude-adapter/verifier-session.test.ts)用临时目录、虚构凭据及仅监听 127.0.0.1 的响应夹具观察实际 SDK 0.3.299、随包 CLI、MCP 工具和核心事件往返。核过三次同一会话的工具目录、原生调用号、下一请求中的完整结果（包括 48,000 字节中文页）、故意丢弃或破坏 SDK 回显后不确认、拒绝、中断与迟到回应。第二轮交项及总结后，CLI 对空正文多问一次，随后实际返回成功，正文长度为 0。

首轮夹具未考虑 CLI 追加换行、UTF-8 分块、空响应重问与 Windows 目录释放时机，类型检查也有两处错误，修正后已复测。[首次合跑](../../../../release-output/verifier-session-1216-check/A3/13-suite.log)原生目录受限，136/140。[隔离用户目录复测](../../../../release-output/verifier-session-1216-check/A3/15-isolated.log) 140/140，[工程类型检查](../../../../release-output/verifier-session-1216-check/A3/14-type.log)退出 0。SDK 提示 allowedTools 先于 canUseTool 放行，逐次校验仍由 PreToolUse 执行。未部署，未连接真实网关、实例或工单，无选装。组合回归和独立验收另行判断。
