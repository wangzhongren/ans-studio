---
id: runtime-evidence-review-1221
type: change
title: 新直交单逐项验收的运行时事件
created: "2026-12-21"
updated: "2026-12-21"
timezone: Asia/Shanghai
status: implemented
related: []
events:
  - date: "2026-12-21"
    kind: created
    summary: 按 P1.1 提交 R 接口和验证计划
  - date: "2026-12-21"
    kind: updated
    summary: 核心已实现并通过隔离自测，实际适配器另验
---

# 新直交单逐项验收的运行时事件

[功能](../feature/direct-role-capabilities.md) · [P1.1](../../../../docs/planning/2026-12-21-evidence-review.md) · [E1.0 R](../../../../docs/scheduling/2026-12-21-evidence-review.md) · [B1 C1–C4](../../../../docs/acceptance/2026-12-21-evidence-review-b1.md) · T3 无选装。

当前七工具会话仅确认工具结果，验收员需先取目录，参数错误也无法逐次计数。新单首问直送一项，后续随提交答复交付。旧单保持原会话。

1. [Model](../../../../src/model/runtime.ts) 保留绑定七字段，按版本分流。v3 仅四种补查和 verify_submit，增加 blocked。独立的 verifierReview 事件携带首问签收、请求、工具签收或不含原参的本地拒绝。
2. [Service](../../../../src/service/runtime/session.ts) 在隔离会话中绑定本轮原文。[Provider](../../../../src/provider/runtime/tools.ts) 仅在适配器确认实际用户消息和模型响应后核对原文并按序通知宿主。成功工具结果核原调用和完整文本，未确认前拒绝预交。错误、取消、过期不激活引用。
3. 三端提供传输观察，宿主负责包和项的对应、预算、保存与中断。核心不判业务，无新增读写、执行和网络能力。

用[隔离测试](../../../../test/runtime-core/verifier-session.test.ts)对照两版，核拒绝分类与顺序、伪事件、原文删改、重复确认、跨轮及取消。三端真实传输由各自节点另验。

## 结果

[43 项测试通过](../../../../release-output/evidence-review-1221-check/R/05-tests.txt)，[主工程类型检查通过](../../../../release-output/evidence-review-1221-check/R/04-tsc.txt)。受控工厂模拟传输确认，测试实际调用 Service、Provider 和工具处理器。混合轮按签收、两次拒绝、补查、一次预交拒绝、补查送达、提交、提交送达排序。未测真实模型、业务预算和授权。接口及调用约定见[运行时契约](../../api-spec.md)。回退须先停派并隔离未结 v3，禁止按 v2 接续。
