# 查询失联后继续验收 · 增量指派 T1.1

[沟通](../communication/2026-12-22-review-ack.md)已确认[方案 P1.2](../planning/2026-12-22-review-ack.md) `8F1DF9F5719E` 和开发、打包、原单实测，无选装。**闸门 2 待确认，未预留、未派工。** 上次原单的单次迁移机会已用，查询未签收停在 AC-1。此次改变签收和续验条件，按变更重新取证，沿用[原团队](2026-12-22-review-team.md)的分层和交接。保留 `94a552ab` 上全部已有改动、未跟踪测试、原包与记录。

T1.0 在派工前因意图变化暂停。增量确认后改按 P1.2，累计输入只记账，同项符合条件即可反复补查。600 秒和连续四次无进展保护保留。原卡只续一次，补查沿用同一尝试。

## 角色与权限增量

五维判断沿用原业务归属、技能分工和隔离测试能力。工作集中在会话及账本，复用原角色可减少协议交接，分批实施，工时待评估。涉及跨端协议、旧账和正式写回，定为 T3。**仅改桌面窗口三件现有文件的用途**。核 22 角色 Markdown 第 1 节和 YAML，三件均唯一归桌面窗口，原授权限于前案。闸门 2 后人事同步 `角色卡/桌面窗口/{role-card.md,boundary.md,boundary.yaml,changelog.md}`，仅追加下列 P1.2 用途。无新角色、目录、工具或实机权限。

|节点|文件|追加用途|
|---|---|---|
|V|`src/model/direct-delivery.ts`|新旧签收规则、等待与拒绝关联、作废与同项反复补查、累计输入记账、迁移目标二次尝试和封存类型|
|V|`src/service/direct-delivery/job-state.ts`|按作业、组、项、会话与尝试核签收顺序、累计输入及进展、作废和多次重发、续验链、报告摘要与防降级|
|L|`src/service/direct-delivery/public.ts`|核新签收规则、累计输入只记账、原卡特例、原子决定封存入队、认领恢复、组增量、结算与写回时复核关联和授权|

## 排他写集与交付

下表为按需上限，V、L 加上表文件。括号内为变更前边界 SHA-256 前 12 位。D 为 `app/desktop`，T 为 `test/桌面应用`，花括号逐项展开。沿用既有 Pipeline 透传、分组契约、报告和卡片展示入口。

|节点和属主|写集|交接与自测|
|---|---|---|
|M 项目管理 A826205B587B|只读|核提案、受影响方反馈、协议与分层，确认可沿用既有入口。|
|R 运行时核心 082BEDE491D5|`src/model/runtime.ts`、`src/service/runtime/session.ts`、`src/provider/runtime/tools.ts`、`src/common/runtime-core/verifier-session.ts`、`test/runtime-core/verifier-session.test.ts`|交接可核对的等待关系、同参拒绝重放、缺确认与明确错配、轮次隔离和旧协议。|
|A1 Pi适配器 79AEED3E352A|`src/provider/pi/session.ts`、`src/common/pi-adapter/{real-adapter,native-session,tool-compat,server-tools}.ts`、`test/pi-adapter/verifier-session.test.ts`|核原生批次、回显和断流。|
|A2 Codex适配器 5FD7562B3645|`src/provider/codex/session.ts`、`src/common/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{verifier-session,chat-transport}.test.ts`|动态工具与 Chat 传输分别取证。|
|A3 Claude适配器 1D9B9668D57E|`src/provider/claude/session.ts`、`src/common/claude-adapter/lifecycle.ts`、`test/claude-adapter/verifier-session.test.ts`|复现同批拒绝早于首笔签收，核 SDK 回显、中断与迟到。|
|V、L 桌面窗口 72B6811C123B|L 写 `T/pending-card-restart.test.ts`|V 核旧版、混版、重放及删改，L 核并发决定与重启幂等。|
|S 同属桌面窗口|`D/direct-delivery-{roles,session,session-review,session-recovery,review-teams}.ts`、`D/direct-delivery-session.json`、`T/multi-runtime.test.ts`|先隔离原会话、作废落账，再在本组本项按需反复换会话。重签后重取目录、撤旧引用，保留进展和时限，实时与重放一致。|
|F 同属桌面窗口|`D/direct-delivery-{evidence-package,session-evidence,session-receipts,explore-evidence,explore-evidence-pages}.ts`|核 40 KiB 包与单条 48 KiB 分片，大材料按位置分页、原件重放及新会话引用隔离，禁止漏页和静默截断。|
|H 同属桌面窗口|`D/direct-delivery.ts`、`D/direct-delivery-{recovery,failure,mcp}.ts`、`D/direct-delivery-{recovery-text,decision-text}.json`、`T/direct-delivery.test.ts`|桌面与 MCP 原卡、材料核验、调度及停因展示，接 V/L/S，核普通与联合交付。|
|P 编排 D60C064609B1|`test/编排/{direct-delivery-ledger,verifier-session}.test.ts`|过公开入口核新旧协议交接、重放及资格反例。|
|Q 测试 9A2EBA3FC842|`test/测试/review-ack.test.ts`、`test/测试/review-ack-replay.mjs`|独立隔离全链、回归及候选清单。|
|W 装配 9FDD595795A1|仅生成 `release-output/review-ack-1222-win/win-unpacked/`|核源、依赖、完整清单和隔离启动，保留 `review-team-1222-win`。|

开发、测试、装配限各自 `角色卡/<角色>/docs/change/2026-12-22-review-ack.md`、`memo.md`。开发按需同步自身 `api-spec.md`、`feature-map.md`、`docs/feature/direct-role-capabilities.md`。桌面窗口文档仅 H 主笔。脱敏证据各存 `release-output/review-ack-1222-check/<节点>/`。

## 顺序与放行

1. 由沟通确认闸门 2，交人事、M 和独立 B1。核实卡、用途、版本、实施授权与冲突后逐节点预留。四槽含沟通和统筹，最多两路。R 与 V 先定版本、事件及重放交接，依接口穿插 L、F、S 与 A1–A3。H 接稳定实现，P 与 Q 夹具可提前备。用 `node --test` 对应套件取证，依赖变化复测。缺权回报，不扩写集。
2. 各端配合 Q 用受控响应接真实工具及桌面主机，覆盖 P1.2 完成标准 1 全部正反例。重点核同批额外查询及无引用预交、签收后同号同参重放不增账、断流无收轮与收轮无回显、提交后未收轮必停、迟到隔离、并行、撤权与重启。测同项断流补查超过四次且中间有新进展仍继续，换会话不重置判重、连续四次无进展和 600 秒期限。
3. Q 隔离重建三份旧记录，核原卡仅同一关联作业二次尝试，34,904 字节累计，旧作业 68,410 字节独立。原卡资格不看剩余额度。新作业和原卡第二次尝试都测分页、累计达到并超过 96 KiB 后继续查询、恢复、提交、结算，按会话累计仅在项间轮换，核重放、报告、计数与旧版兼容。核资格反例、开关、认领、重启、返工补证、复验、审批及文件读回。跑双端类型、构建、分层、共享契约及适用全量回归。统筹交 T3 节点、路径、候选摘要、命令、环境、失败和证据。沟通另启独立 B2，按同候选结论释放装配及实测。
4. 仅沟通衔接实机。先留原包，核 `release-output/slipstream-local-win/win-unpacked/` 加载版本、两个开关、[原单完整身份](../acceptance/2026-12-22-review-team-b2.md)和 17 件冻结实物。只走《霜灯夜航》原卡，查询不派工，禁止第三次、再次迁移、代签代批、手改游戏或账本、另开单、发布或推送。按 P1.2 分列受控与真实人数、签收补查、已判数、原候选与返工后候选、审批、回执、文件及当前停因。
