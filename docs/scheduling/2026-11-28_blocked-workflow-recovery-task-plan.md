# 原取证卡点恢复调度

2026-11-28 · `fix/blocked-scope-free-reply` · 基线 `99168a58d7787d06a4d5e4d4edb0b07dc2cbc2a1` · T3。客户明确要求从可核的原卡点正式恢复。优先覆盖真实肉鸽的 A11 取证补交失败。保留原业务实例、旧 Dapr 终态、原工单、批准、候选及四条真实执行回执。沟通记录 SHA-256 `36d7fa18e0d964fab85f744dd9c89ed5b217142d847f07acd8ea1f8b04d0cacb`，本轮 B1 SHA-256 `76bbefbad906fd74223f22c40cee955303f7ca9e1343c60ae875278a883417fd`。 [客户确认](../communication/2026-11-28_blocked-workflow-recovery.md) [独立 B1](../acceptance/2026-11-28_blocked-workflow-recovery-b1.md)

## 既有属主与精确写集

维持现任编排、桌面窗口、桌面 UI、测试和独立验收。编排独占业务恢复合同、实际执行身份和所有权准入。桌面窗口负责当前主窗口操作和旧工单实际送达。桌面 UI 负责当前面板与真实状态呈现。测试独立核对真实 Git、Dapr 和 SQLite。精确范围沿现任 Section 1 和原 Path A 团队职责。花括号只指列出的文件。 [原 Path A 团队](2026-11-17_path-a-dapr-team-plan.md) [原报告入口授权](2026-11-28_evidence-report-admission-task-plan.md)

| 节点与属主 | 精确预留 | 依赖与交付 |
| --- | --- | --- |
| BWR-O 编排 | `src/model/durable-workflow.ts`、`src/pipeline/orchestration/durable-workflow.ts`、`src/service/durable-workflow/{public,path-a,rules,effects}.ts`、`src/provider/durable-workflow/ledger.ts` 仅兼容持久值或原事务确需适配时，`test/编排/durable-workflow/{real-worker,definition-ledger,workflow-owned-dispatch,authority-git}.test.ts` 及同目录 `fixture.ts` 按需 | 先冻结真实恢复前检、正式入口、执行身份和恢复后的只报告事实。复用已有 SQLite 持久合同，绑定原工单、候选、审批和送达，引擎重开只有一个新的执行地址。旧执行和业务事实保留可查。 |
| BWR-D 桌面窗口 | `app/{main.ts,preload.cjs}`、`app/desktop/{interface,durable-workflow,durable-workflow-a}.ts`、`app/desktop/session/handback.ts`、`app/desktop/session/fixed-workflow/stage-dispatch.ts`、`app/desktop/durable-workflow-role-text.json`、`test/桌面应用/{durable-workflow,durable-path-a,interface}.test.ts` 按需 | 核实当前主窗口、选中项目、请求中的真实实例及阻塞来源地址，接最小受限 IPC 和正式本人操作。实际新引擎地址承接同一业务工单，仍送原属主。保持报告专用回合限制。 |
| BWR-U 桌面 UI | `app/renderer/src/chat/{DurableWorkflowPanel.tsx,ipc.ts}`、`test/桌面UI/durable-workflow.test.ts` | 沿 D 受信入口在符合条件的原阻塞条目展示「恢复取证报告」，返回实际启动、继续、拒绝或失败状态，同项目主窗口确认。 |
| BWR-T 测试 | `test/测试/durable-workflow/{desktop-path-a.test.ts,fixture.ts}`，`角色卡/测试/docs/change/2026-11-28_blocked-workflow-recovery-evidence.md` 及同名原始证据目录 | B1 后准备原生输入，最终验证等同一候选。 |
| BWR-A 独立验收 | `docs/acceptance/2026-11-28_blocked-workflow-recovery-b1.md`，`docs/acceptance/2026-11-28_blocked-workflow-recovery-b2.md` | 沟通启唯一独立验收。B1 已冻结，B2 按当前提交、树和实物。 |

## 阶段与门禁

调度复算策划 v1 SHA-256 `003c6cfd3dd184b593992920f766171e8f037137204ea0bf4d35196be6d01a4f`。客户已明确同分支实施和沿原责任，独立 B1 已冻结。按表放行 BWR-O 与 BWR-D，授权沟通作为可信启动端代启现任角色。BWR-U 在 D 明确受限请求和投影后接力，BWR-T 以受核候选组合，均授权按表代启。O 与 D 先对齐真实主窗口、当前窗口选择、仓库所有权与执行身份。恢复只可重新使用原业务实例的可核卡点。另开一个独立 Dapr 执行并记录原关联。原 Dapr 记录和项目数据库禁止手工更改。当前存在其他仓库所有者或外来占用时，应用按实际冲突拒绝。补交只处理报告，原四份回执按同候选、原审批、真实运行核验。 [策划 v1](../planning/2026-11-28_blocked-workflow-recovery.md)

检查点与活动指针须同一持久事务，重复请求复用确定性新执行地址。新执行从高于旧终态的 entry 继续原尝试。历史执行的活动缓存、唤醒、调度、终态或异步 outbox 回写不能改变新状态和释放当前 owner。重开须对账真引擎状态后处理。恢复补交的发送键独立，继续保留原取证代次及原执行事实。

验证包含主进程类型检查、原生 Windows Electron/Dapr/SQLite、同候选重启、并发/重复操作、原工单及已知作用。T 比较旧历史、新执行、正式送达及无新增命令和文件写入。沟通拿正式恢复入口从同一个真实肉鸽业务 ID 续跑，独立验收逐项核对实际 A12b、合并和实际收件。只在当前候选 B2 得出符合证据的结论后放行。

## 恢复送达键与主窗口契约补充

经沟通批准，BWR-D 精确增补 `app/desktop/durable-acceptance-workspace.ts:718` 与 `app/desktop/session/lifecycle/send.ts:359`。各处仅在已有 `evidenceHandbackModelKey` 核对调用中传入当前 `handback.recoveryKey` 作为第三参数，用一致的新送达键核对正式恢复的发送与报告。两文件均在桌面窗口原 Section 1 的 `app/desktop/` 内，既有两处守卫继续核对角色、原工单及实际回合。

主窗口恢复请求使用现有实例投影中的规范 `instance.projectId`，预载入口为 `window.desktop.recoverBlockedDurableWorkflow({projectRoot,projectId,instanceId,failureFactKey})`。BWR-U 按原表精确写集补渲染类型及操作，消费可信入口返回的状态。BWR-D 与 BWR-U 此处职责保持原分工。

## 实盘回交后的不重跑护栏

沟通已记录同一恢复范围的实盘偏差，更新后记录 SHA-256 `f7381f0a88a3a2426b69ff44c600033e764ec27570f1d7a77863abbbf2a70033`。在候选 `467f61a2dbb7e92f87c4229947e8e993761e5b5b` 上，原取证角色正式补交并复用事实 126–129，随后取证缺项 143、自由回复 144 和运营送达 145 触发既有运营回合。实际运营工具日志显示重复执行了两条命令，覆盖原四次测试。原取证事实数量仍为四，这两条实际执行另由工具史取证。客户已明确要求原测试不重跑。 [更新的沟通记录](../communication/2026-11-28_blocked-workflow-recovery.md) [实际运营执行](../../release-output/collector-handback/recovery-live-operations.json)

- BWR-O 精确增补 `src/service/durable-workflow/blocked-routing.ts`，只对该正式恢复引出的当期取证缺项绑定只处置标识和实际提示。增补 `src/pipeline/orchestration/run-role.ts` 的既有 `shellOperatorOnly.writeGuard` 装配，宿主的硬拒应先于审批。确需受信类型时沿原表 `src/model/durable-workflow.ts` 的现有回复或 `expected` 合同。测试限既有 `test/编排/durable-workflow/workflow-owned-dispatch.test.ts` 及 `test/编排/shell-operator-only.test.ts` 的对应回归。
- BWR-D 精确增补 `app/desktop/session/lifecycle/open.ts` 和 `app/desktop/session/fixed-workflow/route.ts`，只在原活动项目、受信恢复检查点、当前取证缺项、持久送达键及实际运营角色回合匹配时设置和消费只处置标识。在原工具作用前硬拒执行。已预留的 `app/desktop/{durable-workflow,durable-workflow-a,interface}.ts` 仅实际同链适配。回归限 `test/桌面应用/durable-path-a.test.ts` 的原有定向入口。

同一 T3 范围和独立 B1 继续作为核验依据。调度正式放行原 O/D 本段精确写集，授权沟通作为可信启动端代启。原运营从保留回执核对和按原入口处置，普通运营、其它 scope 和批准保持实际原契约。禁止手工修改真实 SQLite、Dapr 历史或原异常证据。复验必须同时检查取证事实和真实运营工具请求，确认拒绝发生在命令审批与实际执行之前。
