# 专项规划、分组验收与原单续验 · 角色指派 T1.0

[沟通记录](../communication/2026-12-22-review-team.md)确认[变更 P1.1](../planning/2026-12-22-review-team.md) `4D90F82EFE51`，含[自动绑定 P1.0](../planning/2026-12-21-review-binding.md) `B3780F584676`，已有开发实测指令。**闸门 2 待客户确认，未预留、未派工。** 保留 `94a552ab` 上所有已改和未跟踪文件、原包、历史记录及证据。无选装。

## 五维判断与人事增量

沿用[证据包](2026-12-21-evidence-review.md)和[逐项进展](2026-12-21-review-progress.md)原团队，决定**改边界**。专项与验收分组属于直交产品内的临时分工，继续用规划、执行、验收三个内置角色。无需新增、合并或拆分工程角色。工作集中在契约、并发会话与账本恢复，按文件分工降低交接成本，工时待评估。编排主属共有执行契约，桌面窗口主属直交业务，运行时核心主属工具协议。涉及共享类型、权限隔离与正式写回，按 T3 分开属主自测、独立联调和验收，旧证据只作兼容对照。

对照[编排](../../角色卡/编排/boundary.md)与[桌面窗口](../../角色卡/桌面窗口/boundary.md)第 1 节，现行共享解析仅收六字段，修订详情另有入口。两角色合计 **3 件补登已有文件、5 件追加用途**。闸门 2 后人事仅同步两角色各自 `角色卡/<角色>/{role-card.md,boundary.md,boundary.yaml,changelog.md}`，保留其他授权，核对唯一归属。不扩目录、工具或正式操作权。

|节点与属主|精确文件|仅限本方案用途|
|---|---|---|
|C 编排|补登 `src/model/durable-workflow.ts`、`src/service/durable-workflow/execution-contract.ts`|直交专用 reviewTeams 类型、受控解析、唯一归组校验与摘要。非直交格式及历史摘要不变。|
|P 编排|追加 `src/pipeline/orchestration/direct-delivery.ts`|用服务公开入口交接规划、分组进度、核证、汇总和旧单新作业，保留审批链。|
|V 桌面窗口|追加 `src/model/direct-delivery.ts`、`src/service/direct-delivery/job-state.ts`|规划分支、分组、轮次与版本、旧新作业关系类型，按组核进度、重放、报告及发布摘要，防删损降级。|
|B 桌面窗口|追加 `src/service/direct-delivery/reports.ts`，补登 `src/service/direct-delivery/midrun-change.ts`|首次归一、正式重订、展示与修订影响，逐项证明、分组归属、复用和唯一报告。|
|L 桌面窗口|追加 `src/service/direct-delivery/public.ts`|定版和投影、分支记账、组增量串行合并、原卡资格及原子封存入队、重启认领、结算和写回复核。|

## 排他写集

以下均为按需上限。括号为指派前边界 SHA-256 前 12 位。D 为 `app/desktop`，T 为 `test/桌面应用`，U 为 `app/renderer/src`，花括号逐项展开。上表文件只归对应节点。

|节点与角色|其余写集|交付与验证|
|---|---|---|
|M 项目管理（A826205B587B）|只读|先核提案、受影响方反馈、版本区分、并发交接及分层。|
|C、P 编排（4052D5DD6FDD）|C 写 `test/编排/durable-workflow/execution-contract.test.ts`。P 写 `src/pipeline/orchestration/run-role.ts`、`test/编排/{direct-delivery-ledger,direct-delivery-midrun,direct-role-capabilities,verifier-session}.test.ts`|C 核 1–4 组全覆盖含自测、错组拒绝、旧版。P 核只读会话、绑定、修订和审批隔离。|
|R 运行时核心（082BEDE491D5）|`src/model/runtime.ts`、`src/service/runtime/session.ts`、`src/provider/runtime/{tools,schema}.ts`、`src/common/runtime-core/{verifier-session,tool-display}.ts`、`test/runtime-core/{direct-delivery-roles,verifier-session}.test.ts`|新五工具四查去 items、提交去顶层 id，保留材料和引用 id，显传额外字段拒绝。锁实源轮次，保留旧协议。|
|A1 Pi适配器（79AEED3E352A）|`src/provider/pi/{session,tools}.ts`、`src/common/pi-adapter/{real-adapter,native-session,tool-compat,server-tools}.ts`、`test/pi-adapter/{verifier-session,tool-call-events,tools}.test.ts`|核原生请求、工具事件、拒绝与签收。|
|A2 Codex适配器（5FD7562B3645）|`src/provider/codex/session.ts`、`src/common/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{verifier-session,chat-transport,session}.test.ts`|分别核动态工具和 Chat 请求来源与交付。|
|A3 Claude适配器（1D9B9668D57E）|`src/provider/claude/session.ts`、`src/common/claude-adapter/{schema,lifecycle}.ts`、`test/claude-adapter/{verifier-session,session}.test.ts`|核 SDK 和 MCP 参数、交付、中断与迟到。|
|V、B、L 桌面窗口（D82DEC2C7722）|V 写 `T/acceptance-evidence.test.ts`，B 写 `T/acceptance-dispatch.test.ts`，L 写 `T/pending-card-restart.test.ts`|各测上表对应交接点。复用原 Provider 账本与开发角色名册，验收组无写域。|
|N 桌面窗口|`D/direct-delivery-{planning,change}.ts`、`D/direct-delivery-planning.json`|简单直出，复杂同源 2–4 人只读并行，按序整合一份契约，覆盖变更、超时降级、撤权、迟到和重启。|
|F 桌面窗口|`D/direct-delivery-{session-evidence,session-receipts,evidence-package,explore-evidence,explore-evidence-pages,joint-flow,joint-proof,joint-proof-data,verification}.ts`、`D/direct-delivery-joint-flow.json`|本组当前项材料授权、分页、引用和原件重放，普通及联合证明。|
|S 桌面窗口|`D/direct-delivery-{roles,session,session-review,session-recovery,review-teams,explore-host}.ts`、`D/direct-delivery-{session,explore-host}.json`、`T/multi-runtime.test.ts`|独立组会话、签收后绑定、先存后答、确认收轮再换项，逐组恢复，旧提示原样重放。|
|H 桌面窗口|`D/direct-delivery.ts`、`D/direct-delivery-{recovery,repair,failure,mcp,file-publish}.ts`、`D/direct-delivery-{recovery-text,decision-text}.json`、`D/{interface,shared-contract,external-ai-task-view}.ts`、`T/{direct-delivery,interface}.test.ts`|独占主机接线，规划分支不占最终 response，整合冻结后分组，核卡片、旧单两次实物、一次决定、返工补证与正式交付门。|
|G shared-code（E1B2F739EA38）按需|`src/common/shared/i18n/messages/{zh-CN,en-US}.ts`、`test/项目管理/shared/{i18n-guard-protocol.ts,i18n.test.ts}`|双语文案，已登记协议字面量有变才逐句复核，不放宽守卫。|
|U 桌面UI（99578261917E）|`U/lib/platform.ts`、`U/chat/{PlanningDeliveryReply,PlanningDeliveryChanges,DirectDeliveryPanel}.tsx`、`test/桌面UI/direct-role-capabilities.test.ts`、生成 `app/renderer/dist/`|核待批、复用、修订及历史契约展示两组分工，沿用原决定入口。|
|Q 测试（9A2EBA3FC842）|`test/测试/{review-team,review-binding,review-progress,evidence-review}.test.ts` 及同名去掉 `.test.ts` 后加 `-replay.mjs`|独立配置、临时项目及账本，组合候选全链与回归。|
|W 装配（9FDD595795A1）|仅生成 `release-output/review-team-1222-win/win-unpacked/`|隔离通过后用 U 新构建制包，核源、依赖、完整清单、加载与隔离启动。保留 `review-progress-1221-win` 原包。|

开发、测试与装配各限本角色 `角色卡/<角色>/docs/change/2026-12-22-review-team.md`、`memo.md`。开发按需同步自身 `api-spec.md`、`feature-map.md`、`docs/feature/direct-role-capabilities.md`（U 用 `ui-contract-surface.md`）。编排 P、桌面窗口 H 各自统一写本角色文档。脱敏证据分存 `release-output/review-team-1222-check/<节点>/`。

## 并行顺序与放行

1. 沟通记录闸门 2 后，核人事同步、同版 B1、实施授权、角色提案与 M 复核。按[工程法案](../../角色卡/项目管理/docs/project-rules.md)实卡逐节点核冲突与预留，不伪造配置或机器日志。四槽含沟通、统筹，最多两路工作并行，其他管理上下文占槽时顺减。
2. 先 C 与 R 并行，V 对齐类型。依协议分批推进 B、L 与 A1–A3，P 按已核服务接口交接。N 与 F 分别准备，S 接 R、P、F，H 收口。G、U、Q 夹具可随稳定接口穿插。节点就绪即用 `node --test` 跑对应隔离套件，依赖变化重测调用方。按匹配的独立验收结论放行。
3. Q 核简单与复杂规划、首次省略同摘要和重订漏组拒绝、至少两专项和至少两验收组各有真实重叠时段，含模块与集成证据。三端核五工具、四种判断、同批预交、上一轮未见无引用提交在下一包签收后才进入处理器、跨组同调用号与引用互拒。测乱序合并、单组停办保留他组、撤权重启、混合返工、整组复用零会话和报告顺序。共用 600 秒，每项 96 KiB、单条 48 KiB、四次真空转停组，核旧 V3 两套规则、V2、审批写回及两个开关。另复现旧卡并发决定仅一次，篡改、换授权、换候选、重迁均拒绝。跑双端类型检查、构建、分层差异及 T3 全量回归。
4. 统筹交节点、当前候选摘要、变更路径、命令、环境、证据和未测项。沟通另启独立验收判 B2。分列受控与实机、计划人数、实际独立人数、峰值，换轮、重试和复用不增人数。
5. **实机由沟通经原授权入口衔接。** 先核新包与 `release-output/slipstream-local-win/win-unpacked/` 实际加载版本和两个自动开关。仅[《霜灯夜航》原单](../communication/2026-12-21-review-binding.md) `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c`，候选前缀 `a87ce3442fb0` 只作索引。核完整身份、两次冻结材料及停因、第二次首笔空数组冲突、0/27、无在途或未知交付和授权有效。原卡查询不派工，合法决定后原子封存旧账并关联一次新作业，从 AC-1 单人续验，独立预算、签收及引用。分列原候选、返工后候选、实际人数、已判项、全过及原审批后的正式回执与实物，遇阻列当前项和停因。开发、隔离测试、装配不操作实单。禁止代验、代批、手改游戏、另开单、发布或推送。
