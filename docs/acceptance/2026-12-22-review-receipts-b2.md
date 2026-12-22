# B2 · 跨项回执、按进展验收与原卡复核

**本次变更的隔离验证和 Windows 独立包通过。桌面全套仍有四项既有失败。原单尚未续验，未核本轮送达。** 依[客户 13:49 追加指令](../communication/2026-12-22-review-receipts.md)，先提交并推送当前分支的 ANS Studio 更改，确认远端后再切换实测。该指令更新了 B1 的推送限制，不含合并、发布或替客户审批。

[P1.1](../planning/2026-12-22-review-receipts.md) `32BA394FFD2E` · [T1.0](../scheduling/2026-12-22-review-receipts.md) `546CE61CDB36` · [B1](2026-12-22-review-receipts-b1.md) `EA386436702C` · [交接节点](../scheduling/2026-12-22-review-receipts-nodes.md) · [测试变更包](../../角色卡/测试/docs/change/2026-12-22-review-receipts.md)。T3，独立验收顺序核同一组合候选、受控回放和实物。下列短码均为 SHA-256 前 12 位，证据路径相对[本地记录目录](../../release-output/review-receipts-1222-check/)。

## 复算范围与回归

- Windows x64，Node 24.22.1，Python 3.12.10，Framework64 v4.0.30319 csc。基线 `94a552ab5867` 加 [Q/candidate.sha256](../../release-output/review-receipts-1222-check/Q/candidate.sha256) `295661BAA535`。按 git diff HEAD 与未跟踪清单核 app、src、test 64/64，与 final-start 一致。逐文件复算 Q/tree-final.txt `C1308624A82C` 1,483/1,483、Q/product.sha256 `584A90212EAE` 633/633。
- 测试角色 Q 使用临时项目和账本、真实桌面主机、受控角色响应与时钟。[Q/summary.txt](../../release-output/review-receipts-1222-check/Q/summary.txt) `BCABD65874B0` 的 16 步逐一对照同目录同名 .cmd.txt、.txt 摘要和 .exit。除 desk 退出 1 外均为 0。双端类型、构建、差异检查、静态分层和交接通过，构建有分块大小及动态导入提示。guard 24/24，ui-final `D8A63BCF8307` 695 过、11 跳。重叠套件不相加，跳过不计通过。
- [Q/desk.txt](../../release-output/review-receipts-1222-check/Q/desk.txt) `3BDC290ABF2A` **fail**，1,410 项中 1,404 过、2 跳、4 败。逐项对照[前轮](../../release-output/review-ack-1222-check/Q/desk.txt) `A82B63C19E77` 的位置、名称、错误与断言值，均一致。genesis-bootstrap:151 创世授权缺 prepared API，operator-channel:299 ShellGate 会话开启和 p0-halt-and-images:144 demo 停止均期望真、实际假，shell-escalation:486 preload 桥检查期望假、实际真。四项保留给原属主跟踪。本轮变更的回执、时钟及续验路径另有直接验证，未见新增失败。

## 对照 B1 的受控证据

表中 Q 路径取上述终轮。C 为 [Q/cs3.txt](../../release-output/review-receipts-1222-check/Q/cs3.txt) `B1EDC16FAC10`，M 为 [Q/e7.txt](../../release-output/review-receipts-1222-check/Q/e7.txt) `945E7EE51B56`，各 1/1。H 为 [Q/history.txt](../../release-output/review-receipts-1222-check/Q/history.txt) `5B7CB8C944BC`，2/2。D 为 desk 中对应的通过用例。C、M 各两名受控实施者、一组验收，临时样本均实际编译，输出按样本目标填充。H 两例各一组。

| 项 | 所需事实、来源与核验结果 | 判断 |
| --- | --- | --- |
| E1 | C、M 实现项无入口，集成各两笔 66,870 字符。仅入口不符的 51082E505326、EC5D4DEA3C3E 被排除。17 件相符的 BCF0348BC86F、5FB0C9B20CA0 分别对应输出 17742814F902、2BFFBB7EBF1B。原件另列。 | pass |
| E2 | C、M 各两次审批，追溯实际执行者、入口、输入、调用和审计。D 的 receipts B、stale joint、V3 handback 及 B/joint-1.txt 778D763294E0 核跨项、缺输入、损印、过期和未授权来源。去掉联合证明，普通证明仍可用，联合缺证。 | pass |
| E3 | D 的独立出具方、失败可见、原登记重读和受限重放，配合 Q/four.txt B7B421868A44 的失败后重测。冲突不能凭等长或同名消除，变更回执重新验受影响项，稳定独立组保留。 | pass |
| E4 | C、M 的 metadataOnly 均变更指纹，包无断言正文，搜、读、重放均拒。D 覆盖无提示发现、来源、输出分页、跨组隔离和签收引用。 | pass |
| E5 | C、M 各四项普通判断，每项四条引用。C 同一执行按 Compass、Route、Factory、IRoute 核 16 条，M 双 Python 模块核 8 条，缺模块拒绝。D 与 F/compiled-joint-all.txt D2A387A45E3A 核动态入口、真实接收者、实值、完整通道、断链与拼接。两例均 6/6，批准后各读回 17 件。 | pass |
| P1 | Q/adapters-final.txt 1879EC24F786，408 过、1 跳。A1、A2、A3 的 Pi、Codex 双传输、Claude 各以受控时钟单轮 4,193 秒，间隔 599 秒签七页。D、S/final.txt 2A88657A5AC4 核唤醒复查、进展组继续和静默组独立超时。 | pass |
| P2 | S 与 D 的 receipt-v1 组时钟核重复不刷新、第四次无进展停本组、重启沿原计时、迟到不写。Q/cs1.txt 的重复取证确实触发停组，C 先查新增位置再核少一模块拒绝，保留反例。 | pass |
| P3 | Q/tools.txt 2544FBBB28B3 120/120、Q/ack.txt 73FCD2A1A90E 11/11 与 D 核签收、断流补查、分页、未决提交隔离、撤权取消、旧限与混版拒绝。未请求线上模型。 | pass |
| R1 | H 两案覆盖既有迁移和普通旧超时。前三项 missing 已签且收轮，AC-4 只读已签未收轮。D 的 receipt review 重放四次旧尝试。历史、封印、未决、租约、候选、未到期或已送达等反例拒绝。 | pass |
| R2 | H 与 D 的原卡及关联重放，每案并发决定一成一拒。旧作业封存，关联独立新作业，重启不重复登记，撤权拒绝，恢复授权审批后两件读回。 | pass |
| R3 | H 两案均从 AC-1 重核至 AC-27，未复用旧缺证。Q/four.txt 的旧版、回执已变与未变静态组对照，后者复用 AC-4 且新增轮次为零。 | pass |
| D1 | Q/four.txt 25/25、D、H 核分组并行、原属主返工、入口限制、自动开关、授权及审批。临时项目写回回执 C 为 186C0A52121B，M 为 AB4284CE2638，H 为 DEF09F9AFC13、7357146CC796。 | pass |

## 原件只读兼容性

仅查《霜灯夜航》原单 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c`。独立验收用 Node 内存脚本调用 SQLite readOnly 取 delivery.data `F63BC01C71A2`，按 integrated.snapshot `A87CE3442FB0` 逐件验 17 个冻结 blob 的长度、摘要及文本往返。原 tests 元素按 JSON.stringify 取摘要。两次 stdout 均长 66,870，旧 `846B32F95EC6` 仅 test/selftest.py 不合，现 `4D023017FC53` 全合，stdout `3414BD841872`。与[沟通采样](../communication/2026-12-22-review-receipts.md)一致。

用终版链 `37A91CC2BB66` 复核，退出 0。sessionEvidence 按新规则仅给本地冻结材料，27 项均只见此笔有效执行。对 AC-1，以 RunRules.cs 765–790、RulesAssertions.cs 42–150、TestHarness.cs 97–127 和 stdout 86–89 各完整行逐条核 [12] 至 [15]。compiledReceipt 传与不传原 argv 都为真，validateCitations 四次返回验证文本。只给首个 Case 45–64 时仅 [12] 命中，后三条均拒绝。此项只确认原件可引用，未运行游戏、发起续验、签收或提交判断。其余 26 项只核可见性，尤其未核实原单 AC-19 十模块能否全部证明。

## 装配和实测边界

- **L1 pass**。装配角色 [W/report.md](../../release-output/review-receipts-1222-check/W/report.md) `E0C859011A26`、W/commands.txt、W/evidence-sha256.csv `BA3F17CF6510` 的 47 件复算相符。复制退出 1 表示成功复制，其余检查退出 0。独立逐文件复算 [新副本](../../release-output/review-receipts-1222-win/win-unpacked/) 17,413 件、1,259,031,079 字节，符合 W/candidate.json 与 post-smoke.json `B0C343F75CD9`。产品清单 633 件中仅 vite-env.d.ts 按既有规则不入包。旧包前后清单 `A4D769CB8BAC` 一致。
- W/smoke.log `FDF30219EFAB` 隔离启动 19/19，主机 `02ACE368D3CD`。W/loaded.log `006DAE19CCFC` 在同一 EXE 的 Node 模式经接口加载 21 件、显式导入 5 件。W/deps.log `B0A4C6EA16E9` 核 Electron 44.7.0、Node 24.21.0 和三端合成请求。临时 PATH 别名创建受限，Codex 仍返回版本。无正式模型实测。
- **L2、L3 insufficient evidence**。待远端确认后核正式进程、两个开关、原卡资格及关联新作业。另记实际人数、各项独立引用、返工与复核、审批、写回及送达，或停项及原因。此前的[三项缺证与 AC-4 超时](2026-12-22-review-ack-b2.md)仍是旧记录。
