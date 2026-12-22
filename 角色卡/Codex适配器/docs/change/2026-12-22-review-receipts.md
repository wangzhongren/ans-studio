# Codex 逐页查证时按实际进展继续

2026-12-22 · A2 · [功能](../feature/direct-role-capabilities.md) · [P1.1](../../../../docs/planning/2026-12-22-review-receipts.md) · [B1 P1–P3](../../../../docs/acceptance/2026-12-22-review-receipts-b1.md)

## 同版变更提案

以前单轮查证即使持续取得新材料也可能触发一小时兜底。[动态工具](../../../../src/provider/codex/session.ts)和 [Chat](../../../../src/common/codex-adapter/chat-transport.ts)拟在[共用单轮计时入口](../../../../src/common/codex-adapter/protocol.ts)核对验收会话和完整的自动绑定、签收、回执版本。只有新版验收由宿主按组核实进展。旧版、普通任务、请求失败、断流及外部取消保持原处理。

## 实施与验证

两个传输都已传入验收标志及签收通道。仅 `verifierSession === true` 且 `rule: 3`、`ackRule: 1`、`receiptRule: 1` 齐全时不启动单轮兜底。600 秒连续无进展计时由宿主负责。保留取消、请求故障和原有签收条件。

[会话测试](../../../../test/codex-adapter/verifier-session.test.ts)以 Node 可控时钟接真实运行时、适配器和桌面验收会话。两端分别在一轮中每 599 秒签收一个新命中位置，七页共 4,193 秒，随后提交、签收并收轮。旧协议在 3,600 秒触发兜底，新协议在同一时点仍响应主动取消。

[首次类型检查](../../../../release-output/review-receipts-1222-check/A2/02-types.txt)发现迟到事件样本的绑定类型过宽，改为按场景使用确切绑定。[最终定向测试](../../../../release-output/review-receipts-1222-check/A2/03-tests.txt) 62/62，含两版同批拒绝、错配、断流补查和提交不明。[主工程类型检查](../../../../release-output/review-receipts-1222-check/A2/04-types.txt)通过。受控 RPC、本地函数桥、模拟 Chat 应答，材料与存储为夹具。未测真实客户端、外部服务、实单与跨组调度，未独立验收、未部署。
