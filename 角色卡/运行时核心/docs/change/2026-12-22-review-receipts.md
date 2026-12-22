---
id: runtime-review-receipts-1222
type: change
title: 新验收按组进展继续运行
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented
related: [runtime-review-ack-1222]
events:
  - date: "2026-12-22"
    kind: created
    summary: 明确新验收绑定和核心整轮计时的适用范围
  - date: "2026-12-22"
    kind: updated
    summary: 受控时钟和节点类型检查通过，待各端联调
---

# 新验收按组进展继续运行

[直交验收](../feature/direct-role-capabilities.md) · [P1.1](../../../../docs/planning/2026-12-22-review-receipts.md) · [T1.0 R](../../../../docs/scheduling/2026-12-22-review-receipts.md) · [B1 P1–P3](../../../../docs/acceptance/2026-12-22-review-receipts-b1.md) · T3 无选装。

验收员在同一轮持续查阅材料，旧版满一小时仍会被核心中断。新版由桌面按各组已核实进展判断连续 600 秒无进展，由宿主发起取消。核心保持签收、实源轮次和请求断线检查。

1. [绑定](../../../../src/model/runtime.ts) 在分组且启用签收规则 1 时增加 receiptRule 1。[结构检查](../../../../src/common/runtime-core/verifier-session.ts) 拒绝缺损和混版，[工具通道](../../../../src/provider/runtime/tools.ts) 向三端透传该标志。
2. [会话服务](../../../../src/service/runtime/session.ts) 只为新绑定跳过固定整轮上限，仍监听取消，保留旧验收和其他任务的计时。回退前先隔离未结的新验收。
3. [自测](../../../../test/runtime-core/verifier-session.test.ts) 用受控时钟比对跨一小时、新旧验收、撤销、断流和签收。进展认定、三端真实传输及原单由各属主另验。

[32 项测试通过](../../../../release-output/review-receipts-1222-check/R/04-tests.txt)。三种受控工厂分别在一个核心轮次中每 599 秒签收一页，累计 4,193 秒后正常收轮。旧绑定仍在一小时结束。修正测试类型标注后[节点类型检查通过](../../../../release-output/review-receipts-1222-check/R/03-r-tsc.txt)。尚未部署。
