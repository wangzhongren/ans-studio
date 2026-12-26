**T3**。共享模型、工具回交、续验授权及旧账重放跨角色，须核分层、双端类型、共享契约、适用全量回归和源码运行入口。仅复用输入未变的分段测试及旧渲染产物，原单首试与旧回归用作对照。

# B2 · 按组静默、引用纠错与同作业续验

**本轮软件变更的受控验收通过，实测入口相符。** 桌面全套仍有四项既有失败。客户取消独立制包与换包。原单能否自动送达另核，不能从隔离样本推断。

依据[客户确认与后续指令](../communication/2026-12-22-review-feedback.md)、[方案 P1.0](../planning/2026-12-22-review-feedback.md) `2E4ED68DED3B`、[复核](../planning/2026-12-22_review_review-feedback.md) `731D4C840EAC`、[B1](2026-12-22-review-feedback-b1.md) `5058059ABE39`、[指派](../scheduling/2026-12-22-review-feedback.md) `AC3C49E9D5D3`、[节点交接](../scheduling/2026-12-22-review-feedback-nodes.md)和[工程法案](../../角色卡/项目管理/docs/project-rules.md)。14:52 的指令以原目录源码实测替换 W。独立验收单上下文于 2026-12-26 顺序复核。短码为 SHA-256 前 12 位。

## 候选和回归

各行候选 C 为 `codex/release-v2.4.0` 上 `1044900bccdd780244d5356c583aefd3b595971e` 加 [Q/candidate.sha256](../../release-output/review-feedback-1222-check/Q/candidate.sha256) `98214785914C`。生产子集 [Q/sources.sha256](../../release-output/review-feedback-1222-check/Q/sources.sha256) `D14E54BA9015`。独立按 git diff HEAD、未跟踪清单与 Get-FileHash 对照，app、src 的 19 件和测试 15 件路径、原始字节摘要均相符。对照指派与各属主边界第一节，新增两件桌面反馈、一件运行时反馈和两件测试均在授权私有目录，七件用途补充未另扩目录。

[原始记录目录](../../release-output/review-feedback-1222-check/)按节点定位。Q 为测试角色，[变更包](../../角色卡/测试/docs/change/2026-12-22-review-feedback.md) `E4305CD20EC8`。Windows 10.0.26300.0，Node 24.22.1，临时项目及数据库，受控时钟、角色回答和审批端口，真实桌面、工具与文件写回。按 [Q/summary.txt](../../release-output/review-feedback-1222-check/Q/summary.txt) `7A86EDAD315C` 逐一复算 17 步同名 .cmd.txt、.txt，核 .exit，均匹配。下列 Q 文件名略 .txt。除 desktop 退出 1 外，终轮其他 16 步均为 0。套件有重叠，跳过不计通过。

- npm run typecheck、typecheck:renderer、差异及增量分层通过。Q/layers `7141DC6173C1` 的旧依赖仍有 model/runtime → common/shared、provider/runtime/tools → service/boundary，本次新增导入未扩大。guard 24/24、tools 120/120、编排 direct 75/75。ui-final2 `F6BC406421A3` 731 过，跳过 8 项已构建界面、3 项私有样例。adapters-final2 `DC71E4F93E7C` 439 过，跳过 1 项平台清理。首轮 adapters-final `CFE7D662602D` 出现 SQLite 清理 EBUSY 和夹具两次采时差 1 毫秒，夹具改用一次采时后两套复测通过，仍未排除清理竞态。
- [Q/desktop](../../release-output/review-feedback-1222-check/Q/desktop.txt) `2BCB3E1D54FE` **fail**，1,342 过、2 项联网安装跳过、4 败。核 Q/compare `31B6444CBDDF` 与[上轮原始输出](../../release-output/review-receipts-1222-check/Q/desk.txt) `3BDC290ABF2A`，创世授权缺 prepared API、ShellGate 会话、demo 停止、preload 桥分别在 genesis-bootstrap:151、operator-channel:299、p0-halt-and-images:144、shell-escalation:486 同位同错。四项交各原属主跟踪，本轮目标用例均有单独通过记录。
- 分段执行的 four1 `459AF1568186` 25/25、ack1 `45446D9AECF2` 11/11、receipts1 `24DE592A6108` 4/4 仅用于未经过 Codex 变更传输的路径。委托审批分支另核 delegated7。desktop 开始后变更的编排夹具、适配器测试各有 direct、adapters-final2 覆盖。native8 启动清单等于 C。源码实测没有重建渲染层，依据[构建范围](../../vite.config.ts)、[上轮输入](../../release-output/review-receipts-1222-check/Q/tree-final.txt) `C1308624A82C` 复算 app/renderer 和 shared-contract.ts 共 154 件相符，旧构建 [build.txt](../../release-output/review-receipts-1222-check/Q/build.txt) `926293D6B53B` 退出 0，有分块和动态导入提示。原目录 dist 实物纳入下文 641 件。

## 逐项验收

N、U、K、D 为测试角色分别以 node --test --test-name-pattern 选择 [native8](../../release-output/review-feedback-1222-check/Q/native8.txt) `D54B5DA1C4E3`、[standalone7](../../release-output/review-feedback-1222-check/Q/standalone7.txt) `A94E8D81084A`、[linked7](../../release-output/review-feedback-1222-check/Q/linked7.txt) `E7D0BB15EC50`、[delegated7](../../release-output/review-feedback-1222-check/Q/delegated7.txt) `D33DFEB2F39B` 对应的四个模式，入口 [review-feedback.test.ts](../../test/测试/review-feedback.test.ts)。每例 1/1。表内桌面均指 Q/desktop 中具体通过项。S、V、H、F 属桌面窗口，R 属运行时核心。

| 项 | 标准和所需事实 | 证据与产出角色 | 候选 | 核实结果 | 判断 |
| --- | --- | --- | --- | --- | --- |
| F1 | 第 30 次明确定位，原项可改后重交 | Q 的 N、K，S/tests.txt `8521FBBF58C9` | C | 第 26 次新增实现，随后三次重读，距进展 134.999 秒。旧版四次停。新版收到 refs[1].end、86–172 或续读提示，判断和材料不变，原号重放不增账，新号第 31 次采纳。新版第 30、31 次累计 170,581、170,614 字节。 | pass |
| F2 | 结构、原下标、六字段和 UTF-16 合法边界 | R/07-tests.txt `D761B1119720`，Q 的 ui-final2、桌面第 33–36 行，V/tests-5.txt `BFE29F296F71` | C | 缺数组、坏元素、缺类、第二条六字段与非引用错误分开。分页首行非零偏移、跨行长度、切断代理对和完整字符均有正反例。 | pass |
| F3 | 仅限本项已签页，组合须同次且完整 | F/02-full.txt `1718B88EE991`，Q 的桌面第 33–45 行、K | C | 搜索引导 verify_read，目录、错用途、错通道、过期页拒绝。未签或异项不泄露边界，调用、断言、结果与联合逐模块均查同次执行，拼接失败。 | pass |
| F4 | 四条传输中英文实收及改正 | Pi A1/03-feedback.txt `385062308ACB`，Codex A2/07-feedback-clock.txt `6822EB0E0ED1`，Claude A3/03-feedback.txt `1A41BDD5DB7A`，Q 的 adapters-final2 | C | Pi SDK、Codex Chat 和 Responses、Claude PreToolUse 与 SDK 各核两语种 13 类，原生调用、实收文本、调用摘要、字节和重放一致，新号采纳签收。传输用受控模型和证明输入，实际证明核验另见 F、N、K。未据此声称访问线上模型。 | pass |
| F5 | 等待、重放、冲突与未决保护 | Q 的 N、ack1、桌面第 1188–1204 行，R、S | C | 两次同号同参原文只记一次，异参拒。先存再答，签收收轮后才换项。已拒可补查，未知宿主错误、未决提交、损坏反馈均未转为可改错误。 | pass |
| P1 | 超四次仍可工作，600 秒只停本组 | S、Q 的桌面第 1188–1199 行 | C | 5 个空轮、5 次同批等待、6 次拒绝、5 次查询隔离和 6 次重复均可继续。599,999 毫秒可用，600,000 毫秒 timeout。持续进展组跨一小时完成。 | pass |
| P2 | 旧计时器复查、重启及保护 | Q 的桌面、tools `CC32E42BFDB8`、direct `64BDE80C91C4` | C | 唤醒重查最新进度，重启保留原时钟，迟到结果不写回。取消、失租、授权或材料失效、失签及来源隔离另有反测。 | pass |
| P3 | 按尝试重放，禁止改账与降级 | S、V、Q 的 K、D、direct | C | 旧组四次仍停，新组继承连续数可到 7 后正常结算。改时钟、计数、封印、历史、版本或反馈被拒。原拒绝提示保持原文。 | pass |
| R1 | 无迁移、多次关联及停办时刻资格 | Q 的 U、K、D，V、H/05-final.txt `5576FE407704` | C | 旧首次 134.999 秒明确拒绝，提示轮未关可续，晚于 600 秒查询仍可办。停时已满 600 秒、未决、未签、租约、并行、已发、变更候选拒绝。H 另核已判项保留。 | pass |
| R2 | 原授权双开关、查询无派发、决定原子登记 | Q 的 U、K、D，H | C | 桌面推荐 retry，受控 MCP 关代决定仅 revise，开启后可见 retry。查询派工 0，撤权拒绝。K 并发一成一拒，D 一次委托，重启只见原作业第二试。 | pass |
| R3 | 重领、沿用覆盖和原历史 | Q 的 K、D、桌面第 1193–1194 行 | C | 两旧作业各两试、三笔 missing。首次 29 查中 27 签、1 交，170,522 字节，0 判 27 待。二次从 AC-1 起，本次开始计时，旧引用拒、旧覆盖重读不刷新，第 34 次改正后累计 181,072 字节。 | pass |
| D1 | 受控批准前不写，核审批、回执和文件 | Q 的 four1、K、D、U、N 及[读回断言](../../test/测试/review-receipts-replay.mjs#L65) | C | 拒绝不充判，返工权限、候选变化、未全过及拒批有对照。四例各 27 判通过后才写回，逐件读回两件样本。K 客户审批回执 54EAAD88CF40，D 委托审批回执 F2969359D0E0。 | pass |

**限制与初败。** 关联样本首包 4,995 字节，原单 38,139 字节。两者只对齐关键顺序与旧账总量，无法还原旧提交字段。Q/native7 `B276F91C2EC9` 退出 1，修正行号后仍因组合被拒，缺临时原始输出，无法确定唯一原因。N 固定模块文件名并引用同次 stdout 后通过，没有降低产品证明要求。旧样本字节偏差、过密轮询及决定后关开关的初败、复测详见测试变更包。不能据此推断任意引用只改一处就必然有效。

## 实测入口

- **L1 源码入口 pass**。只读 Get-Process 和 Get-CimInstance Win32_Process 核 PID 34452 于 11:04:17 启动，27228、35600、29120 为其子进程，另有 35808，均使用 [原目录](../../release-output/slipstream-local-win/win-unpacked/) ANS Studio.exe `91B11EA014DF`。package.json 2.4.0 指向 app/main.ts `F5BE186D1F52`，经 desktop/interface.ts 引入 direct-delivery.ts `57A9C2E9D71D`。以[旧 W 清单](../../release-output/review-receipts-1222-check/W/candidate.json) `B0C343F75CD9` 中 EXE、package.json、app 与 src 共 638 件复算，同级 before-feedback-1222-source 的 16 件备份全合。叠加生产清单 16 件替换与 3 件新增，Get-FileHash 复算 641/641 相符。以上复核命令退出 0。
- **W not applicable**。客户撤销本次装配和换包。
- **L2、L3 待实测取证**。只跟踪[原单](2026-12-22-review-receipts-live.md)和既有作业，另记独立复核结果。验收未操作真实任务、服务、开关、审批或凭据。
