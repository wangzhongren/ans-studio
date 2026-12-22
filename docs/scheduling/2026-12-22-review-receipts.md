# 跨工作项回执、按进展验收与原卡复核 · 角色指派 T1.0

[沟通](../communication/2026-12-22-review-receipts.md)已确认[方案 P1.1](../planning/2026-12-22-review-receipts.md) `32BA394FFD2E`、[复核](../planning/2026-12-22_review_review-receipts.md) `5377C0588129` 和开发、打包、原单实测。无选装。[B1](../acceptance/2026-12-22-review-receipts-b1.md) 取同一方案。**闸门 2 待确认，未预留、未派工。** 保留 `94a552ab` 上[前轮](2026-12-22-review-ack-nodes.md) 56 件变更和未跟踪测试、旧包及所有证据。旧版只作对照。

## 团队与最小授权增量

沿用原业务归属、技能和隔离测试能力。工作集中在证明、组账与跨端计时，原属主并行分工能减少交接。分批滚动实施，工时待评估。影响共享契约、证据权限及写回，按 T3 验证。**仅追加两个角色共七件既有文件的用途**。原单文件授权限于前案。人事在闸门 2 后只同步 `角色卡/{桌面窗口,编排}/{role-card.md,boundary.md,boundary.yaml,changelog.md}`，按下表逐项追加本 P1.1 用途。无新角色、目录、工具、命令或正式项目权限。

|节点与主属|唯一文件|本次追加用途|
|---|---|---|
|V 桌面窗口|`src/model/direct-delivery.ts`|回执来源和覆盖、证据版本、组进展与事件、原卡封存决定与新作业关联类型|
|V 桌面窗口|`src/service/direct-delivery/job-state.ts`|版本识别、进展时间及事件、组账重放、续验关联、报告及发布摘要校验与防降级|
|B 桌面窗口|`src/service/direct-delivery/reports.ts`|按出具方核跨项正式回执和覆盖、冲突与替代、证明指纹、复用及普通与联合报告校验|
|L 桌面窗口|`src/service/direct-delivery/public.ts`|进展认领、保存和恢复，原卡资格、原子决定封存关联入队、授权及结算写回复核|
|V 桌面窗口|`test/桌面应用/acceptance-evidence.test.ts`|分组进展、回执与续验封印的新旧版证据自洽夹具及反例|
|F 桌面窗口|`test/桌面应用/acceptance-dispatch.test.ts`|跨项证据包、调用链、签收引用、权限隔离与旧版重放夹具及反例|
|P 编排|`src/pipeline/orchestration/direct-delivery.ts`|经 Service 公开入口交接回执、进展、恢复与原卡新作业，保持审批链|

## 排他写集

下表为按需上限，加上表同节点文件。D 为 `app/desktop`，T 为 `test/桌面应用`。花括号逐项展开。角色后列人事调整前角色卡和边界 Markdown 的 SHA-256 前 12 位。

|节点与角色（卡／边界）|其他写集|交付及验证|
|---|---|---|
|M 项目管理 094ADDEB9CF4／A826205B587B|只读|核已确认提案、属主接口、时钟、跨项数据来源与分层。|
|V、L、B 桌面窗口 860C6BFF2472／BDEC2751F310|L 写 `T/pending-card-restart.test.ts`，B 经 V、F 和 P 各自测试入口联测|V、L 核新旧证据及计时规则、组间隔离、通用超时卡与历史完整性。B 核出具方、所有合格执行、失败冲突、依赖、替代关系、授权与同次执行。|
|P 编排 75ABFFF24BA4／D60C064609B1|`src/pipeline/orchestration/run-role.ts`、`test/编排/{direct-delivery-ledger,direct-delivery-midrun,direct-role-capabilities,verifier-session}.test.ts`|核入口登记、既有提示及权限隔离、计时透传、进展和恢复公开契约。|
|R 运行时核心 0DE109A0A6A1／082BEDE491D5|`src/model/runtime.ts`、`src/service/runtime/session.ts`、`src/provider/runtime/{tools,schema}.ts`、`src/common/runtime-core/{verifier-session,timeout,request-timeout}.ts`、`test/runtime-core/{verifier-session,effective-timeouts,session-lifecycle,session}.test.ts`|只对新验收解除整轮硬截止，保留请求级断线检测、签收、来源轮次和其他任务原限。|
|A1 Pi适配器 DEA1347D8E8A／79AEED3E352A|`src/provider/pi/session.ts`、`src/common/pi-adapter/{real-adapter,native-session,timeout}.ts`、`test/pi-adapter/{verifier-session,real-adapter.timeout,turn-last-resort}.test.ts`|核实际会话及主提示计时。|
|A2 Codex适配器 E20BB01E02D4／5FD7562B3645|`src/provider/codex/session.ts`、`src/common/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{verifier-session,session,chat-transport}.test.ts`|动态工具及 Chat 两通道分别取证。|
|A3 Claude适配器 F2217F0AD1D7／1D9B9668D57E|`src/provider/claude/session.ts`、`src/common/claude-adapter/lifecycle.ts`、`test/claude-adapter/{verifier-session,session,replay-safe-retry}.test.ts`|核 SDK、重连与延迟分支，保留原请求与回显核对。|
|F 桌面窗口|`D/direct-delivery-{session-receipts,session-evidence,evidence-package,explore-evidence,explore-evidence-pages,verification,joint-proof,joint-proof-data,joint-source,receipt-chain}.ts`、`D/direct-delivery-{package-terms,explore-host,joint-flow}.json`|E1–E5。核冻结调用链、获权正文、同次引用和重放，按需将链路校验拆入桌面目录内 receipt-chain.ts。|
|S 桌面窗口|`D/direct-delivery-{roles,session,session-review,session-recovery,review-teams,explore-host}.ts`、`D/direct-delivery-session.json`、`T/multi-runtime.test.ts`|P1–P3。独立组进展、旧计时器失效、重启和无进展停办，保存后答、签收收轮后换项。|
|H 桌面窗口|`D/direct-delivery.ts`、`D/direct-delivery-{recovery,failure,mcp,change,repair,joint-flow,file-publish,files}.ts`、`D/direct-delivery-{decision-text,recovery-text}.json`、`D/{interface,shared-contract,external-ai-task-view}.ts`、`T/{direct-delivery,interface}.test.ts`|R1–R3、D1。主机与桌面、MCP 原卡入口，按组停办展示和进展时间，重放旧档、认领、返工补证及写回。|
|Q 测试 452CEE435B7F／9A2EBA3FC842|`test/测试/{review-receipts,review-ack,review-team,review-binding,review-progress,evidence-review}.test.ts` 及同名去掉 .test.ts 加 `-replay.mjs`，`test/测试/turn-watch-verify/b-last-resort.test.ts`|独立临时项目、旧账、真实工具与主机组合验证，覆盖 B1 全部隔离项，记录候选和回归对照。|
|W 装配 DA6B1365F533／9FDD595795A1|仅生成 `release-output/review-receipts-1222-win/win-unpacked/`|保留 review-ack-1222-win，核新包完整清单、依赖、隔离启动与加载路径。|

开发、测试、装配各限本角色 `角色卡/<角色>/docs/change/2026-12-22-review-receipts.md`、`memo.md`，开发按需维护自身 `api-spec.md`、`feature-map.md` 和 `docs/feature/direct-role-capabilities.md`。桌面文档仅 H 统一写。各节点脱敏证据限 `release-output/review-receipts-1222-check/<节点>/`。原测试仅按新作业真实版本调整正例，同时保留旧版原样重放和混版拒绝反例。不得放松断言。

## 关键交接与放行

1. 沟通记录闸门 2 后，人事核对七件用途、M 复核、独立 B1 和授权齐备再逐节点预留。四槽含沟通和统筹，最多两路。先 R 与 V 对齐版本、事件和时钟，B/L 与 S/F 按已核接口分批推进。三端、P 及 Q 夹具穿插。H 接稳定实现，各节点用 `node --test` 对应隔离套件和严格类型检查交证，依赖变化复测。
2. **AC-1 不可只放开回执来源。** [前版实测](../acceptance/2026-12-22-review-ack-b2.md)及沟通只读核查显示，原入口是 Python，断言在 C#。现有 session-receipts.ts 的 calls 只识别部分 Python、JS 导入，validateCitations 还要求断言位于入口。B、F、Q 分别证明回执合格、正文获权、断言及实测关联。构造实现项无入口、集成项两次同长 66,870 字符输出、17 件输入的等价样本。以原 `846B32F95EC6` 对照仅入口不符，`4D023017FC53` 对照 17 件全符。样本按自身原文另算摘要。
3. F 和 Q 必须实测同构路径。原 test/selftest.py 默认 full，动态生成 SelfTestEntry.cs 调用 RulesAssertions.Run，csc 合编并启动，RunAc1DashDirection 以 NewBattle 和 ServiceFactory.CreateVoyage 取得真实实现，SubmitInput、Step 经 Dash 分派到 TryStartDash。TestRunner.Case 调 Probe 比较期望与实值。对照 stdout 第 12–15 项的 id、source、输入、expected、actual、testSha、sourceSha，核默认向上、当前方向、松键、冷却及恢复。仅清单在场、打印成功、只给汇总、伪实现、断链、错通道、混跑、未授权断言及未解冲突均不得判过。不得硬编码游戏标识。联合项完整依赖与逐模块同次实测另核。
4. Q 用可控时钟在 Pi、Codex 两端和 Claude 各验有进展跨 600 秒与单轮一小时，窗末进展重计、旧计时器复核、另一组静默、四次真实无进展、重启不重置。回归同批拒绝、分页、断流隔离、提交不明、撤权和旧版时限。原卡样本重建两作业各两次、三笔 missing 已签收收轮、第四项只读包已签未收轮。再测无迁移史超时卡。查询不派工，同一决定只关联一个新作业，旧编号、次数、费用不变。测混版、篡改、在途、撤权、重启、复用、两开关和审批前后实物。
5. 同一候选跑双端类型、构建、分层、共享契约和适用全量回归，交 T3 节点、路径、命令、环境、清单摘要、失败及未测项。W 按核准产品清单隔离制包，沟通另交独立 B2。正式切换和实测仅由沟通按原授权衔接，核实际加载路径、原卡完整身份、两个开关和 17 件实物。仅《霜灯夜航》原单，原三笔留档，一组从 AC-1 重核全部 27 项。分列受控与真实人数、回执、判断、返工候选、审批及交付实物。未送达列项和停因。禁止代签、手改游戏或账本、另开单、推送或发布。
