---
id: runtime-review-feedback-1222
type: change
title: 退回可纠正的验收工具参数
created: "2026-12-22"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented
related: [runtime-review-receipts-1222]
events:
  - date: "2026-12-22"
    kind: created
    summary: 明确结构预检、实际回交和旧版重放边界
  - date: "2026-12-22"
    kind: updated
    summary: 核心受控回交与类型检查通过，待真实适配器和宿主联验
  - date: "2026-12-26"
    kind: updated
    summary: 补核明确退回提交后，同轮新查询丢签的隔离补查
---

# 退回可纠正的验收工具参数

[直交验收](../feature/direct-role-capabilities.md) · [P1.0](../../../../docs/planning/2026-12-22-review-feedback.md) · [T1.0 R](../../../../docs/scheduling/2026-12-22-review-feedback.md) · [B1 F1–F5](../../../../docs/acceptance/2026-12-22-review-feedback-b1.md) · T3 无选装。

验收员调用 verify_submit 时，旧版结构错误只收到通用拒绝。新版在原尝试[绑定](../../../../src/model/runtime.ts)上追加 feedbackRule 1，[校验](../../../../src/common/runtime-core/verifier-session.ts)要求已开启分组、签收和进展计时。

1. [声明](../../../../src/provider/runtime/schema.ts)区分等待答复和明确拒绝后的新号重交。[运行时](../../../../src/provider/runtime/tools.ts)对适配器提前拒绝及实际工具处理器使用同一声明和[字段反馈](../../../../src/common/runtime-core/verifier-feedback.ts)，只公开安全字段、原始下标、原因和动作，不回显原参。
2. 反馈原文、参数摘要、原文字节数和摘要随内存拒绝事件交给宿主。实际证据与已签范围由宿主核验。明确拒绝的反馈原样返回，同轮同号同参只返原反馈，异参冲突。等待、断线、未决提交及采纳签收保持原保护。
3. [隔离自测](../../../../test/runtime-core/verifier-session.test.ts)核字段、脱敏、同号重放、新号纠正、错配和旧版。四条真实适配器通道、实际原件及宿主重放另验。回退前停派并隔离新尝试。

[29 项通过](../../../../release-output/review-feedback-1222-check/R/02-tests.txt)，[定向类型检查通过](../../../../release-output/review-feedback-1222-check/R/03-r-tsc.txt)。结构拒绝逐一核第二条引用六个字段，预检和处理器返回相同原文。页范围 86–172 使用人工构造的宿主拒绝，仅验证原文透传、重放及修正，不推断旧单错误。详见[接口](../../api-spec.md)。

## 退回后的查询丢签

宿主明确拒绝后，原提交仍被运行时标为已尝试，导致同轮新查询丢签时遗漏通知。仅在反馈规则 1 的原提交收到匹配的失败答复后解除这一标记。已采纳、未决、确认冲突及历史规则仍严格拦截。

[修改前复现](../../../../release-output/review-feedback-1222-check/R/06-repro.txt)后修正，覆盖明确退回、提交未决、已采纳待签、已签及旧版五种状态。[30 项全部通过](../../../../release-output/review-feedback-1222-check/R/07-tests.txt)，[定向类型检查通过](../../../../release-output/review-feedback-1222-check/R/08-r-tsc.txt)。
