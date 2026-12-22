# 新签收作业的分组进度校验

2026-12-22 · 编排 P · [方案 P1.2](../../../../docs/planning/2026-12-22-review-ack.md) · [指派增量](../../../../docs/scheduling/2026-12-22-review-ack-nodes.md) · [直交功能](../feature/direct-role-capabilities.md)

桌面新签收作业合并组进度时，组账和绑定都要与作业的签收规则一致。[编排测试](../../../../test/编排/direct-delivery-midrun.test.ts)原先用旧格式模拟新作业。[首测](../../../../release-output/review-ack-1222-check/P/01-baseline.txt)确认合并被拒绝。现保留旧样本，另测只有绑定沿用旧规则时也拒绝。正例按作业同步签收版本、空轮次和调用、各项零用量后再计算摘要。旧账重放与原断言保留。仅更新夹具，未改业务代码。

[新旧定向](../../../../release-output/review-ack-1222-check/P/02-target.txt)两项通过，[三套回归](../../../../release-output/review-ack-1222-check/P/03-regression.txt)共 32 项通过，[严格类型检查](../../../../release-output/review-ack-1222-check/P/04-types.txt)通过。均为隔离验证，未操作真实工单或部署。
