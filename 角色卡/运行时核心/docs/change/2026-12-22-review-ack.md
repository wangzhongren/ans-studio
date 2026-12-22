---
id: runtime-review-ack-1222
type: change
title: 区分同批拒绝、只读未签和回显冲突
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented
related: [runtime-review-team-1222]
events:
  - date: "2026-12-22"
    kind: created
    summary: 明确运行时等待关系、同号重放和收轮边界
  - date: "2026-12-22"
    kind: updated
    summary: 受控测试和节点类型检查通过，待跨端联调
---

# 区分同批拒绝、只读未签和回显冲突

[直交验收](../feature/direct-role-capabilities.md) · [P1.2](../../../../docs/planning/2026-12-22-review-ack.md) · [T1.1 R](../../../../docs/scheduling/2026-12-22-review-ack.md) · [B1 A1–A3、A5](../../../../docs/acceptance/2026-12-22-review-ack-b1.md) · T3 无选装。

直交验收员发出搜索后，在签收搜索结果前又调用工具，旧版的通用拒绝无法告诉桌面正在等哪一笔。新的 [V3 绑定](../../../../src/model/runtime.ts) 仅给规则 3 追加 ackRule 1，[身份检查](../../../../src/common/runtime-core/verifier-session.ts) 识别完整字段。旧单七字段、十字段保持原样。

1. [Provider](../../../../src/provider/runtime/tools.ts) 在已签包且首笔只读查询已有成功结果时，拒绝本轮新号补查和预交，附上首笔的请求号与调用号。三端上报拒绝时须带原始参数。按工具名和原参摘要记住本轮拒绝，签收后同号同参只回原反馈。异参及已确认的回显错配使本轮失效。
2. 只有缺签收且本轮未执行提交的查询，才在清轮前发未签事件。[会话服务](../../../../src/service/runtime/session.ts) 区分事件流中止和实际收轮。宿主核实原会话隔离、授权和作废后才可另开会话。核心不推断签收、不重新派工。
3. [隔离自测](../../../../test/runtime-core/verifier-session.test.ts) 覆盖原参重放、错配、断流、迟到、已提交未收轮及旧版。真实适配器、宿主账本和原单另验。回退先停派并隔离使用新规则的在途记录。

[39 项隔离测试通过](../../../../release-output/review-ack-1222-check/R/02-tests.txt)，[节点类型检查通过](../../../../release-output/review-ack-1222-check/R/03-r-tsc.txt)。首次全仓检查时另有桌面账本代码在实施。详见[公开接口](../../api-spec.md)。未部署。
