# 按组进展计时的直交验收

2026-12-22 · 编排 P · [方案 P1.1](../../../../docs/planning/2026-12-22-review-receipts.md) · [分工](../../../../docs/scheduling/2026-12-22-review-receipts.md) · [直交功能](../feature/direct-role-capabilities.md)

新直交验收不再因达到固定总时长停止。[治理会话](../../../../src/pipeline/orchestration/run-role.ts)复制宿主给出的只读绑定，[编排入口](../../../../src/pipeline/orchestration/direct-delivery.ts)将材料和进度交服务核对。回执可用范围与恢复资格由服务判断，审批和写权限不变。两个入口均可传递新规则，无需改生产代码。

[首测](../../../../release-output/review-receipts-1222-check/P/01-baseline.txt)中旧夹具要求新作业总期限非零，与新规则冲突。[进度夹具](../../../../test/编排/direct-delivery-midrun.test.ts)已按协议分别校验。新作业总期限为零、组账与绑定版本一致、各组起始时间与首次进展时间相同。旧单仍有期限。旧组账和错配绑定即使重新计算摘要也无法合并到新单。

[定向两项](../../../../release-output/review-receipts-1222-check/P/02-target.txt)、[四套严格类型检查](../../../../release-output/review-receipts-1222-check/P/03-types.txt)和[隔离回归 80 项](../../../../release-output/review-receipts-1222-check/P/04-regression.txt)通过。受控会话和临时项目覆盖审批、回执、版本与进度交接。真实模型、原单与桌面端到端恢复未在此处运行。
