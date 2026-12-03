# 正式修订退回并附纠正调度

2026-11-29 · `fix/blocked-scope-free-reply` · 基线 `29eebd1b1114072980253ed119fd78158f670879` · T3。客户已明确确认同分支在现有正式修订卡增加「退回并附纠正」，沿用原角色及审批。上一轮独立验收确认原取证正式回交已登记，V4 候选偏离获准 AC-15 条件，仍待批。当前保持待批稿暂停批准。沟通 SHA-256 `5a3770ccf8892a80ff5168913e3bffecb89bdfb3f3bb28340681142d626726d8`。[客户确认](../communication/2026-11-29_document-revision-return-correction.md) [前轮 B2](../acceptance/2026-11-29_a11-formal-report-recovery-b2.md)

## 现有岗位和精确写集

沿用编排持久化、桌面窗口正式卡和应用派送、桌面 UI 决策交互、测试及独立验收的已确认 Section 1。复用原审批卡与文字回执合同，界面只在合格的现行修订上加动作。花括号仅列明确文件。[Path A 属主](2026-11-17_path-a-dapr-team-plan.md) [恢复原取证的边界](2026-11-29_a11-formal-report-recovery-task-plan.md) [现有文字回复边界](2026-11-27_blocked-scope-free-reply-task-plan.md)

| 工单及原属主 | 精确写集 | 交付 |
| --- | --- | --- |
| DRC-O 编排 | `src/model/durable-workflow.ts`、`src/service/durable-workflow/{document-revision,public,effects}.ts`、既有正式调用 `src/pipeline/orchestration/durable-workflow.ts`。只有持久类型或事务确需补充时用 `src/provider/durable-workflow/ledger.ts`。已有 `test/编排/durable-workflow/{document-revision,workflow-owned-dispatch}.test.ts`。 | 冻结退回、纠正范围、原候选及后续真实派送合同。原稿及审计事实可查，旧摘要同步失去批准资格。原质检候选按原签发标准及已认证的目标条目、字段和纠正内容验证。仅一个稳定补正派送键，复用原任务及原角色。新候选有独立摘要和正常审批。 |
| DRC-D 桌面窗口 | `app/desktop/{durable-document-revision,customer-input,durable-workflow-a}.ts`、`app/desktop/session/fixed-workflow/{stage-dispatch,route}.ts`。仅同原角色实际回合与已有限权接线需要时 `app/desktop/session/lifecycle/{open,send}.ts`、`app/desktop/durable-workflow-role-text.json`。复用现有决策 IPC，只有可信当前主窗口入口需适配时 `app/desktop/interface.ts`。已有 `test/桌面应用/{decision-service,durable-path-a}.test.ts`。 | 当前窗口明确文字操作和真实授权证据绑定同卡，复用已有关联回复合同。应用在原质检上一回合结算后，按同原工单实际派发一次。传递客户原文与来自签发证据的准确修订约束，沿原专用回交能力及项目写入、命令、Git 和派工守卫。 |
| DRC-U 桌面 UI，仅卡片适配 | `app/renderer/src/chat/{DecisionDialog.tsx,decision-dialog.ts}`、`test/桌面UI/{decision-dialog,decision-card-view}.test.ts`。 | 沿已有 `{kind: 'reply', text}` 载荷和应用下发的动作标签显示「退回并附纠正」，避免同次混合批准、拒绝与文字回复。只有这类有资格的修订卡显示此文案，原卡的选择和重登规则沿用。由原 FREE-U 属主负责适配。 |
| DRC-T 测试 | `test/测试/durable-workflow/desktop-path-a.test.ts`，仅原生装配需要时同目录 `fixture.ts`。 | 对相同冻结候选验证实际应用退回、持久化、同一原质检收件和正式回交，以及原标准与既有四项执行事实。 |

## 持久边界与前置门禁

动作来自当前受信主窗口、其正式修订卡和明确客户输入。核同项目、现行实例、原 A11 入口及轮次、修订 ID、原工单、原属主、原标准版本、待批候选摘要和卡当前性。退回与撤销旧摘要的批准资格在同一持久业务决定。原候选、申请、先前审批轨迹继续可查。重复、并发、重启和审批竞态只接受一次公平结算。迟到、不同项目、原签发依据漂移以及已失效卡拒绝并保留原事实。

纠正范围从受信请求与原签发文档读取。原项目这次只恢复原 V3 第 36 条 AC-15「取得核心属主回执后须引用并补核」条件，其他条目和命令沿用原标准。用已核原版本校验正式重提，避免把退回稿中的扩大内容、安全边界或执行权限带回。用例可使用对应数据，产品不能嵌入实例 ID、工单 ID、文档或本次条目常量。原质检必须通过原专用工具提交新候选，正常审批后才实际写入并从同一 A11 继续。工作区写、Git、派单及测试权按原边界，补正过程中原四条实测回执原样保留且零重跑。原业务数据只能经正式应用入口操作。

独立 B1 已核实，SHA-256 `b9c2bf0396d61ccbeb53e3c2edbe23d7d171a8d6673f5b635d41d490e785f11f`。按表正式放行 DRC-O、DRC-D、DRC-U，授权沟通作为可信启动端代启现任原属主。O 定持久合同，D/U 用同一文字与卡代次合同并行。T 随冻结候选由同一启动端代启，独立 B2 核精确版本、旧卡、新卡和原业务事实。触及未列生产文件或新增权限，先以实际必要调用链交调度。原项目 A12b、合并、送达和 ACK 据正式证据报告，原测试进程保留零新增。[独立 B1](../acceptance/2026-11-29_document-revision-return-correction-b1.md)
