---
id: pi-evidence-review-1221
type: change
title: Pi 逐项审证的投递和签收
created: "2026-12-21"
updated: "2026-12-21"
timezone: Asia/Shanghai
status: implemented-unverified
related: [direct-evidence-review-1221, pi-direct-role-capabilities]
events:
  - date: "2026-12-21"
    kind: created
    summary: 核对专用会话与本地拒绝的交接点
  - date: "2026-12-21"
    kind: implemented
    summary: 完成 Pi 逐项签收及本地受控传输自测，待独立验收
---

# Pi 逐项审证的投递和签收

桌面直接交付选用 Pi 验收新单时，首问带一项证据，成功提交的答复可带下一包。原单继续用七工具会话。依据[确认方案](../../../../docs/planning/2026-12-21-evidence-review.md)、[A1](../../../../docs/scheduling/2026-12-21-evidence-review.md)和[B1 C1、C2](../../../../docs/acceptance/2026-12-21-evidence-review-b1.md)，沿用[运行时契约](../../../运行时核心/api-spec.md)，无选装。

在 [real-adapter.ts](../../../../src/common/pi-adapter/real-adapter.ts) 的 bindRole 限定 v3 的五个专用工具。withReasoningCompatibility 核实际 HTTP 请求，buildReasoningExtension 关联同次完整响应，签收首问全文或后续工具结果。buildGovernanceExtension 逐次报告 SDK 在处理器前的拒绝，已进处理器的由运行时核心处理。预算、引用和结论仍归主机。

用[本地传输测试](../../../../test/pi-adapter/verifier-session.test.ts)验证消息原文、响应、同批预交、混合拒绝、换会话、取消和缺损反例。只用临时目录与受控响应。回退前停派并隔离未结新单，禁止降级。

## 实施和属主验证

当前流程见[Pi 直交验收会话](../feature/direct-role-capabilities.md)。SDK 的参数校验早于 tool_call，失败时仍发出 tool_execution_end。适配器据此识别未进入处理器的调用，逐次上报并替换可能含原参的错误文本。已进处理器的调用由核心计数。混合场景实测未知工具、非法查询、有效提交、同批预交及非法提交依次产生两次拒绝、一次请求和两次拒绝，随后新响应才确认下一包和补查结果。

[首轮断流轨迹](../../../../release-output/evidence-review-1221-check/A1/02-v3.txt)显示 SDK 会自动重发三次。v3 单独停用 SDK 自动重试与溢出压缩重放，复测断流和 503 各只发一次。保留[测试事件类型错误](../../../../release-output/evidence-review-1221-check/A1/03-type.txt)，按含工具的事件类型收窄后[类型检查通过](../../../../release-output/evidence-review-1221-check/A1/07-type.txt)。

[六套测试共 85 项通过](../../../../release-output/evidence-review-1221-check/A1/06-suite.txt)。Windows、Node v24.22.1、Pi SDK 1.1.0。使用运行时 Service、Pi 适配器及实际 SDK 序列化，fetch 拦截出站请求并注入本地 SSE，主机答复受控，隔离目录、占位配置。换会话由夹具指令触发。未测真实模型、真实服务、主机预算触发和审批发布。组合验证与独立验收另行判断。见[候选、命令和证据摘要](../../../../release-output/evidence-review-1221-check/A1/manifest.txt)。
