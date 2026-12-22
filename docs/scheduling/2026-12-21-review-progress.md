# 逐项验收进展与原单恢复 · 指派 J1.0

[沟通记录](../communication/2026-12-21-review-progress.md)确认[变更方案 P1.1](../planning/2026-12-21-review-progress.md)（SHA-256 前 12 位 `A331E40D7DFB`）及实施指令。**闸门 2 待客户确认，未预留、未派工。** 保留 `94a552ab` 上全部既有工作树改动和旧包。

## 五维判断与权限差异

沿用 [E1.0](2026-12-21-evidence-review.md) 和[本机装配](2026-12-21-evidence-review-local.md)。**仅改桌面窗口边界用途。** 进展、重放、决定同属直交，工作集中在会话与原卡两处，按文件分两个上下文并行，工时待评估。桌面窗口唯一维护直交契约，现有编排入口已透传服务与进度校验，无运行时、编排、适配器写入。跨次授权及交付按 T3，属主自测、测试组联调、独立验收分开。无持续职责缺口或归属重叠，新增、拆分、合并角色均增加交接成本。

[桌面窗口第 1 节](../../角色卡/桌面窗口/boundary.md)与角色卡原限定新单 V3，旧单恢复沿用原版。仅为普通、联合 V3 旧预算停单的受限续验补列三项用途，其他版本和规则保留。闸门 2 通过后人事仅同步 `角色卡/桌面窗口/{role-card.md,boundary.md,boundary.yaml,changelog.md}`，无新增路径、目录、属主或工具权限。

|既有文件|追加用途|
|---|---|
|`src/model/direct-delivery.ts`|新旧进展规则标识、旧尝试封存及续验记录类型|
|`src/service/direct-delivery/public.ts`|旧卡无 retry 时独立核资格，重放后校验决定、原子入队与再认领|
|`src/service/direct-delivery/job-state.ts`|按尝试核旧账和新进度、跨次绑定及防降级|

## 排他写集与先后

下表为按需上限，花括号逐项展开。D 为 `app/desktop/`，T 为 `test/桌面应用/`，括号为现有边界摘要。实施前核客户确认、同步后角色卡、同版 B1、提案及写集冲突。四槽含沟通、统筹，工作上下文至多两个。

|节点与角色|写集|职责|
|---|---|---|
|M 项目管理（A826205B587B）|只读|先审提案、分层与交接口径。|
|S 桌面窗口（F17174E122E9）|`D/direct-delivery-{session,session-review,session-recovery,session-evidence,session-receipts,evidence-package,explore-evidence,explore-evidence-pages,roles}.ts`、`D/direct-delivery-session.json`、`T/{multi-runtime,acceptance-dispatch}.test.ts`|保留中英文旧 prompt 原文，分版重建摘要、字节、事件、签收和已判项。提供实时与重放共用的进展判定。跨次只继承判重材料、计数与有效进度，重建本次授权和引用。|
|V 桌面窗口（同上）|上表三件、`D/direct-delivery.ts`、`D/direct-delivery-{recovery,repair,failure,mcp,verification}.ts`、`D/direct-delivery-{recovery-text,decision-text}.json`、`D/{interface,shared-contract,external-ai-task-view}.ts`、`T/{direct-delivery,pending-card-restart,acceptance-evidence,interface}.test.ts`|维护模型与服务、桌面及 MCP 原卡。先核原卡、授权、候选和冻结实物，调用 S 重放后才可提供续验。查询不派工，明确决定时复核并原子落账，认领再核，仅同作业第二次尝试。|
|Q [测试](../../角色卡/测试/boundary.md)（9A2EBA3FC842）|`test/测试/{evidence-review,review-progress}.test.ts`、`test/测试/{evidence-review,review-progress}-replay.mjs`|独立隔离配置、账本与夹具，跑组合候选和受影响 T3 回归。无生产写权。|
|W [装配](../../角色卡/装配/boundary.md)（9FDD595795A1）|仅生成 `release-output/review-progress-1221-win/win-unpacked/`，按需临时构建 `app/renderer/dist/`|隔离验证后重新打包，核源码、依赖、完整清单和隔离启动，交运行版本依据。保留旧包与设置。|

V 统一维护桌面文档，V、Q、W 各限本角色 `角色卡/<角色>/docs/change/2026-12-21-review-progress.md`、`memo.md`，V 按需同步自身 `api-spec.md`、`feature-map.md`、`docs/feature/direct-role-capabilities.md`。脱敏证据分存 `release-output/review-progress-1221-check/<节点>/`。S、V 先对齐重放输入输出后并行，V 接线后合测，依赖变化重测调用方。

**S、V、Q 共用反例。** 沟通只读核实旧 AC-1 首个 prompt 已签收 32027 字节。首笔 lookup 为普通 request 拒绝（`ok:false`，无 code、page，未 delivered），随后 list、search、search 均签收，累计 35497 字节，`sent=false`。按事件链区分已完成拒绝和在途，不能仅凭未送达判在途。旧账应可重建，新规则连续数应为 1、0、0、0。Q 另测无 retry 原卡、已判项、跨次重复与越权、并发重启、篡改和二次失败，核超 4 次有效补查及超 12 次调用、四次空转、字节容量、期限、双语、两种委托设置与审批写回链。

由沟通另启独立验收，实施前定 B1，按同候选证据判 B2。实机仅经核版工作台和原授权入口处理[指定原单](../communication/2026-12-21-review-progress.md)，核全量身份后从 AC-1 续验，保留两个自动开关。分列原候选、自动返工或补证后复验、正式回执与实物，遇阻记停项及原因。开发、隔离测试和装配均不签发真实决定，不代验、代批、手改游戏、另开单、发布或推送。
