# 编号纠正与 D 组原单单次续验 · 指派 V1.0

[沟通](../communication/2026-12-21-verifier-id.md)已确认[方案 P1.0](../planning/2026-12-21-verifier-id.md) 32886D4C0BC2。沿用[原指派](2026-12-17-verifier-read.md)，T3，闸门 2 待客户确认，未派发。旧代码、证据和本地修改保留。

## 五维判断

1. 责任和工作量。原桌面窗口 V、H、F 仍分别负责模型服务、主机恢复、证据反馈，测试 Q、装配 W 不变。V、H、Q 的恢复、重放和实测工作量集中，工时待评估。没有独立新职责。
2. 范围归属。仅桌面窗口改三份原文件的用途，不增路径。原角色把一次性续验限定在旧读取补充 P1.1。本次原卡在旧读取续验后新增一次针对搜索编号错误的恢复。job-state.ts 当前强制旧续验后只增一次尝试，必须区分两次恢复才能正确验收写回。确认后由人事仅同步桌面窗口 role-card.md、boundary.md、boundary.yaml、changelog.md，保留旧用途，按下表 V 所列补充三项。
3. 契约影响。V 唯一主属维护可选记录、决定和兼容校验。H 复用原 MCP retry 通道及实物复核，F 沿用七工具拒绝消息与字节限制。授权、证据、审批与报告标准不放宽。
4. 证据独立性。旧四组仅作历史依据，本次只核 D。节点自测、Q 回归与隔离重放、独立验收和实绩逐项区分。软件通过不能代替真实送达。
5. 协调成本。原组可并行且已有边界。新设、合并或拆分角色会增加交接或混淆复核责任。四槽含沟通与统筹，最多两名工作者并行。

## Section 1 与排他预留

下表 D/ 表示 app/desktop/，T/ 表示 test/桌面应用/。按需使用，下列边界哈希取 boundary.yaml，花括号逐项展开。

|节点及边界|写集|用途与检查|
|---|---|---|
|V [桌面窗口](../../角色卡/桌面窗口/boundary.md) 0E65500B07A2|src/model/direct-delivery.ts、src/service/direct-delivery/public.ts、src/service/direct-delivery/job-state.ts、T/acceptance-evidence.test.ts|前三文件分别仅增 P1.0 编号错误单次续验与历史保留类型、资格和封存轨迹及决定入队原子校验、兼容校验新旧续验链与报告防降级。核禁止绕过、旧卡、错误链和并发。|
|F 桌面窗口|D/direct-delivery-{explore-evidence-pages,explore-evidence,session-evidence,session}.ts、D/direct-delivery-{joint-flow,session}.json、T/acceptance-dispatch.test.ts|仅已签收且本轮可读目录提供短建议。未知编号、错工具、长名、未授权、回执、重放和停卡检查。|
|H 桌面窗口|D/direct-delivery.ts、D/direct-delivery-{session-recovery,explore-host,recovery,failure,mcp}.ts、D/direct-delivery-{explore-host,recovery-text,decision-text}.json、T/{direct-delivery,pending-card-restart}.test.ts|主机读卡与提交核验、原作业启动重放、重启及送达。核失败关停、历史不可篡改、权限与实物变化。|
|Q [测试](../../角色卡/测试/boundary.md) 3C8F7E0E34D4|test/测试/verifier-session.test.ts、test/测试/verifier-session-{replay,mcp}.mjs|跨组回归、只读 D 单基准、隔离复演与正式客户端。旧用例保留，实测只允许 D 单。|
|W [装配](../../角色卡/装配/boundary.md) 932965E88FFB|生成物 app/renderer/dist/、release-output/verifier-id-1221-win/，切换限 release-output/slipstream-local-win/ 下 win-unpacked/ 与本轮备份 verifier-read-1217-backup/|原配置只读，本地 Windows 解包版、隔离冒烟和同路径换包，保留所有旧备份。|

H、Q、W 各自可按需更新角色卡/<本角色>/docs/change/2026-12-21-verifier-id.md、memo.md，H 统一维护桌面文档，按需同步自身 api-spec.md、feature-map.md。生成物与脱敏证据仅存 release-output/verifier-id-1221-check/<节点>/，私有原行仅于内存或私有临时目录，用后清理。

## 顺序、验证与退出

1. 核客户指派和实施、同版 B1、人事同步、角色实卡与预留。以项目规则检查授权和路径，缺机器项目不伪造任务。V、F 先行，H 按 V 对齐的记录接线，Q 仅查 D 组 task 与 request 双匹配的原行、冻结实物、绑定、回执，SQLite mode=ro 与 query_only，不复制整库。任何阶段发现范围变化先退回。
2. 保留上次实绩。按 P1.0 的 F1、F2 校验拒绝与封印，十分钟、连续第 4 次无进展停。核原迁移、上次读取续验、决定、封印和成功证据链。各节点提交环境、命令、首次失败、复测、摘要与未测项。Q 执行适用 T3、双端类型、三端和桌面回归、分层差异检查，对照原基线。W 以冻结树重建，记录依赖及源码、包、实际加载路径与摘要。Q 用同包在隔离账本复演 19 项，标出受控模型与模拟批准，覆盖轨迹缺损、错卡、撤权、实物变化、并发、重启、旧摘要及重复拒绝。失败交原属主返工、重测、重封。独立验收通过前不切换。
3. 换包前核无在途及待写回。正常退出后完整备份现用包 1955AA4BD80D，W 同路径切换并核一致后启动。Q 只经托盘授权配置本机连接，凭据不入参数、消息、磁盘或日志。按原身份与实物对照新卡及决定摘要，D 组 direct-bc7a974c-d756-4aef-9ef4-d703d22f42fe 卡前缀 6c1e8d7e92a0 仅供定位。只在符合完整资格时对这张原卡由 MCP 明确 retry 一次，预期 4→5。响应不明只读查证。记录进度、报告、系统批准、正式回执及落地文件哈希，交独立实绩复核。若再失败保留原状，回退前隔离未结算记录。不代签、不手改账本、不改游戏、不操作 A/B/C、不发布。
