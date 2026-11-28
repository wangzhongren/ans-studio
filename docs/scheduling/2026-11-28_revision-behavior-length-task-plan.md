# A12b 修订草案行为字段长度调度

2026-11-28 · `fix/blocked-scope-free-reply` · 基线 `ba34f6b71d1432f59791ee6956e08ebfda6cd21f` · T3。客户授权按实际超长诊断修复并从同一原修订续跑。原肉鸽质检在已结束的格式重提中两次提交。A12b AC-15 两条 `behavior` 实长 414、303，AC-16 一条为 317，超出现有 256 限值。批准要求与四条真实回执沿原依据核对。沟通 SHA-256 `392a12ed72a345ac1cee219b1d2d920937f5bf4f9b668a7b20066d27f0d3d431`，上轮 B2 SHA-256 `6fbf34f7fdc714ea428ef721fe399a293efeedf0f56aa7ca41d9240595cb9b38`。 [沟通授权](../communication/2026-11-28_revision-behavior-length.md) [上轮 B2](../acceptance/2026-11-28_a11-evidence-disposition-b2.md)

## 现任属主及精确写集

沿用原编排、桌面窗口、测试和独立验收。编排独占格式验证、原修订事实与一次性作用。桌面在现有项目、审核与原角色入口接线。测试使用同一冻结候选。花括号只展开至所列各文件。 [上一轮同链写集](2026-11-28_a11-evidence-disposition-task-plan.md)

| 节点与属主 | 精确写集 | 交付及依赖 |
| --- | --- | --- |
| RBL-O 编排 | `src/service/durable-workflow/{blocked-routing,document-revision,effects}.ts`，`src/service/durable-workflow/{public,path-a}.ts`、`src/model/durable-workflow.ts`、`src/provider/durable-workflow/ledger.ts` 仅原投影、可信诊断与兼容持久合同实际需要时，`test/编排/durable-workflow/{blocked-routing,document-revision,workflow-owned-dispatch}.test.ts` 及同目录 `fixture.ts` 按需 | 逐条返回超限项的编号、字段位置、现长和上限。依据原真实超长草案、原验证诊断、原已结算发送与同名属主任命，授权同一修订额外一次只改格式的实际重提。独立稳定键与既有通用重提彼此区分。缺受信证据、已获候选、仍有活动、ACK 不明、项目不符或已实际处理时保留卡因。 |
| RBL-D 桌面窗口 | `app/desktop/session/fixed-workflow/{stage-dispatch,route}.ts`、`app/desktop/{durable-workflow-a,durable-document-revision}.ts`、`app/desktop/durable-workflow-role-text.json`、`test/桌面应用/durable-path-a.test.ts` | 接 O 当前验证与原任务可信入口。向原质检明确实际失败项、长度和专门提交要求，保留真实新回合与原审批。表内文件按必要触点使用，现有无执行和项目写权限沿正式原修订。 |
| RBL-R 运行时核心，条件预留 | `src/provider/runtime/session-store.ts`，既有 `test/runtime-core/session-store.test.ts` 仅需要受限读取验证时 | 优先用已受信 ANS replay。若实际旧提交信息只存在原 Claude transcript，由该现任属主仅提供最小只读取证。真实项目、角色、运行时、原生会话、旧回合、旧 `submit_document_revision` 的拒绝结果、时间、修订及专用文件路径全部匹配时，才可由 D 已预留的 route 消费有界事实。其它调用和原源材料按现有保护。需额外跨层入口另交调度。 |
| RBL-T 测试 | `test/测试/durable-workflow/{desktop-path-a.test.ts,fixture.ts}` | 同候选核 256 边界、所有超长项、异常拒绝、同修订重启和重放、原回执和原批准，原生对照。 |
| RBL-A 独立验收 | `docs/acceptance/2026-11-28_revision-behavior-length-b1.md`、`docs/acceptance/2026-11-28_revision-behavior-length-b2.md` | 沟通启动唯一验收。B1 先于代码，B2 匹配冻结提交、树和实际回执。 |

## 阶段与门禁

独立 B1 已冻结，调度复算 SHA-256 `d4554cf43d51cac47e8aec8c64331ca0537b5aa52d1b753ed32a663497f57355`。正式放行 RBL-O/D，授权沟通作为可信启动端按表代启现任角色。O 先交真实诊断和稳定重提地址，D 与 O 联合核对实际原回合，R 仅在确有可信读取缺口时按表代启，T 按冻结候选代启组合。限制是已结算且已停止的原通用重提、同工单真实超长草案和可复算诊断同时成立。旧实际回合仍活时先保留其归属，不产生第二送达。遗留账本无草案时只核旧实际受信工具拒绝及当前无候选，测试诊断文件和硬编码验收项不能授权业务重提。新拒收可沿正式接口存最小诊断和用于格式对比的草案原件。恢复只让原属主修正正文格式并用正式工具提交候选，继续核具体标准、签发文件字节与原批准。若新提交改动要求，沿原正式修订审批处理。若一次额外重提再次失败，保留事实及原因，由原流程处置。 [独立 B1](../acceptance/2026-11-28_revision-behavior-length-b1.md)

同一原肉鸽以实际主窗口和原权限恢复，保留原四次执行、原候选、批准、原报告与每次投递。禁止重跑已验证测试或手改原 SQLite、Git 和签发材料。验证同一实例的有效候选、正式审批、A12b、实际 Git 与送达，未达步骤按事实报告。复跑编排、桌面定向、类型检查、独立原生对照与同候选实际送达。

## 遗留拒收证据只读入口增补

原 ANS replay 对正文的脱敏造成实际证据缺口。经沟通确认，激活 RBL-R 原条件只读取证，保持 `src/provider/runtime/session-store.ts` 只读原 Claude 会话的既有范围。精确增补运行时核心 Section 1 的 `src/service/runtime/session.ts`，仅将已核归属的有界证据通过一个 Service 只读接口交上层；精确增补编排 Section 1 的 `src/pipeline/orchestration/run-role.ts`，由现任编排新增一处对应的只读公开透传。桌面只从此 Pipeline 入口读可信结果，沿原表 `route.ts` 对当期同一修订做绑定。实际产品数据源只接受同物理项目、角色、指派、原生会话、旧回合、真实专用工具拒绝及同修订的有界原件，沿原运行时和文件保护。授权沟通按此前角色分工代启 RBL-R 及原编排补项，精确接口同候选组合验证。
