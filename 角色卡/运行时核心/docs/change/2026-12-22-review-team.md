---
id: runtime-review-team-1222
type: change
title: 分组验收的工具参数与来源轮次
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented
related: [runtime-evidence-review-1221]
events:
  - date: "2026-12-22"
    kind: created
    summary: 提交已确认方案的运行时变更范围和自测计划
  - date: "2026-12-22"
    kind: updated
    summary: 已通过运行时隔离自测，跨角色接口待联调
---

# 分组验收的工具参数与来源轮次

[功能](../feature/direct-role-capabilities.md) · [P1.1](../../../../docs/planning/2026-12-22-review-team.md) · [自动绑定 P1.0](../../../../docs/planning/2026-12-21-review-binding.md) · [T1.0 R](../../../../docs/scheduling/2026-12-22-review-team.md) · [B1 A1、A2、G1](../../../../docs/acceptance/2026-12-22-review-team-b1.md) · T3 无选装。

直交验收员查目录时，旧版允许传空数组，但宿主要求当前项编号。新规则只传 `{"id":"index"}`，由宿主核对本组已签收的包并补齐项号。上一轮迟到的无引用判断同样需要核来源。

1. [Model](../../../../src/model/runtime.ts) 为七字段 V3 身份增加规则号 3、组号和契约摘要。三端通过工具调用的私有字段传实源轮次，五工具参数和事件区分新旧版本。
2. [工具声明](../../../../src/provider/runtime/schema.ts) 新四查移除 items，提交移除顶层 id。保留材料、范围和引用。明确多填字段就拒绝。
3. [身份检查](../../../../src/common/runtime-core/verifier-session.ts) 拒绝混版。[工具处理器](../../../../src/provider/runtime/tools.ts) 将源轮次与当前签收轮次比对，缺失、跨组或迟到调用不向新一轮报告事件。答复与确认锁在原轮。应用保存、结算和计数仍由宿主负责。

用[隔离夹具](../../../../test/runtime-core/verifier-session.test.ts)核五工具、四种判断、显传项号、多余字段、签收、同批预交、上轮未见提交迟到、跨组同号、收轮和兼容。保留旧 V3 七字段及 V2 工具和回执。回退前停派并隔离新记录，不能按旧版续接。真实三端传输、桌面补号和原单另验。

## 运行时自测

[34 项通过](../../../../release-output/review-team-1222-check/R/05-tests.txt)，含展示隔离。受控工厂连续签收四轮，第二轮签收后才发起第一轮滞留的 missing 和 blocked 调用，处理器均拒绝，新轮没有收到这些调用的请求或拒绝事件。[节点类型检查通过](../../../../release-output/review-team-1222-check/R/06-r-tsc.txt)。[首次全仓检查](../../../../release-output/review-team-1222-check/R/01-initial-tsc.txt)发现桌面、Pi 和 Codex 的旧消费者有七处需适配，已交统筹跟进。代码未部署，尚待联调与独立验收。
