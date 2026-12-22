# 直交规划契约中的验收分组

2026-12-22 · 编排 C、P · T3 · [已确认方案](../../../../docs/planning/2026-12-22-review-team.md) · [分工](../../../../docs/scheduling/2026-12-22-review-team.md) · [直交功能](../feature/direct-role-capabilities.md)

在桌面查看普通或联合直交的待批规划时，过去只列开发分工。新 V3 规划还要说明验收员各负责哪些编号。例如转换器自测和报表输出可以分给两组，一项跨模块行为仍由一组完整核实。

- [契约类型](../../../../src/model/durable-workflow.ts)增加仅新直交使用的 reviewTeams。每组只填 id、duty、criterionIds。
- [共享解析](../../../../src/service/durable-workflow/execution-contract.ts)仅在宿主传入 `mode: 'direct-delivery'` 时要求 1 至 4 组。按编号核对全部项目，含自测，拒绝漏项、重复、未知项、空组、越权和角色冲突。分组进入摘要，生成开发名册与写域只用原 roles。首次未签简单规划的合法省略由[桌面读取](../../../../src/service/direct-delivery/reports.ts)在调用前补齐。非直交和历史输入保留六字段与原摘要。
- [会话](../../../../src/pipeline/orchestration/run-role.ts)复核只读规划与验收绑定隔离。[编排入口](../../../../src/pipeline/orchestration/direct-delivery.ts)复用服务公开操作，待服务接口确定后检查是否须补交接。原决定、审批和执行审计不变。

共享解析已实现。[契约夹具](../../../../test/编排/durable-workflow/execution-contract.test.ts)核对合法组数、错分拒绝、摘要和名册，[9 项通过](../../../../release-output/review-team-1222-check/C/contract.txt)。定向检查首次缺少 --ignoreConfig，补齐命令后[严格类型检查通过](../../../../release-output/review-team-1222-check/C/tsc-direct.txt)。

规划会话保留项目只读，验收绑定由宿主传入后复制。现有编排代码未改。沙箱限制临时夹具硬链接，系统临时目录[隔离复跑 79 项通过](../../../../release-output/review-team-1222-check/P/isolated.txt)。本次仅核现有会话、修订、旧流程和审批。新版服务接线、首次归一、分组与真实模型仍待联调。未部署。

服务接线后，[组合首测](../../../../release-output/review-team-1222-check/Q/desktop.txt)中 11 项编排测试仍把旧契约交给新账本。[角色审批夹具](../../../../test/编排/direct-delivery-ledger.test.ts)和[修订与进度夹具](../../../../test/编排/direct-delivery-midrun.test.ts)已按初签和重订显式提供分组。旧协议用独立的历史账本复测。新进度用服务公开操作合并两组，核对待验顺序和篡改拒绝。未改生产校验。

首次定向类型检查发现组绑定的版本可推断为 V2，夹具已显式标记 V3。两套测试[27 项通过](../../../../release-output/review-team-1222-check/P/grouped-final.txt)，[严格类型检查通过](../../../../release-output/review-team-1222-check/P/grouped-types-final.txt)。本批覆盖服务交接和账本，不含真实模型和桌面端到端运行。
