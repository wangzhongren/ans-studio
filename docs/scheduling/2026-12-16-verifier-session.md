# 独立验收连续会话和原单续验 · 指派 V1.0

2026-12-16 · 变更 T3 · **闸门 2 待客户确认，未派发。** [沟通记录](../communication/2026-12-16-verifier-session.md)已确认意图和[方案 P1.1](../planning/2026-12-16-verifier-session.md)（SHA-256 前 12 位 `CCFEB0AB5A0A`），[复核](../planning/2026-12-16_review_verifier-session.md)三项已处理，无选装。沿用 `e20aa9dc` 上所有现有本地改动及未跟踪文件，特别是已接入的项目直接决策、联合验收、按需取证和设置窗。

## 五维判断与边界增量

1. **职责、工作量。** 复用八个常规角色和一个按需角色。主要工作分布在运行时及三端传输、编排与回执、桌面直交。桌面按证明、取件、主机分三个排他节点，只有主机收口。测试负责组合实测，装配负责 Windows 包。各方工时待评估，未预留真实实例。
2. **文件覆盖。** 下表按各角色 `角色卡/<角色>/boundary.md` 第 1 节核过。仅有两处现存文件未列入任何角色，三个已列文件的用途不足。拟按下列清单补齐，无目录增权。
   - [编排](../../角色卡/编排/boundary.md) 增列 `src/pipeline/orchestration/direct-delivery.ts`，仅限直交验收的 Pipeline 公开操作和 Service 交接。现有 `run-role.ts` 只覆盖会话入口。
   - [桌面窗口](../../角色卡/桌面窗口/boundary.md) 增列 `src/service/direct-delivery/job-state.ts`，仅限正式报告摘要、v2 识别及旧摘要兼容。原 `src/model/direct-delivery.ts` 扩至 v2 进度、依据、报告与续验类型，原 `src/service/direct-delivery/public.ts` 扩至验收进度、重放、续验及写回校验，原 `src/service/direct-delivery/reports.ts` 扩至普通与联合逐项证明、回执派生、结果与复用校验。上述用途只覆盖 P1.1。
   - 客户确认后人事仅同步这两角色各自的 `role-card.md`、`boundary.md`、`boundary.yaml`、`changelog.md`。不改其他角色，不增账本、权限配置或游戏文件写权。
3. **契约。** 运行时核心唯一维护三端中立工具声明与会话传输契约，编排唯一维护 Pipeline 和审批入口，桌面窗口唯一维护直交数据、判定和摘要。先对齐 P1.1 的事件、结果、交付确认和重放标识。保留分层，适配器不接触桌面与账本，禁用通用工具旁路。
4. **证据独立。** 跨权限、正式报告与写回，按 T3 完整回归。原空工具、逐轮会话、普通回执、旧卡与写回的相关证据失效。开发自测、测试实测、内置独立验收分开。沟通启动唯一验收，实施前写 B1，按当前组合候选及实绩判 B2。
5. **协调成本。** 全交桌面会重复三端职责且越界。方案已明确架构，原属主能接手，未发现需另设长期岗位或合并角色的职责。保留现有分工，仅调两处边界。四个并发槽含沟通和统筹，至多两名工作者同时执行，同一写集串行交接，其他管理角色占槽时减少并发。

## 任务节点与排他写集

下表仅限本变更按需写。括号内为指派前第 1 节所在文件 SHA-256 前 12 位。花括号表示逐一展开。桌面节点的 `D/` 指 `app/desktop/`，`T/` 指 `test/桌面应用/`。每个执行角色另限自身 `角色卡/<角色>/docs/change/2026-12-16-verifier-session.md`、`memo.md`，开发角色按需同步自己的 `api-spec.md`、`feature-map.md`、`docs/feature/direct-role-capabilities.md`，桌面文档独归 H。证据按节点各用 `release-output/verifier-session-1216-check/<节点>/`，仅存隔离测试输出与脱敏记录。

| 节点与属主 | 写集 | 交付与核对 |
| --- | --- | --- |
| R 运行时核心（082BEDE491D5） | `src/model/runtime.ts`、`src/service/runtime/session.ts`、`src/provider/runtime/{tools,schema}.ts`、`src/common/runtime-core/{verifier-session,tool-display}.ts`、`test/runtime-core/{direct-delivery-roles,verifier-session}.test.ts` | 三端专用工具装配、会话应答、交付事实、取消与默认拒绝。未绑定 snapshot 仍无工具。 |
| P 编排（4C03A1B31D20） | `src/pipeline/orchestration/{run-role,direct-delivery}.ts`、`src/common/编排/{shell-approval-context,direct-test-discovery}.ts`、`test/编排/{shell-approval-context,direct-role-capabilities,direct-delivery-midrun,verifier-session}.test.ts` | 绑定治理会话、交接与公开操作，显式脚本及确定性发现的审批和实际运行对应，保留严格审计。 |
| A1 Pi适配器（79AEED3E352A） | `src/provider/pi/{session,tools}.ts`、`src/common/pi-adapter/{real-adapter,native-session,tool-compat,server-tools}.ts`、`test/pi-adapter/{verifier-session,tool-call-events,tools}.test.ts` | Pi 工具清单、调用号、同会话传输和交付确认，验证中断与原生能力隔离。 |
| A2 Codex适配器（5FD7562B3645） | `src/provider/codex/session.ts`、`src/common/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{verifier-session,chat-transport,session}.test.ts` | 分别核对现有动态工具及 Chat 传输、拒绝和中断。 |
| A3 Claude适配器（1D9B9668D57E） | `src/provider/claude/session.ts`、`src/common/claude-adapter/{schema,lifecycle}.ts`、`test/claude-adapter/{verifier-session,session}.test.ts` | MCP 工具和真实结果关联、空正文、中断、原生工具关闭。 |
| V 桌面窗口（29DFCB1749CE） | `src/model/direct-delivery.ts`、`src/service/direct-delivery/{public,reports,job-state}.ts`、`T/acceptance-evidence.test.ts` | 唯一直交 Model 和 Service 写者。普通、联合、旧回执推导、逐项裁决和复用、续验资格、原子结算、摘要与跨项目校验。 |
| F 桌面窗口 | `D/direct-delivery-{files,file-store,explore-evidence,explore-evidence-pages,verification,joint-flow,joint-proof,joint-proof-data,joint-source,joint-source-workspace,session-evidence,session-receipts}.ts`、`D/direct-delivery-joint-flow.json`、`T/acceptance-dispatch.test.ts` | 冻结目录和读回、受限查证、待用与已交付引文、分通道原始回执重核、联合实物与调用核对。 |
| H 桌面窗口 | `D/direct-delivery.ts`、`D/direct-delivery-{roles,explore-host,recovery,repair,failure,mcp,worker-workspace,change,file-publish,session,session-recovery}.ts`、`D/direct-delivery-{explore-host,recovery-text,decision-text,session}.json`、`D/{interface,shared-contract,external-ai-task-view}.ts`、`T/{direct-delivery,pending-card-restart,interface,multi-runtime}.test.ts` | 主机会话与唯一组合接线、保存后答复、预算、异常、总结、一次续验、补证合并、MCP 读卡及提交、恢复和写回预检。 |
| G shared-code（E1B2F739EA38，按需） | 仅 `test/项目管理/shared/i18n-guard-protocol.ts` | 仅在已登记协议字面量确有改动时逐句复核来源、用途与摘要，守卫断言和范围不减。 |
| Q 测试（9A2EBA3FC842） | `test/测试/verifier-session.test.ts`、`test/测试/verifier-session-{replay,mcp}.mjs` | 实施前只读对照、隔离原卡复演、跨角色回归、旧端反向加载、正式 MCP 客户端校验及四单实测取证。 |
| W 装配（9FDD595795A1） | 仅构建生成物 `app/renderer/dist/` 和本地独立包 `release-output/verifier-session-1216-win/`，原构建脚本和配置只读 | Windows 解包版、版本与运行文件摘要、隔离启动冒烟、正式切换前核对运行版本。保留旧包，禁止发布。 |

## 顺序和放行

1. 闸门 2 由沟通记录，复核客户实施指令、人事落卡、同版 B1、无在途冲突后逐项授权预留。项目未见 `.ans/project.json`，按[本项目法案](../../角色卡/项目管理/docs/project-rules.md)和[上轮记录](2026-12-16-mcp-direct-decisions.md)核对实卡，不伪造机器任务。调边界后执行只读 preflight-role，记录结果和新版本。
2. **准备。** Q 先按 P1.1 只读核四单冻结清单、候选、批准命令与执行回执，逐组列可证和缺口，留旧端隔离对照。沟通报告四单旧回执 workItemId 均空，Q 与 V 须核实原 worker.itemId、角色、轮次、作业绑定与审批执行链，覆盖错绑拒绝，不回填。R、三适配器分别核清三端声明与交付能力，相关属主先对齐接口和变更说明。准备阶段禁动真实卡。若证明标准、产品权限或契约需变化，暂停对应节点交沟通重开相应确认。
3. **实施。** R 与 V 对齐两份 Model 后各自交契约，P 消费 R、V，A1–A3 消费 R，F 消费 V、P，H 在各接口对齐后接线。G 仅在桌面文案稳定后触发。各自先跑 `node --test` 对应套件，再交实际环境、命令、文件 SHA-256、原始日志和未测项。返工回原属主，变动后重测受影响调用方。
4. **组合。** Q 按 S1–S3 复演四组、重复与中断、旧版及删损反例，执行 `npm.cmd run typecheck`、渲染类型检查、全量适用回归、分层与差异检查。区分适配器夹具和真实模型。W 在最终组合树执行 `npm.cmd run build:renderer` 与本地 electron-builder `--win --dir --publish never`，另定上表输出路径，进程与账本隔离。统筹交 P1.1、B1、T3、节点、变更路径、候选及包摘要和证据给独立验收，软件与实测分列。
5. **实测。** 先在隔离副本走通正式链路，核对软件验证结论及包版本，沟通衔接正式实例，Q 复用可决策的正式 MCP 客户端或用上述测试客户端连接原项目已授权入口。仅在正式许可内运行，凭据留在本机运行期，不进命令参数、日志、文档或代理消息。先用 `ans_list_projects`、`ans_get_task_status`、`ans_get_task_result` 核验 MistBell-1216 的 A/B/C/D 原单、尝试、候选、回执和待决卡。只对满足 P1.1 的原卡，用准确的项目、工单、审批、决策摘要和当前 retry 选项调用 `ans_decide_task`，每卡至多一次。响应不明先只读查证，禁止盲重发。失配、缺权、命令待批或需人工说明则停对应卡。禁止代批、开新单、直接写账或改游戏文件。只允许产品原有批准和写回链路产生真实交付。逐组交完整 S4 轨迹、结果和阻塞，独立验收核对后由沟通分列自动送达、需决策、未通过。
