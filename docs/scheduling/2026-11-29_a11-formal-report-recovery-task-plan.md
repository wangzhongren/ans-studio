# A11 已送达取证回交恢复调度

2026-11-29 · `fix/blocked-scope-free-reply` · 基线 `a27d8e6ab649eb039904d1c0818b3d9ed4b5fac6` · T3。客户明确批准同分支增加当前主窗口的正式报告恢复，沿用原角色与审批。涉及持久化送达与有权限的实际角色回合。沟通记录 SHA-256 `8e4f3b54bdc7d75200d607e53da782b25454c8401f01c6b04c2652549d223b88`。独立 B1 SHA-256 `1fd8ad76af5005a04d4bcc56d02fb9c52c69fca4043949678ffa8afdaf2bc406`。[客户确认](../communication/2026-11-29_a11-formal-report-recovery.md) [独立 B1](../acceptance/2026-11-29_a11-formal-report-recovery-b1.md)

## 现任角色写域

沿用原 Path A 与取证补交的 Section 1 编排、桌面窗口、测试、独立验收。花括号只列明确文件。其余生产源、运行时、渲染与发布域保持原工作单边界。[Path A 属主](2026-11-17_path-a-dapr-team-plan.md) [取证补交边界](2026-11-28_evidence-collection-handback-task-plan.md)

| 工单与原属主 | 精确写集 | 交付 |
| --- | --- | --- |
| AFR-O 编排 | `src/model/durable-workflow.ts`、`src/service/durable-workflow/{path-a,effects,public}.ts`。仅现有处置投影复用需要时用 `src/service/durable-workflow/blocked-routing.ts`，仅桌面正式入口需要时用 `src/pipeline/orchestration/durable-workflow.ts`。既有 `test/编排/durable-workflow/{workflow-owned-dispatch,blocked-routing}.test.ts`。 | 先定持久资格、一次性送达键及回执合同。应用从当前实例账本核 A11 入口与轮次、原工单、实际已结算成功送达、原属主、候选、签发标准与执行依据。旧回合结束且确实未取得正式报告才允许恢复。已有唯一有效旧报告优先走常规摄取。有旧回合活跃、未知、矛盾、漂移或已耗尽恢复时返回具体原因。重复和并发请求复用同一恢复派送状态。 |
| AFR-D 桌面窗口 | `app/desktop/session/handback.ts`、`app/desktop/{durable-workflow-a,durable-blocked-routing}.ts`、`app/desktop/session/fixed-workflow/{route,stage-dispatch}.ts`、`app/desktop/session/lifecycle/{open,send}.ts`。仅现有受信主窗口入口接线所需 `app/desktop/interface.ts`，仅当提示需同步时 `app/desktop/durable-workflow-role-text.json`。既有 `test/桌面应用/durable-path-a.test.ts`，仅现有入口覆盖需要时 `test/桌面应用/decision-service.test.ts`。 | 接当前项目明确操作与确认，复用现有报告专用固定工作流、送达、正式回交及应用守卫。使用实际回合绑定与正式回执，接通旧工单的唯一新回合。受信派送传递经批准的补交理由及缺项给原取证角色。有效报告登记以后，经现有受信入口把客户已批准的 AC-15 恢复意图交实际原运营，沿原质检及审批链办。 |
| AFR-T 测试 | 既有 `test/测试/durable-workflow/desktop-path-a.test.ts`，仅原生装配需要时同目录 `fixture.ts`。原始证据按同冻结候选归集。 | 核隔离及原实例路径，记录实际工具拒绝、派送、回交、重启、冲突、原四次真实回执与实际流程后续。 |

## 运行边界与放行

沿用同实例同原工单。保留原成功送达、旧实际回合、已应用的历史恢复、候选、标准和原执行事实。恢复派送须有独立稳定键，核当前项目、同工单和同原角色，且只认该恢复派送的实际回合与正式报告。旧回合的迟到回交按原回合核对。正式接受及其 ACK 只登记一次，重启与并发不得多送。项目数据和授权理由从当前受信入口取得，生产路径不嵌入原项目的实例、工单、文件与候选常量。

补交只持有正式报告能力。命令、后台执行、工作区写入、Git、派工在执行前拒绝。保留事实 126–129 的键、摘要、退出码与适用范围，零新执行与回执。缺项或错误形式由正式入口按实返回。禁止通过通用重派、手改 SQLite/Dapr、伪造送达或回交来推进。已现存且有效的报告走现行正规入口。

独立 B1 已先于代码冻结。按上述范围正式放行 AFR-O、AFR-D，授权沟通作为可信启动端代启现任原属主。O 先冻结持久接口和恢复事实，D 可先并行实现主窗口入口及回合守卫，再按 O 接口集成。候选就绪后由同一启动端按表代启 AFR-T。触及额外文件或权限时先按实际调用链回调度。独立 B2 按确切冻结版本核定结果。[独立 B1](../acceptance/2026-11-29_a11-formal-report-recovery-b1.md)

## 验证与原实例交付

O、D 运行各自既有定向测试、项目类型检查和差异检查。T 用真实 Electron/Dapr、SQLite、Git、模型送达和正式回交核 B1 F1–F3，覆盖并发、两侧重启、迟到、旧报告优先、候选/标准漂移、项目与属主错配、越权工具及无新测试过程。原项目仅在冻结版本和原授权内操作，独立验收复核进展。

正式报告有效后，原运营从同一 A11 启动 V4 正式修订，原质检仅恢复 V3 第 36 条 AC-15「取得核心属主回执后须引用并补核」条件，保留先前版本与审批历史。正式批准后才进入独立 A12b。合并、验收归档、送达和应用 ACK 据实际独立事实登记。若仍有卡点，给出停留节点、确切原因及证据，留待正式处置。[原 AC-15 客户授权](../communication/2026-11-29_rogue-ac15-formal-restoration.md) [上轮实盘独立证据](../acceptance/2026-11-29_rogue-ac15-formal-restoration-b2.md)
