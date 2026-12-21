# 新工单按项审查证据包 · 指派 E1.0

[沟通记录](../communication/2026-12-21-evidence-review.md)已确认[变更方案 P1.1](../planning/2026-12-21-evidence-review.md)（SHA-256 前 12 位 `407A523EF459`）并下达开发指令。**闸门 2 待客户确认，尚未预留、派工或实施。** 以 `1fe3ffa5` 和当前工作树为基线，保留 D 组全部未提交改动、旧单和实绩。上次签收 129 页仍未验 19 项，原续验到此停止。此次改变新单契约，原指派、原单操作许可和旧验收结论不沿用。

## 五维判断与边界增量

1. **责任及工作量。** 复用[连续会话](2026-12-16-verifier-session.md)和[编号纠正](2026-12-21-verifier-id.md)原属主。运行时接入组负责传输，编排负责公开入口，桌面窗口负责直交，测试负责隔离联调。工作集中在直交模型与服务、会话、重放和端到端证据。桌面分排他节点，按需串行，工时待评估。
2. **归属。决定改边界。** 仅两角色五个已登记文件补充本方案用途，逐项见下。既有授权保留，不新增文件或目录权限。客户确认后人事只同步两角色各自的 `角色卡/<角色>/{role-card.md,boundary.md,boundary.yaml,changelog.md}`，核对同步与唯一归属。其余写集已由第 1 节覆盖。
3. **契约。** R 唯一维护运行时事件和工具契约，V 唯一维护直交模型、业务校验和发布摘要，P 负责公开交接。三端不判业务，桌面经 Pipeline 调 Service，沿用原 Provider 账本。仅新普通、联合直交单启用 v3。旧项目新单可用，旧单含后续补充、恢复和待写回保持原版。
4. **证据独立性。** 跨模型、公开接口、审批和交付，定 T3。受影响旧证据仅作兼容对照。属主自测、Q 组合实测、沟通启动的独立验收 B1/B2 分离。
5. **协调成本。** 三端观察点不同，不能由主机代证。无独立新增职责或重复归属，无需新增、合并或拆分角色。沿用现有技术审核，协议守卫仅按需触发。不制包、不替换客户端，不派装配。四槽含沟通和统筹，最多两个工作上下文并行，其他管理角色占槽时相应减少。

|原属主|唯一文件|仅追加 P1.1 证据包 v3 用途|
|---|---|---|
|[编排](../../角色卡/编排/boundary.md)|`src/pipeline/orchestration/direct-delivery.ts`|Worker 回交、逐项核证、进度与结算的 Pipeline 公开操作及 Service 交接|
|[桌面窗口](../../角色卡/桌面窗口/boundary.md)|`src/model/direct-delivery.ts`|工单和作业版本、定位、包引用与签收、逐项判断、进度预算、停因、重试和报告类型|
|桌面窗口|`src/service/direct-delivery/public.ts`|新单定版、回交与核证公开操作、进度与重放、卡片和决定校验、受限重试原子入队、结算与写回校验|
|桌面窗口|`src/service/direct-delivery/reports.ts`|Worker 定位解析与归属、普通和联合逐项证明与回执匹配、引用和结果校验、复用与汇总|
|桌面窗口|`src/service/direct-delivery/job-state.ts`|作业版本绑定、进度和报告互核、发布摘要、旧版兼容与拒绝降级|

## 第 1 节覆盖与排他写集

下表为按需写入上限。括号内为指派前各自 `角色卡/<角色>/boundary.md` 的 SHA-256 前 12 位。花括号逐项展开，D/ 表示 `app/desktop/`，T/ 表示 `test/桌面应用/`。节点分工不改变角色身份。

|节点与原属主|写集|交证重点|
|---|---|---|
|R 运行时核心 082BEDE491D5|`src/model/runtime.ts`、`src/service/runtime/session.ts`、`src/provider/runtime/{tools,schema}.ts`、`src/common/runtime-core/{verifier-session,tool-display}.ts`、`test/runtime-core/{direct-delivery-roles,verifier-session}.test.ts`|版本隔离、专用工具、签收与逐次拒绝事件、调用顺序及取消。无绑定不得开工具。|
|P 编排 0FBB81D12FCE|`src/pipeline/orchestration/{run-role,direct-delivery}.ts`、`test/编排/{direct-delivery-ledger,direct-delivery-midrun,direct-role-capabilities,verifier-session}.test.ts`|会话绑定和公开交接，核审批执行链、旧单与修订隔离。|
|A1 Pi适配器 79AEED3E352A|`src/provider/pi/{session,tools}.ts`、`src/common/pi-adapter/{real-adapter,native-session,tool-compat,server-tools}.ts`、`test/pi-adapter/{verifier-session,tool-call-events,tools}.test.ts`|Pi 实际消息、模型响应、工具结果与拒绝关联。|
|A2 Codex适配器 5FD7562B3645|`src/provider/codex/session.ts`、`src/common/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{verifier-session,chat-transport,session}.test.ts`|动态工具及 Chat 两条通路分别核对交付与拒绝。|
|A3 Claude适配器 1D9B9668D57E|`src/provider/claude/session.ts`、`src/common/claude-adapter/{schema,lifecycle}.ts`、`test/claude-adapter/{verifier-session,session}.test.ts`|Claude SDK 消息与 MCP 调用、返回、拒绝及中断。|
|V 桌面窗口 37B6535EEB0B|上表桌面窗口四文件及 `T/acceptance-evidence.test.ts`|定版、解析、证明有效性、原子校验、旧版和防降级。|
|F 桌面窗口|`D/direct-delivery-{files,file-store,explore-evidence,explore-evidence-pages,verification,joint-flow,joint-proof,joint-proof-data,joint-source,joint-source-workspace,session-evidence,session-receipts,evidence-package}.ts`、`D/direct-delivery-joint-flow.json`、`T/acceptance-dispatch.test.ts`|按授权从冻结原件构包、限项补查、引文激活与重放、联合实物核对。|
|S 桌面窗口|`D/direct-delivery-{roles,session,session-recovery,explore-host,session-review}.ts`、`D/direct-delivery-{session,explore-host}.json`、`T/multi-runtime.test.ts`|首问直送、签收、先存后答、计数与期限、换会话、恢复和中断。|
|H 桌面窗口|`D/direct-delivery.ts`、`D/direct-delivery-{recovery,repair,failure,mcp,worker-workspace,change,file-publish}.ts`、`D/direct-delivery-{recovery-text,decision-text}.json`、`D/{interface,shared-contract,external-ai-task-view}.ts`、`T/{direct-delivery,pending-card-restart,interface}.test.ts`|唯一主机接线，Worker、补证与返工、桌面及 MCP 卡、重试接管、交付和写回前复核。|
|Q 测试 9A2EBA3FC842|`test/测试/{verifier-session,evidence-review}.test.ts`、`test/测试/{verifier-session-replay,evidence-review-replay}.mjs`|独立隔离样本、实际模块联调、三端传输与回归，保留旧版反例。|
|G shared-code E1B2F739EA38，按需|仅 `test/项目管理/shared/i18n-guard-protocol.ts`|仅已登记协议字面量实际变化时逐句核对来源和用途，保持守卫强度。|
|M 项目管理 A826205B587B|只读，写集为空|项目协调组沿用技术审核职责，集中核对实现提案、所有者反馈与分层，不介入实现或验收。|

开发与测试节点另限各自 `角色卡/<角色>/docs/change/2026-12-21-evidence-review.md`、`memo.md`，开发按需同步自身 `api-spec.md`、`feature-map.md`、`docs/feature/direct-role-capabilities.md`。桌面由 H 统一写文档，其余节点交反馈。G 属角色模块维护组。各节点脱敏验证输出分存 `release-output/evidence-review-1221-check/<节点>/`，仅用隔离临时工作区、独立配置和测试账本。不得接触实际项目、原单、真实决定、正式凭据或发布环境。

## 顺序与放行

1. 沟通记录闸门 2 后，核人事同步、现有实施指令、实卡版本、同版 B1 和冲突。按[项目法案](../../角色卡/项目管理/docs/project-rules.md)处理未见客户固定 `.ans/project.json` 的现状，不伪造配置或机器日志。按节点先预留文档和只读核对，复用已确认提案，M 核对接口、依赖和受影响方反馈，实施前另核精确写集。范围变化先交沟通。
2. R、V 先交契约，A1–A3 依 R，P 依 R、V，F 依 V、P，S 依 R、P、F，H 按接口收口，G 按需跟进。Q 可先准备隔离夹具与旧版对照。各节点用 `node --test` 对应套件自测，保留失败和复测结果。依赖改变重测调用方，所需阶段结论匹配后才放行。
3. Q 以组合候选串起真实回交、整合、逐命令审批与执行、交包、逐项保存、报告、审批和落地回执。19 项普通样本一次 600 秒内结算，19 次提交、零另取包或补查，记录启动次数、分段耗时、签收、引用、字节及文件。另测真实多模块联合与撤权。标明模拟批准、受控模型及真实模型的各自覆盖，未跑不算通过。
4. 三端分别核首包和后续包实际送达，反证开轮、回显、删改包和同批越项。覆盖四类结果、伪证与替身、混合返工与补证、重放及重启、换会话、拒绝与空轮、并发、取消及权限。核单次 48 KiB、单项 96 KiB、补查 4、连续无进展 4、累计 12、绝对期限及安全故障最多一次明确重试。核旧版、删损、回退、双端类型检查（`npm.cmd run typecheck`、`npm.cmd run typecheck:renderer`）、分层差异及适用 T3 全量回归。统筹将 P1.1、B1、节点、候选哈希、变更路径、环境、输入、命令、脱敏证据及未测项交独立验收，按同候选 B2 结论处理。
