# 验收读取与四单续验补充 · 正式交接

2026-12-21，时间按宿主本地记录。承接[节点与证据](2026-12-17-verifier-read-nodes.md) `97733633B2B0` 和[软件候选](2026-12-17-verifier-read-candidate.md) `D32F5829B2C7`。沟通交接[独立复核](../acceptance/2026-12-17-verifier-read-b2.md)切换前版本 `5F634DD6C8F0`，[原始核对](../acceptance/2026-12-17-verifier-read-b2.json) `A14979AD591A`。R1–R6、M1–M3、P1 的隔离软件与正式 L-A 至 L-D 实绩分开记录。

## 换包及启动

Q3 [限定只读预检](../../release-output/verifier-read-1217-check/Q/Q3/precheck.json) `50CC113BB7F1`，四行与 Q0 及原私有副本逐字节相同。核卡号、主体、修订、封印、执行回执、基线、八文件和绑定版本，无在途。未读取剪贴板、启动桥或提交决定。

W2 宿主停机核验后，[旧端清单](../../release-output/verifier-read-1217-check/W/W2/old1.json)和[完整备份](../../release-output/verifier-read-1217-check/W/W2/preserved.json)均为 `3730182AC304`。保留运行时产生的两层 GPU 空日志目录，其余与 17,407 件的原包 `28CC11D1A090` 一致。11:12:44 [同路径切换](../../release-output/verifier-read-1217-check/W/W2/switch.log)，原目录完整保留在 `release-output/slipstream-local-win/verifier-session-1216-backup/`。新版[独立源包](../../release-output/verifier-read-1217-check/W/W2/source1.json)、[暂存](../../release-output/verifier-read-1217-check/W/W2/stage1.json)及[正式安装目录](../../release-output/verifier-read-1217-check/W/W2/installed.json) 17,407 件均为 `1955AA4BD80D`。

11:13:10 [正常启动](../../release-output/verifier-read-1217-check/W/W2/launch.log) `850F9144CAE1`，原路径 `release-output/slipstream-local-win/win-unpacked/ANS Studio.exe`。主进程 13368、应用 2.4.0、直交主机 `E140AB3F3F9E`。无模式选择窗口，在线及授权状态须另经正式入口核实。

[W2 装配报告](../../release-output/verifier-read-1217-check/W/W2/report.md) `4DA3AD2DBA14`、[37 项证据](../../release-output/verifier-read-1217-check/W/W2/evidence-sha256.csv) `56F6321D3DE5` 逐一核对一致。保留新版运行，等待沟通确认客户已复制本次配置再启动 Q 的本机接收程序。

## 正式续验

[客户已复制配置并确认继续](../communication/2026-12-17-verifier-read.md)。Q 本机持有新配置，[启动复核](../../release-output/verifier-read-1217-check/Q/Q4/pre.json)与[预核和决定](../../release-output/verifier-read-1217-check/Q/Q4/decisions.json)记录对应。通过授权 MCP 核完整卡号、原单、项目、作业、候选、自测、当前 retry 及决定摘要后，分别明确选择一次。A 保留旧 discover 的空入口，原始执行回执及主机实物预检另核。表内仅列前缀方便定位。

| 原组 | 卡号前缀 | 候选前缀 | 本地确认时间 | 尝试 | 原项目待验项 |
| --- | --- | --- | --- | --- | ---: |
| A | c9db02ad35da | c3e7bb32dbe8 | 11:21:36 | 4→5 | 19 |
| B | 5e8d0710f497 | 64f87fd7d343 | 11:21:57 | 4→5 | 5 |
| C | c0d0be6f8a8b | a7f0634a2c5a | 11:22:15 | 3→4 | 14 |
| D | e42e96c95013 | fe99b2732eb9 | 11:22:35 | 3→4 | 19 |

四张卡均明确收到应答，机会全部使用。后续仅读状态和核实证据。真实 Claude 执行时，四单均出现正文读取指定结束行超尾后返回实际末行的记录，A 800→639、B 1300→1112、C 880→827、D 1100→916。该观测只代表本次尝试，原先拒绝的请求未留原参。

## Q4 正式实绩交接

[12 份清单](../../release-output/verifier-read-1217-check/Q/Q4/sha256.txt) `931865AC3629` 已逐份核实。[末次原行及落地核对](../../release-output/verifier-read-1217-check/Q/Q4/final.json) `477EFB82547F`、[MCP 交互](../../release-output/verifier-read-1217-check/Q/Q4/mcp.json) `2B64CB77A8A0`、[核对说明](../../release-output/verifier-read-1217-check/Q/Q4/notes.txt) `96746C4C9F54`。每组原批准与失败前缀、旧迁移、上次进度和封印保持不变。四组共 425 次桌面工具调用，45 次 verify_read 均成功。按实际交付顺序重算连续计数，均与落盘一致。

| 原组 | 工具调用 | 成功页 | 通过 / 缺证 / 缺陷 / 未验 | 正式报告摘要 | 系统批准时间 | 落地回执摘要 |
| --- | ---: | ---: | --- | --- | --- | --- |
| A | 146 | 117 | 19 / 0 / 0 / 0 | 44b407ec60f1 | 11:29:05 | 5e5120cf9635 |
| B | 135 | 123 | 5 / 0 / 0 / 0 | f21ba5232cd3 | 11:29:21 | 7e7046690418 |
| C | 89 | 64 | 14 / 0 / 0 / 0 | 01c092b24355 | 11:27:36 | f67360ef983f |
| D | 55 | 50 | 0 / 0 / 0 / 19 | 无 | 未到审批 | 无 |

三张自动送达，合计 38 项通过。A、B、C 均完成 verify_finish，系统依既有 delegated 权限批准，MCP 回读 delivered。逐单复算批准与发布回执，六份落地文件逐字节 SHA 与各自候选相同。Q 未替客户批准。

D 于 11:25:06 停在 attention / issue。第 52–55 次 verify_search 因 id 未通过本次目录可读编号校验而连续未推进，计数 1→2→3→4，未超时。工具反馈应先 verify_list 获取可读编号，正文用 verify_read 或 verify_search，回执用 verify_receipt。无被拒编号原文，无法再区分具体输入。D 尚未提交验收项，无报告、批准、回执或候选文件落地。保留原状，交独立验收复核。
