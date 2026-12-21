# 直交回交证据定位与核对验收进度

2026-12-21 · 编排 P · T3 · [方案](../../../../docs/planning/2026-12-21-evidence-review.md) · [分工](../../../../docs/scheduling/2026-12-21-evidence-review.md) · [功能](../feature/direct-role-capabilities.md)

桌面新建普通或联合直交单后，Worker 回交仍需摘要，还可附每项的文件和运行定位。此前主机只取摘要。[直交编排入口](../../../../src/pipeline/orchestration/direct-delivery.ts)经 [Service 公开入口](../../../../src/service/direct-delivery/public.ts)调用 workerReport、workerEvidence 和 reviewProgressValid，交回摘要、定位及进度核对结果。主机保存进度，Service 判断材料和版本是否有效。

[治理会话入口](../../../../src/pipeline/orchestration/run-role.ts)沿用主机绑定。新版只发本项材料，专用工具随版本选择。旧单、逐命令审批与执行审计不变。无选装，不部署。

用隔离夹具检查绑定、失效修订、旧版和审批回执。运行 `node --test test/编排/verifier-session.test.ts test/编排/direct-delivery-ledger.test.ts test/编排/direct-delivery-midrun.test.ts test/编排/direct-role-capabilities.test.ts`。

初测遇硬链接受限、工作树父仓库干扰和旧夹具混用新单。复测改用系统临时目录，隔离账本预置旧单。新单缺核验报告时断言拒绝交付。修正演示适配器调用号的类型后，[四套测试](../../../../release-output/evidence-review-1221-check/P/05-final.txt)共 79 项通过，[主工程类型检查](../../../../release-output/evidence-review-1221-check/P/06-types.txt)通过。会话及审批受控，Python 执行和审计实测。未验证真实模型或桌面整链。
