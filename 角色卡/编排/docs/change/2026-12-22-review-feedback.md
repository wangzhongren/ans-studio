# 直交验收反馈版本与组账

2026-12-26 · 编排 P · [方案 P1.0](../../../../docs/planning/2026-12-22-review-feedback.md) · [分工](../../../../docs/scheduling/2026-12-22-review-feedback.md) · [直交功能](../feature/direct-role-capabilities.md)

验收员提交错误引用时，新规则按字段反馈，持续无进展由服务和主机按时间处理。[会话入口](../../../../src/pipeline/orchestration/run-role.ts)复制宿主提供的完整绑定，普通角色无法注入独立验收工具。[进度入口](../../../../src/pipeline/orchestration/direct-delivery.ts)已有参数透传和服务公开操作，不改审批、权限或生产代码。

[首测](../../../../release-output/review-feedback-1222-check/P/01-baseline.txt)复现新作业拒收原组账。[分组夹具](../../../../test/编排/direct-delivery-midrun.test.ts)现核对新作业身份及反馈版本，旧组账、双向绑定错配和旧次数停因即使重算摘要仍被拒。[新旧进度](../../../../release-output/review-feedback-1222-check/P/02-target.txt)两项通过，已包含在[三套回归](../../../../release-output/review-feedback-1222-check/P/04-delivery.txt)的 32 项中。[四文件严格类型检查](../../../../release-output/review-feedback-1222-check/P/03-types.txt)和[隔离 Worker 审批](../../../../release-output/review-feedback-1222-check/P/05-worker.txt)通过。源码布局无内置 npm，未跑其特定分支。未操作实单或制包。
