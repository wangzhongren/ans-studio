# Codex 验收员收到能定位原引用的纠错提示

2026-12-22 · A2 · [功能](../feature/direct-role-capabilities.md) · [P1.0](../../../../docs/planning/2026-12-22-review-feedback.md) · [B1 F4](../../../../docs/acceptance/2026-12-22-review-feedback-b1.md)

## 同版变更提案

之前异常文本可能作为工具失败内容送回，脱敏或传输也可能改变拒绝原文。仅反馈版的[动态工具](../../../../src/provider/codex/session.ts)和 [Chat](../../../../src/common/codex-adapter/chat-transport.ts)核对核心为原轮、原号保留的反馈。脱敏仍生效，反馈不一致或底层异常停止本轮，不将内部错误交给模型猜测。沿用签收、版本和旧单路径。

## 已实施与验证

两端已按提案接入。[会话测试](../../../../test/codex-adapter/verifier-session.test.ts)对接真实运行时工具、桌面 `reviewSession` 和 [rejectSubmission](../../../../app/desktop/direct-delivery-feedback.ts)。模型、RPC、签收页事实和存储使用受控夹具。动态端核对返回的唯一文本块，Chat 核对下一次模型请求中的工具消息。

每端中英文各一轮，覆盖 13 种结构及业务拒绝。第二条引用填 173 时收到 `refs[1].end`、原因和可用区间 86–172。结构错和越界各原号重放一次，账本和费用不变。改为 172 并以新号重交才记入一笔判断，收到真正回执并收轮后结算。每轮共记 14 笔。样本不推断原单实际错因。

[定向测试](../../../../release-output/review-feedback-1222-check/A2/03-tests.txt) 34/34，含输入示例、调用摘要、反馈摘要、字节、模型实收字段、理由与动作。另核等待、异常、脱敏改写、错配、断流和旧协议。[类型检查](../../../../release-output/review-feedback-1222-check/A2/04-types.txt)通过。未测真实模型、外部服务、真实材料或原单，未独立验收，未制包、换包。
