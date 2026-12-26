# 引用纠错、按组静默检测及原卡续验 · 角色指派 T1.0

[沟通](../communication/2026-12-22-review-feedback.md)已确认 [P1.0](../planning/2026-12-22-review-feedback.md) 2E4ED68DED3B 及[复核](../planning/2026-12-22_review_review-feedback.md) 731D4C840EAC，无选装。[B1](../acceptance/2026-12-22-review-feedback-b1.md) 5058059ABE39，按 T3。**闸门 2 待确认，未派工。** 保留 1044900b 上[前轮](2026-12-22-review-receipts-nodes.md)实现、原账、旧包和历史证据。本轮不含推送、合并或发布。

## 团队与用途

沿用原团队。字段反馈归运行时核心，桌面窗口主属原件核验、进度及续验，适配器各核实际回交。既有分工能并行，新增角色只会增加跨端交接。测试独立组合，装配另核实包，沟通另交独立验收。核 22 份边界 Markdown 和 YAML，以下 89 条源码和测试路径均有唯一主属。**仅为桌面窗口及编排两角色的七个既有文件追加用途**。人事在确认后同步 `角色卡/{桌面窗口,编排}/{role-card.md,boundary.md,boundary.yaml,changelog.md}`，逐条以「引用纠错与静默检测方案 P1.0 另限」加下表用途。无新角色、目录授权、工具、命令或原项目权限。

|节点与主属|唯一文件|追加用途|
|---|---|---|
|V 桌面窗口|`src/model/direct-delivery.ts`|按尝试区分反馈与静默规则、拒绝记录、组账、首次封存及同作业续验类型|
|V 桌面窗口|`src/service/direct-delivery/job-state.ts`|核各次版本、反馈、连续数与时间、跨次组账、续验和旧关联、报告及发布摘要与防降级|
|B 桌面窗口|`src/service/direct-delivery/reports.ts`|按原下标区分引用、证据组合及非引用拒因，校验逐项、联合、复用与重放报告|
|L 桌面窗口|`src/service/direct-delivery/public.ts`|反馈与静默规则定版、进展保存恢复、旧次数停办资格、同作业二次决定封存入队及认领结算写回复核|
|V 桌面窗口|`test/桌面应用/acceptance-evidence.test.ts`|新旧反馈、组账、连续数及同作业续验封印的自洽夹具与反例|
|F 桌面窗口|`test/桌面应用/acceptance-dispatch.test.ts`|逐字段引用反馈、组合与联合证明、权限、修正和旧版重放夹具与反例|
|P 编排|`src/pipeline/orchestration/direct-delivery.ts`|经服务公开入口交接字段反馈、进度重放及原卡同作业续验，保持审批链|

## 排他写集

下表加上表同节点文件为按需上限。D 为 `app/desktop`，T 为 `test/桌面应用`。花括号逐项展开。角色后列调整前角色卡和边界 Markdown 摘要。工作量集中于旧账重放和四条回交通道，滚动两路，实际工时待测。

|节点、角色及卡／边界|其他写集|职责与验证|
|---|---|---|
|M 项目管理 094ADDEB9CF4／A826205B587B|只读|复核属主提案、版本兼容、证据权限和分层。|
|R 运行时核心 0DE109A0A6A1／082BEDE491D5|`src/model/runtime.ts`、`src/service/runtime/session.ts`、`src/provider/runtime/{tools,schema}.ts`、`src/common/runtime-core/{verifier-session,verifier-feedback}.ts`、`test/runtime-core/{session,session-lifecycle,verifier-session}.test.ts`|F1–F5。定义统一反馈、版本绑定、提前拒绝、同号重放与纠正。核实收内容、调用摘要、原始下标、反馈字节及真实签收。|
|A1 Pi适配器 DEA1347D8E8A／79AEED3E352A|`src/provider/pi/session.ts`、`src/common/pi-adapter/{real-adapter,native-session}.ts`、`test/pi-adapter/{verifier-session,real-adapter.timeout,turn-last-resort}.test.ts`|SDK 与工具预检、实际回交。|
|A2 Codex适配器 E20BB01E02D4／5FD7562B3645|`src/provider/codex/session.ts`、`src/common/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{verifier-session,chat-transport,session}.test.ts`|动态工具与 Chat 各自取证。|
|A3 Claude适配器 F2217F0AD1D7／1D9B9668D57E|`src/provider/claude/session.ts`、`src/common/claude-adapter/lifecycle.ts`、`test/claude-adapter/{verifier-session,session,replay-safe-retry}.test.ts`|SDK、PreToolUse、回显与重试。|
|V、B、L 桌面窗口 ACF8A5C31044／545E86CA3C70|L 写 `T/pending-card-restart.test.ts`，B 经 V、F、P 联测|P3、R1–R3。核版本、反馈、重放、资格及原子决定。旧尝试按原限，新尝试可超过四次。|
|F 桌面窗口|`D/direct-delivery-{session-evidence,session-receipts,receipt-chain,evidence-package,explore-evidence-pages,explore-evidence,verification,feedback}.ts`、`D/direct-delivery-{feedback,package-terms}.json`|F1–F3。核原签收页、范围、用途、通道、同次结果及逐模块联合证据。不得泄露或代选证据。|
|S 桌面窗口|`D/direct-delivery-{roles,session,session-review,review-teams}.ts`、`D/direct-delivery-session.json`、`T/multi-runtime.test.ts`|F5、P1–P3、R3。中英文提示、错误回交、组计时、重放、恢复和二次尝试。|
|H 桌面窗口|`D/direct-delivery.ts`、`D/direct-delivery-{recovery,mcp,failure,joint-flow,file-publish,files}.ts`、`D/direct-delivery-{recovery-text,decision-text,explore-host,joint-flow}.json`、`D/{external-ai-task-view,interface,shared-contract}.ts`、`T/{direct-delivery,interface}.test.ts`|R1–R3。桌面、MCP 和代决定，原卡选项、历史复核、主机签收与交付。|
|P 编排 3494D4DED529／3EA2B1DF1994|`src/pipeline/orchestration/run-role.ts`、`test/编排/{direct-delivery-ledger,direct-delivery-midrun,direct-role-capabilities,verifier-session}.test.ts`|校验透传、角色隔离、新旧组账和重封印错配。|
|Q 测试 452CEE435B7F／9A2EBA3FC842|`test/测试/{evidence-review,review-progress,review-binding,review-team,review-ack,review-receipts,review-feedback,verifier-session}.test.ts` 与同名去掉 `.test.ts` 加 `-replay.mjs`，`test/测试/verifier-session-mcp.mjs`、`test/测试/turn-watch-verify/b-last-resort.test.ts`|独立临时库、真实工具与主机，覆盖 B1 全部隔离项、冻结与回归。|
|W 装配 DA6B1365F533／9FDD595795A1|仅生成 `release-output/review-feedback-1222-win/win-unpacked/`|L1。只读复制旧版 review-receipts-1222-win，按新清单独立装配，核依赖、加载路径、隔离启动和前后摘要。|

开发、测试、装配仅维护本角色 `角色卡/<角色>/docs/change/2026-12-22-review-feedback.md`、`memo.md`，开发按需更新本角 `api-spec.md`、`feature-map.md`、`docs/feature/direct-role-capabilities.md`。桌面文档仅 H 合写。脱敏证据限 `release-output/review-feedback-1222-check/<节点>/`。可在既有私有目录新建上表两端反馈辅助文件和 Q 新测试对，不增加目录级权限。

## 交接与放行

1. 沟通登记闸门 2、实施授权和 B1 后，人事同步并复核七件用途，M 复核提案。四槽含沟通和统筹，最多两路开发，逐节点接单才预留。R 与 V 先定按尝试绑定、拒因及回放协议，F、S、B/L 对接，三端、H、P 与 Q 分批联测。全程保留旧封印、旧消息与错误，未保留的参数不得补造。
2. 四条传输各跑 F1–F5 实际回交，中英文核参数预检、第二条引用 id/use/line/end/offset/length、结构缺失、UTF-16、页类型与越权、组合和联合不符。原号同参只回原反馈，异参冲突；同批等待与明确拒绝分开。拒绝不换项，新号改正后先存后答、签收收轮再换项。撤权、原件变化或提交不明不得当作可改错误。
3. 按[实测](../acceptance/2026-12-22-review-receipts-live.md)还原 29 查 1 交、170,522 字节、末次进展后 134.999 秒。第 26 次新增覆盖后重读三次，模拟第 30 次 `refs[1].end` 超出 81–172，起行 86，提示 86–172 或续读。仅为模拟。旧版停办，新版可原地改正。重复、空轮、被拒和作废分别连续超过四次，599.999 秒可用、600 秒仅停无进展组。核旧计时器竞争、其他组和重启。
4. V、H、P 和 Q 核原组账、签收、绑定、receipt 旧身份与迁移夹具。仅新版正例随协议更新，保留旧在途、四次停办及混版反例，禁止减断言。重建无迁移卡及两旧作业各两次、三笔 missing、新作业首次 0 判 27 待验的关联卡。按停办时刻逐组核资格，旧会话隔离、明确拒绝且未采纳可续，未决或静默超时拒。查询不派工，原卡同作业第二次尝试只决定一次。重领包、重签收、重计本组静默，沿用次数和覆盖判重，旧授权与引用不可直接使用。重启、并发、变更、双开关、结算及写回均核。
5. Q 同候选双端类型、构建、分层、共享契约和适用全量回归，按节点交路径、输入、命令、环境、退出码、摘要、失败及未测项。W 按产品清单核包，保留 B0C343F75CD9。沟通转独立 B2 后另按授权核 L2、L3，仅《霜灯夜航》原单、冻结 17 件、原回执与双开关。依原卡从 AC-1 续验 27 项，全过且原审批通过才送达。分列受控和真实组员、进展、反馈修正、返工补证、实物与回执或停因。开发测试不触实单、正式进程、凭据和真实 MCP，不手改游戏或账本、不代签、不开新单。
