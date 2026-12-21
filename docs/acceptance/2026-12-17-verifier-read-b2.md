**T3 变更** · 计数、恢复及一次性决定影响原卡和写回，核类型、分层、主机与运行时联测、隔离整包及适用全量回归。旧记录仅作输入和失败对照，变更路径依本轮证据复判。

# 验收读取与四单续验补充 B2

**结论**　R1–R6、M1–M3、P1 在下列候选上 pass。隔离复演 57 项通过。正式实测 A、B、C 自动送达，D 停在验收问题卡，需决策。正式 38 项通过、19 项待验。独立验收只读复核，未启动或连接正式服务、发决定或改账本。

按[客户确认](../communication/2026-12-17-verifier-read.md)的[补充 P1.1](../planning/2026-12-17-verifier-read.md) `5C3702C4A2D8`、[B1](2026-12-17-verifier-read-b1.md) `92C22AD383D8` 和[项目法案](../../角色卡/项目管理/docs/project-rules.md)核[节点交接](../scheduling/2026-12-17-verifier-read-nodes.md) `97733633B2B0`。任务编号 1217，构建日志日期 2026-12-21。[原返工](2026-12-17-verifier-read-rework.md)的双上限说明只适用于旧规则。

## 共用候选和证据

以下均为 SHA-256 前缀。[独立核对记录](2026-12-17-verifier-read-b2.json) `A14979AD591A` 保留完整摘要、逐组比对与整包计数。[软件清单](../scheduling/2026-12-17-verifier-read-candidate.md) `D32F5829B2C7` 的运行 10 件 `507606188E54`、测试 6 件 `8C6BCAA8EC48`、合计 16 件 `6719DB1D00E7`、含说明 23 件 `8690FC750777` 均按路径排序重算。运行十件与包内逐一相符。

证据相对[本轮目录](../../release-output/verifier-read-1217-check/)。逐条核对桌面窗口 V/sha256.log `848E7BB0F125` 4 项、F/sha256.txt `DF111D9A4B52` 4 项、H/sha256.txt `E6F5F601E51F` 45 项，测试 Q/sha256.txt `DAD74F707CB9` 47 项，装配 W/evidence-sha256.csv `44D8D0EF072C` 68 项，均吻合。各行引用下列同候选记录。

- F 的 [05-dispatch](../../release-output/verifier-read-1217-check/F/05-dispatch.txt) `11A58D3ECEC7` 21/21 和 [07-port](../../release-output/verifier-read-1217-check/F/07-port.txt) `9BD4E41D1C66`。H 的 [11-all](../../release-output/verifier-read-1217-check/H/11-all.txt) `4B3D2762DAA1` 288/288 含治理工具和主机保存，受控提供方。H 初次类型、重复提交夹具及旧断言失败保留于 04、09、10，复测用 11、12。
- V 的 [sample3](../../release-output/verifier-read-1217-check/V/sample3.log) `58481D5EED25` 与 [all1](../../release-output/verifier-read-1217-check/V/all1.log) `56C4F8D02357` 62/62。Q0 的[原行摘要](../../release-output/verifier-read-1217-check/Q/q0-readonly.json) `C3F1C46658B3` 及 Q2 的[包内复演](../../release-output/verifier-read-1217-check/Q/q2-package1.txt) `16B7F3798FE1`。
- W 的[报告](../../release-output/verifier-read-1217-check/W/report.md) `1D735010FD35`、[命令](../../release-output/verifier-read-1217-check/W/commands.txt)和[整包清单](../../release-output/verifier-read-1217-check/W/candidate.json) `1955AA4BD80D`。Q 的[命令](../../release-output/verifier-read-1217-check/Q/commands.txt)、同名 exit 和[对照](../../release-output/verifier-read-1217-check/Q/comparison.json) `8B49301F8A70`。

## 软件和隔离复判

| B1 标准与所需证据 | 原记录及实测 | 判断 |
| --- | --- | --- |
| R1 已授权正文实际行界与 UTF-16 偏移 | F、H 工具入口。六行读 4–99 实回 4–6，第 7 行提示 1–6。尾 LF 有空行，空文件仅首行偏移 0。逆序、非法整数、拆字符拒绝。 | pass |
| R2 分页和证明范围 | F 的 01-old.json、02-new.json 同为 `C68F43A1585A`。F、H 覆盖中文长行按实际范围续取、48 KiB 上限和终页，空读、伪造、越界引文无法举证，搜索、回执通道和提交仍校验。 | pass |
| R3 格式拦截与桌面待办 | F 入口先拦空 items、line=0，六次到桌面中一次成功、五次给字段动作。H 双语、目录、搜索、回执、混合与空转验证仅计实际桌面请求，未发号不透露对象范围。 | pass |
| R4 连续计数与去重 | H alternating 实为 1→0→1→0→1→0→1，随后可交项和总结。确认新非空目录、命中、正文、回执及采纳会清当前纠错与过期反馈，保留历史。换调用号或关联项重复取页不清零。 | pass |
| R5 一次结算 | H mixed-stop 依次空读、重复、进度、未交付收尾为 1→2→3→4 停。无命中、空转不清零。准备不计，同请求重放、重复确认和迟到确认不能重计或激活旧引用。 | pass |
| R6 保存、恢复、十分钟期限及边界 | H R5–R6、Q 会话定向。恢复保留已存、待办、连续数与最近原因，同尝试不延时。截止、取消、撤权、漂移及校验失败停办。旧卡无自动重开。 | pass |
| M1 迁移资格、旧轨迹与实物 | Q0、V、H、Q2。四组原封印逐项相符，旧成功页 11、8、3、6，均拒绝 4 次、连续 1、采纳 0。核成功页和拒绝元数据，删改摘要、结果、次序或伪造均拒绝。旧拒绝无原参，无法认定超尾。 | pass |
| M2 身份重核及显式决定 | V 每组 12 类反例，H、Q2 两阶段卡号、候选、尝试和决定摘要一致。无推荐时由授权 MCP 显式 retry。错卡、旧摘要、超时、禁止、在途、实物漂移、撤权与已决等均有拦截。A 修订为空。 | pass |
| M3 原子保存、一次预算与重启 | H 两代旧包生成零项和一项已存样本，重放有效项、保留历史，再停不续。Q2 A 入队重启，B 领取后首存前重启保留原期限，D 并发仅一份获准。四组均拒重复，尝试仅增一。 | pass |
| P1 完整包、加载、审批及写回 | W、Q2。独立遍历 2,585 目录、17,407 文件、1,258,697,948 字节，路径、大小、哈希差异为零。W 19 项 GUI 检查，入口载入 435 件。Q2 包内载入 397 件，另核九个关键文件。四组隔离通过 19、5、14、19 项，各两件写回及独立报告、回执。受控 Claude 提供方和模拟审批。 | pass |

## 适用范围和遗留失败

Q 主进程与渲染类型、分层复测 q2-layers2 和差异检查退出 0。首次分层探针 API 错误、受限写回失败和停滞记录保留。以下 Q/q2-*.txt 套件有重叠，分列通过、失败、跳过。

| 记录 | 通过 / 失败 / 跳过 | 影响 |
| --- | --- | --- |
| session-native `71B446E6B9FA` | 58 / 0 / 0 | 本轮定向通过 |
| t3-native `8F3FF574E60C` | 1350 / 4 / 2 | genesis-bootstrap:151、operator-channel:299、p0-halt-and-images:144、shell-escalation:486 与上轮相同 |
| ui `5E5E665C8B6D` | 457 / 0 / 8 | 跳过项未验证 |
| electron-native `F413A540CCAE` | 11 / 1 / 0 | durable-workflow:161 原任务抽屉缺 mcp:workbench-read |
| adapters-native `6387EE54F4DA` | 643 / 2 / 2 | Pi injected-runtime:185、193 创建符号链接 EPERM，同 pi-baseline `AAA1F3816A18`，两项实际行为未验证 |

七处失败与对照位置和首错一致，保留失败判断。上述失败未阻塞本轮限定四卡的独立 MCP 路径。Windows x64、2.4.0、Electron 44.7.0，包内 Node 24.21.0。原 builder 漏 Codex 原生和部分 Pi 依赖，W 按锁定版本补齐后复测。仅使用[完整目录](../../release-output/verifier-read-1217-win/win-unpacked/)及对应清单，EXE 与旧版相同，直交主机应为 `E140AB3F3F9E`。

## 正式复测 · 2026-12-21 北京时间

切换前 B2 版本 `5F634DD6C8F0` 已确认隔离通过，四单当时均待取证。W2 [现场报告](../../release-output/verifier-read-1217-check/W/W2/report.md) `4DA3AD2DBA14` 记录退出、备份和同路径切换。[实装清单](../../release-output/verifier-read-1217-check/W/W2/installed.json) 重算与 W1、Q2 同为 `1955AA4BD80D`，实际主机 `E140AB3F3F9E`。测试组 [Q3 预核](../../release-output/verifier-read-1217-check/Q/Q3/precheck.json) `50CC113BB7F1`、[Q4 决定](../../release-output/verifier-read-1217-check/Q/Q4/decisions.json) `E031818FFA83`、[客户端轨迹](../../release-output/verifier-read-1217-check/Q/Q4/mcp.json) `2B64CB77A8A0`、[正式终态](../../release-output/verifier-read-1217-check/Q/Q4/final.json) `477EFB82547F`、[说明](../../release-output/verifier-read-1217-check/Q/Q4/notes.txt) `96746C4C9F54`。逐条重算 Q4 [清单](../../release-output/verifier-read-1217-check/Q/Q4/sha256.txt) `931865AC3629` 的 12 份文件一致。

[独立现场核对](2026-12-17-verifier-read-live.json) `D269CCF5BF17` 适用于下表四行。以 SQLite mode=ro 和 PRAGMA query_only=ON 按请求号和工单号取得项目键，再三者合查。四条原行哈希均与 Q4 相同。核原工单、修订、作业、候选、旧决定及失败前缀、旧迁移、前次完整封印、业务自测回执和八份冻结实物。逐一重算原卡号，核 check 与 renew 决定摘要相同，原作业各仅一条 MCP retry、一次增号，随后只有只读查询。运行时为 Claude，未核具体模型。

| B1 原卡 / 候选前缀 | 尝试，续验至批准或停卡 | pass / missing / defect / 待验 | 报告摘要 / 送达回执或卡点 | 实际送达判断 |
| --- | --- | --- | --- | --- |
| L-A c9db02ad35da / c3e7bb32dbe8 | 4→5，11:21:35–11:29:05 | 19 / 0 / 0 / 0 | 44b407ec60f1 / 5e5120cf9635 | pass，自动送达 |
| L-B 5e8d0710f497 / 64f87fd7d343 | 4→5，11:21:55–11:29:21 | 5 / 0 / 0 / 0 | f21ba5232cd3 / 7e7046690418 | pass，自动送达 |
| L-C c0d0be6f8a8b / a7f0634a2c5a | 3→4，11:22:14–11:27:36 | 14 / 0 / 0 / 0 | 01c092b24355 / f67360ef983f | pass，自动送达 |
| L-D e42e96c95013 / fe99b2732eb9 | 3→4，11:22:33–11:25:06 | 0 / 0 / 0 / 19 | attention，issue 卡 6c1e8d7e92a0 | fail，未送达，需决策 |

A、B、C 共 38 项，逐项核已采纳状态、提交和总结与正式报告及留存证明一致。原决定中各有一条 delegated / approve，均在 retry 之后。重算 v2 报告摘要、发布摘要、绑定验收作业的批准号和发布目录绑定的送达回执。三单均已关闭为 delivered，六份目标文件逐字节与冻结实物相同。D 无报告、批准、回执或目标文件。分类共自动送达 3 单，需决策 1 单，已有缺证或缺陷结论而未通过 0 单。D 未验项保留待办。

### 工具、补证和连续计数

按调用号核 425 次请求及签收。下表依次为 list / read / search / receipt / progress / submit / finish 调用次数，含拒绝。截尾列只计实现与测试两份实物，逐件按冻结字节的 LF 数加一核对。

| 组 | 七工具调用 | 签收证据页 | 拒绝与后续进展 | 实现及测试请求 end → 实际末行 |
| --- | --- | ---: | --- | --- |
| A | 1 / 8 / 105 / 5 / 0 / 26 / 1 | 117 | 回执 2、提交 7 次拒绝，第 7 次从连续 2 清零，补证后采纳 19 | 800→639，1500→1378 |
| B | 1 / 14 / 106 / 2 / 2 / 9 / 1 | 123 | 提交 4 次拒绝，第 23、132 次均从连续 3 清零，采纳 5 | 1300→1112，1100→1010 |
| C | 1 / 14 / 45 / 6 / 1 / 21 / 1 | 64 | 回执 2、提交 7 次拒绝，第 67 次从连续 2 清零，采纳 14 | 880→827，1700→1588 |
| D | 1 / 9 / 42 / 3 / 0 / 0 / 0 | 50 | 第 5 次回执 end 拒绝，第 6 次新回执清零。末四次搜索均拒绝 | 1100→916，1600→1473 |

45 次 verify_read 均成功并确认交付。八次实现或测试文件超尾均到真实末行，另八次其他正文页实际 end 小于请求 end。旧尝试失败原参缺失，仍无法断言旧因。以非空签收页摘要去重、采纳和总结重算每步连续数与当前纠错，逐步与 Q4 一致，期末与正式封印相符。

D 第 52–55 次 verify_search 连续四次被拒，未推进数 1→2→3→4，实际纠错 4，作业外层封顶 3。四次反馈均有 19 个待验编号，字段 id，原文为「id 须为本次目录已发给你的可读编号。」「用 verify_list 获取编号，正文用 verify_read 或 verify_search，回执用 verify_receipt。」第四次即停，停因保留次数和最近原因，未超时、无再次签发。四次只有绑定参数摘要及结果记录，无原始参数。按[拒绝分支](../../app/desktop/direct-delivery-explore-evidence-pages.ts#L168)，无对应文档、未发号或对回执使用搜索都可触发，无法确认具体编号、对象或原因。该停卡符合 R3–R6 与 M3，未发现需推翻软件结论的证据。
