# A11 取证缺项处置调度

2026-11-28 · `fix/blocked-scope-free-reply` · 基线 `434c274f051e4ed100b897a42d2d8c6eb97adbc0` · T3。客户要求恢复既有缺项分流。原肉鸽 A11 entry 14、attempt 2 的事实 143 仅显示等待或停止，事实 144 与 145 的自由回复已经真实送达。原四条执行仍以 126–129 为准。缺签发文件由具有既有路径授权的原属主补齐。确需变更签发标准或交付范围时，经已有本人或委托决定和原文件批准。沟通 SHA-256 `df80c777f63d12fb11d3731d9daf3ae4eb8e15a0b811af8e88ee3b6672bc6a41`，上轮 B2 SHA-256 `fdbcfbb90854700326691266b15ecfd34015a27776de5819408756ed351aa136`。 [客户确认](../communication/2026-11-28_a11-evidence-disposition.md) [上轮 B2](../acceptance/2026-11-28_blocked-workflow-recovery-b2.md)

已核实际入口 `#evidenceBlockerActions`。原证据路线需要当前缺项一次性全部消失，调整路线又要求每条未解缺项均有候选内已存在文件，混合缺项因整组选项失败只剩等待或停止。本轮逐类核定可执行动作。当期卡可以换代，保持已保存原回复、原决定、真实回交、原执行及原权限，分别标示仍不可满足的条目和原因。

## 原属主与精确写集

复用现任编排、桌面窗口、测试及独立验收。编排独占缺项归属、实际行动合同、候选、审批与状态机。桌面仅在已有卡和派发接线无法直接表达时参与。测试独立核对真候选与审批。精确范围沿现任 Section 1 与 Path A 既有授权。花括号仅列名文件。 [Path A 原属主](2026-11-17_path-a-dapr-team-plan.md) [最近原恢复写集](2026-11-28_blocked-workflow-recovery-task-plan.md)

| 节点与属主 | 精确写集 | 交付条件 |
| --- | --- | --- |
| EVD-O 编排 | `src/service/durable-workflow/{blocked-routing,public,path-a,rules,effects}.ts`、`src/model/durable-workflow.ts` 仅既有结构不足时、`test/编排/durable-workflow/{blocked-routing,workflow-owned-dispatch}.test.ts` 及同目录 `fixture.ts` 按需 | 优先复用原授权工作项、证据路线、正式决定及原材料修订。把真实文件缺项、合法原回执及范围或标准变更拆成各自可执行路由，保留未满足条目和原事实。当前卡前置核验、动态刷新、真正的作用和后续业务判据沿原合同。 |
| EVD-D 桌面窗口，条件预留 | `app/desktop/{durable-blocked-routing,durable-workflow-a,customer-input}.ts`、`app/desktop/session/fixed-workflow/stage-dispatch.ts`、`app/desktop/durable-workflow-role-text.json`、`test/桌面应用/{durable-path-a,decision-service}.test.ts` 按需 | 仅 O 证明现有选项接线无法表达合法动作时，接既有应用卡、真实客户或委托决定、属主派送和原审批。保持回复只处置、禁止重跑的守卫。 |
| EVD-T 测试 | `test/测试/durable-workflow/{desktop-path-a.test.ts,fixture.ts}` | 同候选核混合缺项、已回复卡换代、唯一合法动作、证据质量、不合时原处置与正式独立审批。 |
| EVD-A 独立验收 | `docs/acceptance/2026-11-28_a11-evidence-disposition-b1.md`、`docs/acceptance/2026-11-28_a11-evidence-disposition-b2.md` | 沟通启动唯一独立验收。B1 先于实施，B2 按冻结实际候选。 |

## 派发与证据

独立 B1 已冻结，调度复算 SHA-256 `d4b0ba8c384b0e1332eb0e9160a7d4bc1aeca97f84070e45931fc81d90d6e419`。按客户确认范围正式放行 EVD-O，授权沟通作为可信启动端代启现任编排。O 先交可执行动作和现有门的适配，只有确认需要原桌面接线时才按表代启 EVD-D。EVD-T 在候选就绪后按表代启。新卡只开放有具体属主、可核前置及正式实际入口的动作，更新代次时已回复的历史不作废或重投。AC-16 核持久候选及获准属主。AC-13/15 的原四份回执只引用可核到的原行为与执行依据，既有签发不足必须明确，申请调整走真实批准。禁止重跑原已存在的测试及手改原项目 SQLite、签发标准或 Git。验收按实际原工单、已批准路径、原回执及原审批，分别报告原肉鸽与原生对照实际到达结果。 [独立 B1](../acceptance/2026-11-28_a11-evidence-disposition-b1.md)

## 正式修订派送护栏

原实盘 AC-16 对应候选索引涉及忽略路径，原实现写域与非 Git 取证工单均未授该路径提交权限。当前可执行动作沿原 `compromise` 和正式修订入口先评估来源与批准范围。没有已存在候选文件的情况保留真实异常及待核依据，开启修订申请本身不能替代候选证据或批准扩权。原用过的自由回复留史，由既有换代入口呈现当期可用动作。

BWR 既有桌面职责与本轮签发审批相交，现按已确认禁重跑范围正式放行 EVD-D 的以下精确增补。

- `app/desktop/session/fixed-workflow/route.ts::prepareDurablePrompt` 及同文件既有修订任务登记，只为当前 `reviewOnly` 和已决定 `compromise` 相匹配的真实原运营及 A12a 质检修订任务派生可信禁执行标记。标记随实际当期任务和送达来源登记。
- `app/desktop/session/lifecycle/open.ts` 原 `shellOperatorOnly` 守卫装配，仅把同一已核标记路径传到相应质检会话，复用现有审批前硬拒闭包。正式 `submit_document_revision` 的文件写权、属主、候选摘要和原批准继续由其专门入口核验。
- 已预留的 `app/desktop/durable-blocked-routing.ts`、`app/desktop/durable-workflow-role-text.json`、`app/desktop/session/fixed-workflow/stage-dispatch.ts` 和 `test/桌面应用/durable-path-a.test.ts`，限于现有卡提示、原处置发送和两类实际回合的定向验证。

两处生产增补均属原桌面窗口 Section 1。查实际禁执行、原修订提交、普通审核或复测的对照及旧工单回执。授权沟通按表代启 T，同候选和同 P1 范围的独立 B1 约束继续适用。

## 实盘正式修订的格式反馈与一次重提

沟通记录更新 SHA-256 `1da9c4280bdb17ed0ce8c466de637f7511dbd48aa6748c350d77775c866956fc`。第 3 代卡已按正式修订派给原质检。原质检实际提交六次候选，A11 的 AC-1、AC-12 与 AC-16 带入只适用 A12b 的 `paths`，`validateCriteriaRevision` 仅回通用拒绝。把实际诊断和同一审批下的格式重提一并纳入当前原修订链。 [沟通更新](../communication/2026-11-28_a11-evidence-disposition.md)

- EVD-O 精确增补 `src/service/durable-workflow/document-revision.ts`，并在已预留的 `src/service/durable-workflow/{blocked-routing,effects}.ts` 接实际必要的诊断、作用键和准入。返回涉及的验收项及阶段、具体字段和合法格式，不降低标准或同意候选。回归用已预留的原编排定向，以及 `test/编排/durable-workflow/document-revision.test.ts` 的现有正式修订入口。
- EVD-D 在已批准的 `app/desktop/session/fixed-workflow/{stage-dispatch,route}.ts`、`app/desktop/session/lifecycle/open.ts`、`app/desktop/durable-workflow-a.ts` 及 `app/desktop/durable-workflow-role-text.json` 适配真实送达与反馈，视精确结算需要增补 `app/desktop/session/handback.ts`，仅核当期专门修订回合。桌面定向沿原写集。

只对当前 `reviewOnly` 的同一正式修订和原属主开放一次格式重提。旧送达已成功、未有已接受的草案候选、原回合已停且当前卡仍批准该原修订时，方可由稳定的新键产生一次实际送达。旧回合和旧作用保留；回执不明、活跃回合、已有候选、已换代或已用过重提时保留实际原因。沿原标准、Git、执行审批和修订批准，禁止重跑已完成测试。调度正式放行原 O/D 精确补项，授权沟通代启；独立 B2 暂停至最终同候选核证。

### 旧已中止修订回合的入口兼容

原质检旧回合以正式 Stop 结束，回合 `e083` 的结果为 `aborted`。原回交把同一 `reviewOnly` 修订记为 `blocked`，理由为「修订回合已经结束，尚未通过专用入口提交候选。」，当时没有候选或审批。EVD-D 精确增补 `app/desktop/durable-document-revision.ts::isDocumentRevisionTurn` 一处。仅认可已经由当期可信链验证的原 `reviewOnly`、原属主和原任务，且原因恰为上述遗留的无候选阻塞，使工具装配与实际专用提交在同一受限重提中使用一致判断。已批编排补项仍严格核旧事实和真实送达 ACK。其它终态、拒绝或不确定结果均使用原入口。该兼容保留原批准、历史和一次性重提键。现放行原桌面属主按此精确增补。
