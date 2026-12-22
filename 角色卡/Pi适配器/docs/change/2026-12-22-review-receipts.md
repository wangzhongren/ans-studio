---
id: pi-review-receipts-1222
type: change
title: Pi 新验收由主机按组进展计时
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented-unverified
related: [pi-direct-role-capabilities, review-receipts-1222]
events:
  - date: "2026-12-22"
    kind: created
    summary: 核实主提示的固定时限与运行时交接
  - date: "2026-12-22"
    kind: implemented
    summary: 单轮七次签收跨一小时，旧限和取消对照已测
---

# Pi 新验收由主机按组进展计时

桌面直接交付选用 [Pi 验收](../feature/direct-role-capabilities.md)时，旧版主提示即使仍有查证进展，也会在一小时到达整轮截止。按[已确认方案 P1.1](../../../../docs/planning/2026-12-22-review-receipts.md)及[指派 A1](../../../../docs/scheduling/2026-12-22-review-receipts.md)，仅完整绑定新版验收时由桌面按已存进展计时。

在 [real-adapter.ts](../../../../src/common/pi-adapter/real-adapter.ts) 的 bindRole 核对 verifierSession、rule、ackRule、receiptRule。以[既有超时工具](../../../../src/common/pi-adapter/timeout.ts)的无整轮截止参数交给 makeRolePrompt。保留 SDK 请求断线检测、主动取消、签收、构造和清理时限，旧版与其他任务维持原限。无选装。

按 [B1 P1–P3](../../../../docs/acceptance/2026-12-22-review-receipts-b1.md)用[隔离传输测试](../../../../test/pi-adapter/verifier-session.test.ts)核单轮跨 600 秒和一小时、旧版截止、取消与断流。回退前停派并隔离新版未结记录。

Windows、Node v24.22.1，真实 Pi 入口、SDK、核心工具与桌面会话，模拟时钟、本地响应和材料。每次在主机回复前推进 599 秒，七次新增命中签收，单轮 4193 秒提交并收轮。旧版放宽外层计时后 Pi 仍在 3600 秒中止。取消未交付。新旧签收与断流、主提示等[五套测试](../../../../release-output/review-receipts-1222-check/A1/03-suite.txt) 77/77。[Pi 类型](../../../../release-output/review-receipts-1222-check/A1/05-pi-type.txt)通过。收窄两处测试类型后，[含桌面检查](../../../../release-output/review-receipts-1222-check/A1/04-type.txt)剩两处桌面参数和可空错误，交原属主。未连接真实模型或原工单，未部署。
