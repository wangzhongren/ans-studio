---
id: claude-review-team-1222
type: change
title: Claude 分组验收按原始请求交接
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented
---

# Claude 分组验收按原始请求交接

按[已确认的分组方案](../../../../docs/planning/2026-12-22-review-team.md)、[自动绑定](../../../../docs/planning/2026-12-21-review-binding.md)与[指派 A3](../../../../docs/scheduling/2026-12-22-review-team.md)，改动[直交验收](../feature/direct-role-capabilities.md)中 Claude 的五项工具。原 V3 由模型填写验收项号，提交回执可夹带下一项。分组版每轮只验一项，应用掌握项号。上轮迟到的无引用提交不能影响本轮。

[会话入口](../../../../src/provider/claude/session.ts)的 createClaudeRuntimeAdapter 仅在 rule 为 3 时按原生提示号、已核响应块和 PreToolUse 上下文交接原始核心轮号，并复核 MCP 参数。无来源或串轮的调用不得到达业务处理器。沿用[完整响应签收](../../../../src/common/claude-adapter/lifecycle.ts)、私有回执号和中断处理。工具声明用运行时核心下发的 schema，旧 V3 和 V2 不变。无选装。

按 [B1 A1、A2](../../../../docs/acceptance/2026-12-22-review-team-b1.md)，以[隔离测试](../../../../test/claude-adapter/verifier-session.test.ts)核对五工具、四种判断、原生身份与签收、同批预交、跨轮迟到与取消，再做类型检查。无线上调用或部署。

## 实施与自测

已实现上述交接。随包 CLI 和 SDK 向本机受控 HTTP 发送请求，一个查询复用四轮，十二份完整响应。旧参数、多余字段、同批预交和 MCP 参数替换均未进入有效请求。第二包签收后首次到达的旧提示钩子被拒，调用核心时传过期轮号或缺少来源也未给新项计拒绝。兼容覆盖旧 V3 与 V2。

Windows、Node v24.22.1、TypeScript 7.0.2。[首轮回环](../../../../release-output/review-team-1222-check/A3/02-suite.txt)发现新增场景影响旧换会话计数，移至原场景之后并保留断言。[沙箱全套](../../../../release-output/review-team-1222-check/A3/05-suite.txt)仅 Windows 目录联接夹具遇到 EPERM，改用独立临时用户目录复跑。[全套](../../../../release-output/review-team-1222-check/A3/07-suite.txt) 146/146，[定向类型](../../../../release-output/review-team-1222-check/A3/06-types.txt)通过。[命令](../../../../release-output/review-team-1222-check/A3/08-commands.txt)与[候选](../../../../release-output/review-team-1222-check/A3/09-candidate.sha256)。未做独立验收。
