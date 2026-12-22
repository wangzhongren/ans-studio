# B2 · T3 · 查询签收软件及本地包通过，原单在 AC-4 超时，未送达

签收契约、恢复资格与交付校验涉及多层，核写集、类型、分层、共享契约、适用全量回归和装配。以本轮组合候选为准，旧测试仅作对照。桌面回归保留四项既有失败。**《霜灯夜航》原单已判 3/27，三项均为缺证，待验 24 项。** 软件和独立包验证与文末原单实绩分列。

[客户确认](../communication/2026-12-22-review-ack.md) · [P1.2](../planning/2026-12-22-review-ack.md) `8F1DF9F5719E` · [B1](2026-12-22-review-ack-b1.md) `67F656BDBB25` · [T1.1](../scheduling/2026-12-22-review-ack.md) `74739A724E10` · [增量 1 及节点交接](../scheduling/2026-12-22-review-ack-nodes.md)。增量按沟通记录确认时 `E6A9983CABD1`，仅补两件测试。短码为 SHA-256 前 12 位。验收主上下文顺序复核，证据共用候选、套件和工单回放，未分包。未操作实机或原单。

## 候选、原始输出和限制

- **K** 为 Windows x64、Node v24.22.1，`94a552ab5867786fe89cfe538b08e3e89cfcaaf2` 加[工作树清单](../../release-output/review-ack-1222-check/Q/candidate.sha256) `04175AEB16E7`。与组合开始相同。核 Git 变更及未跟踪文件 56/56。对照前版，25 件沿用，20 件产品和 11 件测试增改均在指派内。复算[产品](../../release-output/review-ack-1222-check/Q/product.sha256) `CB3A59C0C3B0` 632/632、[全树](../../release-output/review-ack-1222-check/Q/tree-final.txt) `243AC92E4D3C` 1480/1480。核桌面经编排调用服务、运行时区分签收和待签拒绝、服务核三次历史和封印。[静态导入增量](../../release-output/review-ack-1222-check/Q/layers.txt) `778858EF0FC8` 无新增违规，未覆盖全部动态调用。
- **Q** 为测试角色。[回归汇总](../../release-output/review-ack-1222-check/Q/summary.txt) `4E02E0E02651` 对照 14 套原始输出及同名 `.cmd.txt`、`.exit`，摘要、命令摘要和退出码均相符。两端类型、构建、差异、交接、分层和双语守卫退出 0。用临时项目和账本，真实工具、主机和文件读回，模型用受控响应。套件重叠，分别计数。
- **Q1** [新增直交](../../release-output/review-ack-1222-check/Q/ack.txt) `B07F4D6469E6` 11/11。**Q2** [原四套](../../release-output/review-ack-1222-check/Q/four.txt) `F5344D8F7836` 23/23。**V** [编排和证据](../../release-output/review-ack-1222-check/Q/pv.txt) `DFBE7D7D7890` 87/87，**L** [旧卡定值](../../release-output/review-ack-1222-check/Q/l.txt) `B9FA2D55B080` 3/3。**U** [界面、契约和运行时](../../release-output/review-ack-1222-check/Q/ui-final.txt) `257AFAC2359B` 639 过、11 跳。**A** [三端](../../release-output/review-ack-1222-check/Q/adapters-final.txt) `DB4A599D2518` 356 过、1 跳。
- **D** [桌面回归](../../release-output/review-ack-1222-check/Q/desk.txt) `A82B63C19E77` 1387 过、4 败、2 跳，退出 1。与[前版](../../release-output/review-team-1222-check/Q/desk.txt) `4CD61251B377` 对照，创世授权、ShellGate、demo 停止、preload 桥的位置、名称、错误和断言值相同。四项均在本次直交签收路径外，相关签收及恢复另有直接验证。保留失败，跳过不计通过。
- [首次联合预检](../../release-output/review-ack-1222-check/Q/pre-four.txt) 首返组为 chain，旧断言期望 entry。Q2 按测试文件串行复测，保留用例内并发和原断言，联合消费项目两验收组实际重叠 2170 毫秒。首返顺序的时序风险仍在。[首次三端](../../release-output/review-ack-1222-check/Q/adapters.txt) 旧 Claude echo-edited 回环连接重置，复测和终轮通过。Codex Chat 缺签收以缺正文结束模拟，错配从核心注入。均未验证在线模型。

## B1 逐项判断

| ID | 标准 | 所需证据 | 实际证据 | 候选 | 产出 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 待签时只拒后笔 | 真实调用、回显、重放 | A 四条传输路径，U Ack rule，D 1164–1165 | K | Q | Pi、Codex Chat 和 Responses、Claude 受控响应接真实工具与桌面会话。异号查询和预交拒绝，首笔仍可签收。之后同号同参只返原拒绝，无新判断、调用或输入，新号可交。 | pass |
| A2 | 只读失联可补查 | 作废、隔离和重签 | A drop、disconnect、interrupt，D 1166–1169，Q1 | K | Q | 收轮缺回显和断流未收轮均测。确认隔离、作废入账后重领本项，原结果不授引用。重查目录，旧引用和迟到回写拒绝，新材料签收后提交。 | pass |
| A3 | 提交或来源不明须停 | 停因、已存数和后续动作 | A，Q1 unsigned 至 unsettled，D 1169 | K | Q | 未签包、不能隔离、身份或内容明确冲突均停。提交回执不明、已签未收轮各保留 1 个已存判断，无补查、报告或写回。另一组已判 AC-2 保留。 | pass |
| A4 | 同项反复补查，保留期限和判重 | 作废、增量、连续数与截止时间 | D 1166–1169，Q1 new、linked、stalled | K | Q | 6 次作废均对应独立隔离，有新进展可继续。重放、换会话不清零，认领起 600 秒截止不变。连续四次无进展停本组，不再开会话。 | pass |
| A5 | 组间隔离与兼容 | 重启、混版、撤权和历史 | Q1、Q2、U、V，D 1174 | K | Q | 重启不猜在途签收，失效授权阻断，邻组及已结项保留。V2 和旧 V3 按原规则，改写历史、降级或混版拒绝。五工具不扩权。 | pass |
| A6 | 累计输入只记账，分页不截断 | 逐笔字节、原文、重放与结算 | D 1170–1175，Q1，L | K | Q | 正好 96 KiB 仍可查和交。三项分页新旧样本累计 249,076 和 292,037 字节，恢复后结算。Q1 新项 257,476 字节，关联二次尝试 4,951 加 257,522 为 262,473 字节。核三页内容摘要、逐包和逐笔计数、项间轮换、报告与篡改拒绝。40/48 KiB 用于分片。 | pass |
| R1 | 仅合格原卡可续 | 三次历史、授权、原卡及反例 | Q1 linked、delegated，D ack retry，L | K | Q | 夹具首次认领前还原旧版关联作业标识，原卡仅退回和结束。目录已签，末笔搜索未签，0/27。查询无派工，资格不看剩余额度。历史、停因、候选、授权、提交、计数、在途等 12 类反例拒绝。 | pass |
| R2 | 仅同一作业第二次尝试 | 决定、封存、重启与重核 | Q1、L，D 1317 | K | Q | 关闭委托不代选，开启仅推荐 retry。并发一笔，原作业两次旧账不动，目标首次封存后使用新规则。L 分核旧作业 68,410 与关联首次 34,904 字节。Q1 独立夹具字节见 A6。再次失败保留原卡，无第三次或再迁移。 | pass |
| D1 | 原审批与独立全项验收 | 报告、审批和文件读回 | Q1、Q2、V | K | Q | 普通及联合流程、混合返工补证和复验通过。未全过或授权不符不写。受控客户与委托样本各 1 人，换会话不增人数，各 27/27，获批后读回 exercise.cjs 和 rate.cjs。 | pass |
| L1 | 保留原包并核新副本 | 清单、启动与加载 | 下节 W | K 对应包 | 装配 | 核 17,412 件，隔离启动 19/19，核 20 件加载。 | pass |

## W · 本地 Windows 包

[装配报告](../../release-output/review-ack-1222-check/W/report.md) `39A5F6590B23` 及[证据索引](../../release-output/review-ack-1222-check/W/evidence-sha256.csv) `9C37C4F6EA00`，复算 47/47。新旧均为 2.4.0。原包前后清单 `969F519E362F`。核[新副本清单](../../release-output/review-ack-1222-check/W/candidate.json)与[启动后清单](../../release-output/review-ack-1222-check/W/post-smoke.json)均为 `A4D769CB8BACEF056079E960573DC79889029AEC88F9DCFC313482014E8EF9CF`。独立逐件复算 `release-output/review-ack-1222-win/win-unpacked/`，无不符或额外文件，主机 `730D39945A55`。

[隔离启动](../../release-output/review-ack-1222-check/W/smoke.log) `C24B6DB43778` 及[界面](../../release-output/review-ack-1222-check/W/smoke-gui.json) `BF22A0E362DD` 核新包入口，无加载和控制台错误。[加载记录](../../release-output/review-ack-1222-check/W/loaded.log) `8EB5F3271D88` 中桌面入口命中 15 件改动，另显式导入 5 件适配器。[依赖探针](../../release-output/review-ack-1222-check/W/deps.log) `D450C004F0C5` 为合成传输，Codex 临时 PATH 别名告警，版本查询成功。回退须先停派，隔离不兼容未结记录，保留历史和已送达结果。

## L2、L3 · 《霜灯夜航》原单实测

2026-12-22 北京时间，核[沟通的切换及实测记录](../communication/2026-12-22-review-ack.md)与[上轮身份](2026-12-22-review-team-b2.md)。独立验收仅只读核对进程路径、开关、冻结实物及 SQLite 中指定原单的 `delivery.data`，未提交决定、重启客户端、修改原单或重跑游戏测试。12:08:52.084 最终单行 SHA-256 为 `f63bc01c71a2133893d94e903f3ce74790c627b393312d7991adbd7e76c76233`，验收组封印复算相符。

- 原单 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c`，修订 `change-f9833618-794e-4f14-b443-11e83595ed11`。
- 关联作业 **J** `80a969ff-d4a8-851d-9fe3-0181b4bb28e0`，冻结候选 **G** `a87ce3442fb0d461a264a0fc9166385db64006a34f32eac411c94d7595481357`。

| ID | 标准 | 所需证据 | 实际证据 | 候选 | 产出 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L2 | 正式版本、设置、身份 | 进程、偏好、快照和实物 | 切换记录、原路径文件、judgeSwitches、integrated.snapshot 和 blobs | K、G | 沟通、独立验收 | 五个进程路径均为原位置 slipstream-local-win/win-unpacked/ANS Studio.exe，主机 `730D39945A55`，会话 `DBDF2AC6B95A`。两开关均开启。快照与 17 件实物大小、摘要相符。 | pass |
| L2 | 同一关联作业只续一次 | 决定、关联及历史 | J、旧账、verifierReviewRetry | G | 直交账本 | 旧双封印、双向关联、首次封印和授权摘要相符。11:57:52.939 受托决定 retry 一笔，J 进入第 2 次尝试，ackRule=1。旧作业 68,410 字节独立保留，J 首次 34,904 字节继续累计。 | pass |
| L3 | 人数、签收、进展与停因 | 组、包、调用、提交、期限 | J 的 review-all、failures 与最终账本 | G | 直交账本 | 计划 1 人，实际 1 人，峰值 1。AC-1、AC-4 各记录一次 waiting-delivery，原查询后续签收，成功调用无缺签，作废 0 次。AC-1 至 AC-3 均提交 missing、回执签收并收轮。AC-4 包已签、未收轮。12:07:52.989 达 600 秒期限，12:07:53.036 记 timeout。 | pass，已核实留卡原因 |
| L3 | 正式送达 | 全过、审批、回执和文件 | 原单无 verification、publication、receipt，Game 仅 .ans | G | 直交账本、独立验收 | 无后续返工候选，无活动作业，无正式写回，卡片仅退回与结束。 | not applicable，未达到全过及审批前提 |

按项累计输入依次 86,266、46,473、45,895、56,975 字节，连续无进展数均为 0。实际停因为期限届满。本单未触发查询作废或跨过单项 96 KiB，相关结果见隔离样本。未发起第三次尝试。

### AC-1 有集成回执，验收包为何仍缺证

1. AC-1 约定 `module-shell`、`command-receipt`，归 `rules-impl / rules-owner`。本修订所属作业 `c0671c26-78fc-4cf9-8b06-a434cd82ba6e` 的 51 条命令记录均无已绑定的测试入口。其 `tests[42]` 摘要 `24776F4471B9`，虽有四项通过输出，但只记录 12 件输入，其中 SceneRenderer.cs、RenderAssertions.cs、test/selftest.py 与 G 不同。该入口也不在本工作项五条授权路径中。[入口登记](../../src/pipeline/orchestration/run-role.ts#L1623)只收本角色获准路径，[验收取证](../../src/service/direct-delivery/reports.ts#L548)跳过无入口记录。
2. 同修订同契约的 `integration-selftest / selftest-owner` 作业 `44bd4979-99a7-4d00-b356-01cd5dcb2711` 有匹配 G 的 `tests[10]`，回执摘要 `4D023017FC53`，stdout `3414BD841872`。17/17 输入一致，test/selftest.py 退出 0，写审计通过，输出未截断。第 12–15 项分别核默认向上、当前方向、松键沿上次航向、冷却拦截及恢复，期望与实值一致。断言文件摘要 `B4F1C64B766B` 与候选相符，末次汇总 93/93。
3. [证明筛选](../../src/service/direct-delivery/reports.ts#L839)只取同工作项同角色的作业。[回执装配](../../app/desktop/direct-delivery-session-receipts.ts#L46)对 module-shell 不附加其他项结果。因此 AC-1 没有可送入[材料包](../../app/desktop/direct-delivery-evidence-package.ts#L51)的执行证明。保留原判断，不把集成测试结果代签为本项通过。此核查范围仅 AC-1，未据此推断 AC-2 或 AC-3 原因。
