# 验收读取与四单续验补充 · 节点与交接

2026-12-17 · T3 变更 · [沟通记录](../communication/2026-12-17-verifier-read.md)已确认[补充 P1.1](../planning/2026-12-17-verifier-read.md) `5C3702C4A2D8`、[增量指派 V1.0](2026-12-17-verifier-read.md) `6D403CC05989` 和实施指令。[B1](../acceptance/2026-12-17-verifier-read-b1.md) `92C22AD383D8`。[原返工](2026-12-17-verifier-read-rework.md) 79 份 `E423FB6B5FB6`，原两项[复核](../acceptance/2026-12-17-verifier-read-rework.md) `46B92229B035`。保留 e20aa9dc 及本地所有既有改动和上轮包。每个节点仅用指派表同名角色的完整排他写集，含路径和用途限定。下表列角色卡、第 1 节及 YAML 文件 SHA-256 前 12 位。

| 节点 | 已核角色版本 | 输入、职责及依赖 |
| --- | --- | --- |
| Q0、Q1、Q2、Q3 | 测试 452CEE435B7F / 9A2EBA3FC842 / 3C8F7E0E34D4 | Q0 仅原授权四单只读及脱敏证据。Q1 基于 Q0 与新契约准备隔离复演、客户端和防重复反例。Q2 合并后复测 R1–R6、M1–M3、P1，须用 W 实际包复演。Q3 仅独立复核及沟通交接后，真实逐卡一次。 |
| V、F、H | 桌面窗口 37896221998E / 6E57A054BDC3 / 0E65500B07A2 | V 基于实物格式和原服务交接资格与决定契约，覆盖 M1–M3。F 负责 R1–R3 与成功页重放。H 使用两者，负责 M1–M3 的主机部分和 R1–R6 实际传输、持久化与重启。H 独占桌面说明。 |
| W | 装配 DA6B1365F533 / 9FDD595795A1 / 932965E88FFB | W1 在冻结运行文件上执行 P1 打包和冒烟。W2 仅独立复核及正式交接后，核旧端退出、备份和同路径切换。 |

人事仅更新桌面窗口四份，另核 changelog `AFAECFFD9551`。三个既有文件补用途，未扩路径。preflight-role 仅接受 configPath，按项目配置路径检查返回缺 `.ans/project.json`。按[项目法案](../../角色卡/项目管理/docs/project-rules.md)核实卡，未造机器状态。节点先各自按 B1 提供定向测试、实际命令、版本、退出码、失败与复测记录和 SHA-256。Q 复核组合，W 保存包清单。证据根为 `release-output/verifier-read-1217-check/`。在独立复核和正式交接前禁止切换、发真实决定、改账本或游戏文件。

## Q0 与接口交接

[Q0 摘要](../../release-output/verifier-read-1217-check/Q/q0-readonly.json) `C3F1C46658B3`、[核对说明](../../release-output/verifier-read-1217-check/Q/q0-notes.txt) `AC13469A4CD5`。原库只读限制四行与绑定版本。四单旧迁移决定、失败前缀、首个 v2 封印、回执及 8 份冻结文件一致。A 无修订号，绑定为 null。四单均保留 turnId，均无 sent 或 response。A–D 依次有 15、12、7、10 次调用，其中 11、8、3、6 次成功交付。旧拒绝只有元数据，不复跑。成功请求摘要可按原页请求及通道复核，交 V 和 H 按同一口径核静态资格、成功实物和结果。测试仅用隔离副本。

V、H 交接要求为一次性资格和新决定绑定、保留完整旧进度、领取时开启唯一新期限、同次重启不再增号或延期。后续须由 Q 以隔离账本重启实证。上轮客户端已装入旧身份基准，不能直接用于本轮决定，未主动关闭或取出凭据。换包时需先核新客户端配置。

## V 资格、H 旧版对照

V 的[四文件清单](../../release-output/verifier-read-1217-check/V/sha256.log) `848E7BB0F125` 逐份相符。[命令与环境](../../release-output/verifier-read-1217-check/V/commands.log)为 Windows x64、Node 24.22.1。[同四条副本静态资格](../../release-output/verifier-read-1217-check/V/sample3.log) `58481D5EED25` 和 MCP 选项均满足，每组 12 种反例拒绝。[证据套件](../../release-output/verifier-read-1217-check/V/all1.log) `56C4F8D02357` 62/62，使用隔离临时目录及硬链接。[类型](../../release-output/verifier-read-1217-check/V/types3.log)和[差异](../../release-output/verifier-read-1217-check/V/diff.log)均 0。旧决定按当时路径核对，本次只允许授权 MCP 明确选择，新增记录与原决定配对，旧迁移不重置。

H 在独立临时账本用两代旧包重建累计纠错 4、连续 1 的对照。[初测](../../release-output/verifier-read-1217-check/H/03-old.txt) `4866D52A7BF9`，加入已有采纳项后的[重启复测](../../release-output/verifier-read-1217-check/H/07-old.txt) `2D4D732EB669`。并发决定、入队后重启与领取后首次保存前重启均只增一次并进入 delivery，重复耗尽的反例保持 issue。[中途传输记录](../../release-output/verifier-read-1217-check/H/05-transport.txt) `12C4E3E00D65` 15/15，最终以 F、H 合测和 Q 包内复演为准。

## F 与 H 合测交回

F [四文件清单](../../release-output/verifier-read-1217-check/F/sha256.txt) `DF111D9A4B52` 逐一相符。[命令](../../release-output/verifier-read-1217-check/F/commands.txt)及[取件测试](../../release-output/verifier-read-1217-check/F/05-dispatch.txt) `11A58D3ECEC7` 21/21，类型、语言守卫和差异检查通过。旧样本前后页面和消息字节相同，`C68F43A1585A`。[合成输入经工具入口](../../release-output/verifier-read-1217-check/F/07-port.txt) `9BD4E41D1C66`，两次运行时拦截、六次到达，其中 4–99 实返 4–6，其他五次按字段拒绝。这里模拟交付确认，主机实际计数由 H 另核。

H [45 项清单](../../release-output/verifier-read-1217-check/H/sha256.txt) `E6F5F601E51F` 已逐项核对。首七项属 H，其余为依赖及证据。[对照说明](../../release-output/verifier-read-1217-check/H/checklist.txt)及[六套合测](../../release-output/verifier-read-1217-check/H/11-all.txt) `4B3D2762DAA1` 288/288，0 跳过。真实治理传输配受控提供方和模拟审批。R1–R6 覆盖两套计数顺序、双语、分页、重放、重复及迟到确认、空转、重启、失效和取消。M1–M3 核两代旧包生成的 0/1 项已存对照，均走两处重启。初次类型、重复提交夹具、逆序上界旧断言分别保留在 04、09、10，后经 11、12 复测。[类型](../../release-output/verifier-read-1217-check/H/12-tsc.txt)通过，[语言守卫](../../release-output/verifier-read-1217-check/H/13-i18n.txt) 10/10，差异及空白检查通过。

依原 R2 逐路径聚合规则，V 三份、F 三份和 H 四份运行文件合计十份，增量摘要 `507606188E547592A7DAC0416BA351D9CC6F6EB212709E57ECF1047AA2D45FD6`。已交 W 与 Q 冻结组合。

## W1 与 Q2 组合软件

[软件候选](2026-12-17-verifier-read-candidate.md) `D32F5829B2C7`，含 16 份运行和测试增量，聚合 `6719DB1D00E7`。任务编号沿用 1217，恢复后的宿主构建日志时间为 2026-12-21。按实际日志留存。

[W 报告](../../release-output/verifier-read-1217-check/W/report.md) `1D735010FD35` 与[清单](../../release-output/verifier-read-1217-check/W/evidence-sha256.csv) `44D8D0EF072C` 68 项核对一致。Windows x64、Node 24.22.1、Electron 44.7.0、electron-builder 26.15.3。[命令](../../release-output/verifier-read-1217-check/W/commands.txt)含渲染和本地独立构建。原 builder 漏 Codex 原生包及部分 Pi 依赖，保留原始输出，按锁定版本从本机补齐，未改构建配置。单独运行 builder 仍会缺包。终包 `1955AA4BD80D` 共 17,407 件、2,585 目录、1,258,697,948 字节。禁用包外加载后 19 个 GUI 检查、直交、三端及 npm 离线探针通过。桌面入口实际载入 435 个文件，含全部十份运行增量。

[客户端](../../release-output/verifier-read-1217-check/Q/q1-client1.txt) 4/4。首次源码复演沙箱写回 EPERM 保留[原记录](../../release-output/verifier-read-1217-check/Q/q1-source1.txt)，[原生隔离复测](../../release-output/verifier-read-1217-check/Q/q1-source2.txt)及[包内复演](../../release-output/verifier-read-1217-check/Q/q2-package1.txt)均退出 0。后者从终包加载 397 模块，对照源码，原身份封印和 28 个成功页全部实物重放后仅在临时副本重绑。A 排队、B 已领取未首次保存分别关闭并重开临时账本，C 常规，D 两个并发决定只接受一次。四组均为一个受控验收会话，尝试 5、5、4、4。临时项目模拟批准后核对 57 项及 8 份写回文件与四张格式回执。正式结果另计。

[Q 命令](../../release-output/verifier-read-1217-check/Q/commands.txt)和各同名 exit 文件留存真实结果。[主进程](../../release-output/verifier-read-1217-check/Q/q2-types.txt)和[渲染](../../release-output/verifier-read-1217-check/Q/q2-renderer.txt)类型通过，[会话定向](../../release-output/verifier-read-1217-check/Q/q2-session-native.txt) 58/58。以下套件各自统计，有重叠。

| 原始结果 | 总项 | 通过 | 失败 | 跳过 | 对照 |
| --- | ---: | ---: | ---: | ---: | --- |
| [适用 T3](../../release-output/verifier-read-1217-check/Q/q2-t3-native.txt) | 1356 | 1350 | 4 | 2 | genesis-bootstrap、operator-channel、p0-halt-and-images、shell-escalation |
| [三端适配器](../../release-output/verifier-read-1217-check/Q/q2-adapters-native.txt) | 647 | 643 | 2 | 2 | Pi 符号链接 EPERM，[对照](../../release-output/verifier-read-1217-check/Q/q2-pi-baseline.txt)同位置 |
| [常规界面](../../release-output/verifier-read-1217-check/Q/q2-ui.txt) | 465 | 457 | 0 | 8 | 既有跳过 |
| [Electron](../../release-output/verifier-read-1217-check/Q/q2-electron-native.txt) | 12 | 11 | 1 | 0 | 原任务抽屉 |

W 在退出隔离探针后两次只读核查，正式 ANS Studio 进程均为零，另有四个项目开发依赖 Electron。旧客户端已无可确认的本次可用配置。独立复核和沟通放行后，先复核退出、备份与同路径切入，再正常启动新版 MCP 后台。按[运行说明](../../角色卡/测试/docs/change/2026-12-17-verifier-read.md)由客户在托盘复制一次本次配置，无需退出新版。仅由 Q 在本机用新脚本接收，不得探查旧进程密钥。

## 交独立复核

Q [47 项清单](../../release-output/verifier-read-1217-check/Q/sha256.txt) `DAD74F707CB9` 逐项相符，[汇总](../../release-output/verifier-read-1217-check/Q/summary.json) `841CC9FDFD2A`，[基线对照](../../release-output/verifier-read-1217-check/Q/comparison.json) `8B49301F8A70`。7 个旧失败已核同位置、源码摘要和归一化首错。本轮适用 T3 净增 30 通过。原受限进程停滞记录保留，采用宿主完整复测结果。首次分层探针读取 TypeScript API 失败，改正探针后[复查依赖和聚合](../../release-output/verifier-read-1217-check/Q/q2-layers2.txt)及[差异](../../release-output/verifier-read-1217-check/Q/q2-diff.txt)均退出 0。正式切换前 Q 仅在获准后核 Q0 已保留私有四行与只读原行仍一致。

在软件候选 16 份基础上另计下表 7 份。按同规则合计 23 份增量 `8690FC7507772785B02C76FC942FDB2CA82B58DD1391035BB0351A7AC7F581B4`。未切换或发出正式决定。

| 节点 | 文件 | SHA-256 |
| --- | --- | --- |
| H | [角色卡/桌面窗口/api-spec.md](../../角色卡/桌面窗口/api-spec.md) | 36124D5136A32E63E05CEE2878E2EBEA8C85BB0F2EA7BBC1FC56A8FAC9DCFE95 |
| 人事 | [角色卡/桌面窗口/boundary.md](../../角色卡/桌面窗口/boundary.md) | 6E57A054BDC38C1BE2D9EDF0E5F33450952CB06A2DE5B9D3B413ACCEA5C829F6 |
| 人事 | [角色卡/桌面窗口/boundary.yaml](../../角色卡/桌面窗口/boundary.yaml) | 0E65500B07A2184AB32D624141BE67E864859629D17EC9A21543E60903CE2829 |
| 人事 | [角色卡/桌面窗口/changelog.md](../../角色卡/桌面窗口/changelog.md) | AFAECFFD955189554C25CA824DB86AF6F5B1AFD99871ED89FDD56EA64155B91A |
| H | [角色卡/桌面窗口/docs/change/2026-12-17-verifier-read.md](../../角色卡/桌面窗口/docs/change/2026-12-17-verifier-read.md) | DFFB9F59D4AFD2B65D0C3C8569A92CB82D1282D9C1CC6412CB150C768D00E1ED |
| 人事 | [角色卡/桌面窗口/role-card.md](../../角色卡/桌面窗口/role-card.md) | 37896221998E8F251B232DD4E600CD7E2C3E3EE27406F69F7A1616AEDC315E8C |
| Q | [角色卡/测试/docs/change/2026-12-17-verifier-read.md](../../角色卡/测试/docs/change/2026-12-17-verifier-read.md) | A4E2D562949DC9FD863711C728F4135CBB3BBBC7846B933056A3B677C79BA4AE |
