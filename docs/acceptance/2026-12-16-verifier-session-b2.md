**T3 变更** · 共享会话、权限和写回跨层联动，核类型、结构、三端、证明、回退、适用全套回归及包内复演。旧证据仅对照，复用同一运行树未变路径。未做发布、全平台或全仓无关套件验证。

# 独立验收连续会话与原单续验 B2

2026-12-17 · 正式实测复核。**R2 软件结论改为返工。四单自动送达 0，需决策 4，已有正式不通过报告 0。** 四单均停在取证阶段，57 项全部待验。实际问题是读取失败的反馈无法定位，停卡文案也没有说明累计纠错已用尽。未发生逐项提交，不能据此判定游戏实现有缺陷。

12 月 16 日隔离复核版 `E42ACFC1E7ED` 通过了 S1–S3 和 S4a，使用受控模型与夹具审批。12 月 17 日真实记录补足了夹具未覆盖的交错失败路径，撤回 S2a 反馈和 S3d 停卡说明的通过结论。其余原有检查仍限其实际覆盖范围，四单正式实测仅涉及 Claude。独立验收只读核对四条原单记录及对应实物，没有发起请求、重试或决定。

依据[客户确认](../communication/2026-12-16-verifier-session.md)、[P1.1](../planning/2026-12-16-verifier-session.md) `CCFEB0AB5A0A`、[B1](2026-12-16-verifier-session-b1.md) `3E8BD649DECD`、[指派](../scheduling/2026-12-16-verifier-session.md)及[任务交接](../scheduling/2026-12-16-verifier-session-nodes.md)。独立验收主上下文直接复核，未使用取证子上下文。以下 SHA-256 除注明全值外均列前缀。

## 对象与版本

- 逐一读取[组合候选 R2](../scheduling/2026-12-16-verifier-session-candidate-r2.md)列出的 79 个文件，按表中路径序重算摘要，聚合为 `588E95F52F68B81CDC8DD8E6AD75C4D427EC94AE98F9959ABB3DD284AD90C198`。R1 仅 Q 复演入口与说明不同。33 个运行文件聚合为 `6858FB0A8E7F299689469AB01706F9B22A14944E194A6D6DB79FD95F550BC5A5`，和包内逐一相符。另重算 [Q 清单](../../release-output/verifier-session-1216-check/Q/q2-sha256.txt) `A973EAD6EC83` 的 45 条，均一致。
- 以下各行候选均为 R2。包指 [Windows x64 2.4.0 完整目录](../../release-output/verifier-session-1216-win/win-unpacked/)及 [W 清单](../../release-output/verifier-session-1216-check/W/candidate.json) `28CC11D1A09046F53E1F8096E06D879B65B728C13131A01D519EDF7E6D1BB3F7`。独立枚举目录树并重算每文件字节数与 SHA-256，2,585 目录、17,407 文件、1,258,664,653 字节，零差异。主机 `1B8D122A7B62`，Electron 44.7.0，内置 Node 24.21.0。旧包与新包 EXE 同摘要，不能单凭版本或程序名确认切换。
- [原始证据目录](../../release-output/verifier-session-1216-check/)下的相对路径以产出节点开头。下表简写的 Q 会话指 [Q/q2-session.txt](../../release-output/verifier-session-1216-check/Q/q2-session.txt) `2868E9626B5C`，H 合测指 [H/29-all.txt](../../release-output/verifier-session-1216-check/H/29-all.txt) `27B008B4A740`，F 取证指 [F/dispatch-7.txt](../../release-output/verifier-session-1216-check/F/dispatch-7.txt) `7AF6EF468241`，V 证明指 [V/v2-combined.log](../../release-output/verifier-session-1216-check/V/v2-combined.log) `BB39A8F666E9`，Q 包验指 [Q/q2-package2.txt](../../release-output/verifier-session-1216-check/Q/q2-package2.txt) `828C8FAFE823`。

## 软件与实测

| B1 项 | 所需证据 | R2 实证、产出节点和判因 | 判断 |
| --- | --- | --- | --- |
| S1a | 三端实际声明、同会话交互与失败 | Q 会话 57/57。A1 Pi SDK、A2 Codex CLI 与 Chat、A3 Claude SDK 对本机响应夹具实际发送七工具。核调用号、交付、补问、空正文收尾和取消。H 合测走受控工厂。均未用真实模型。 | pass |
| S1b | 隔离、调用方向、能力不可用 | R/07-core.txt `9C93D2750230`、Q 会话及 R2 接线。核 Model 数据、Provider 工具事件、治理会话、桌面经 Pipeline 进入 Service，未绑定 snapshot 空集。错误角色、混合工具及未绑定能力被拒。Codex 原生文件、Web、外来 MCP 事件拒绝，Claude 使用 PreToolUse。 | pass |
| S1c | 有限首包与按需取证 | F 取证、H 合测、Q 包验。目录分页、长行续读、未发号正文与搜索隔离、冻结完整读回、授权来源和越界处理有覆盖。核 48 KiB、工具响应及正文作为数据，伪造自然语言不能结算。 | pass |
| S1d | 实际交付及引用边界 | Q 会话、F 取证。错调用号、改文、发送中断、结果请求被拒及取消不激活。逐项重放范围、来源、通道和摘要。Codex 缺用量边界时确认可延至成功终态，需重新交项。 | pass |
| S2a | 逐项反馈、证据和报告 | F 取证、V 证明、H 合测、Q 包验覆盖缺引用后改正和逐项保存。下方独立只读记录显示 16 次取证拒绝仅标工具名，未指出拒绝字段或有用的证据类别与下一步。此项失败限取证错误反馈。实际没有 verify_submit 被拒的记录。 | fail |
| S2b | 行为三类证据及联合反例 | F 取证、V 证明、Q 包验。核真实 draw/main、记录型外围替身、替换被验对象、伪断言、无关具名结果与联合模块调用、断言、同次输出。Q 复演以整页引用及固定判断说明演练结构，语义仍由实际模型负责。 | pass |
| S2c | 新执行审批、输出与通道 | P/07-retry.txt `A5B33A38EE22`、Q 会话、V 证明、F 取证。真实 Python 显式与发现入口核审批、传输和审计。拒错执行与原始截断。A 取同次 stderr，B/C/D 取超过旧摘要的 stdout。指定通道不能以 stderr 代替。 | pass |
| S2d | 旧依据及只读派生 | [Q/q0-readonly.json](../../release-output/verifier-session-1216-check/Q/q0-readonly.json) `BDA3F9216D41`、F/readonly-7.txt `AB8F08630BD8`、V 证明、Q 包验。旧导出回执 workItemId 空，核原工作项、属主、输入及批准执行链。A 默认发现唯一脚本与 17 个具名结果对应。歧义、自定义发现、仅 OK、统计不符、错误身份或输入均不派生，原回执摘要不改。 | pass |
| S2e | 拒绝派生后多项缺证合并一次重测 | V 证明、H 合测及 [Q/s2e-3.log](../../release-output/verifier-session-1216-check/Q/s2e-3.log) `1943A5594534`。同属主、候选、脚本的 AC-2、AC-3 合并为一个只读重测目标。允许时只执行一次，仅重验两项。拒绝时未启动，回原问题卡。详见下方复核。 | pass |
| S3a | 先存后答、重放、总结 | H 合测、V 证明。核已存未答、相同调用重放、同号异参拒绝、仅补总结、部分和冲突报告拒绝。旧中间答复不交项，联合不得跨验收复用。 | pass |
| S3b | 授权、恢复、期限 | H 合测、F 取证及会话恢复代码。过期、在途、未交付、撤权、来源或候选变化、迟到回包均有拒绝路径。重启沿用原期限，十分钟和纠错限制仍在。 | pass |
| S3c | 无推荐原卡和一次性迁移 | H 合测、V 证明、Q 包验。桌面及服务复核，MCP 获权后可选。撤权、旧摘要、实物漂移被拒。同卡并发仅一次成功，原作业尝试仅增一，保留原失败与轨迹。 | pass |
| S3d | 重试限制与停卡 | V 证明、H 合测、Q/q2-t3.txt `CB098DF2EDDE` 的权限和超时反例仍成立。四条实单均为累计纠错 4、连续无进展 1，停卡却统一提示重复取件未推进，缺少实际触发条件和具体验证差异。 | fail |
| S3e | 反向加载与强制重放 | [H/15-old.txt](../../release-output/verifier-session-1216-check/H/15-old.txt) `B76C767973F6`、H 合测、V 证明。原旧端读未结、待批、已批未写回均停 issue，无文件和送达回执。待批时可留下批准标签。新版删损 exploration、session、版本、封印或摘要均拒绝。合法旧报告保留独立摘要路径。 | pass |
| S4a | 完整本地包、隔离复演和切换准备 | W/compare1.log `87072A3EE0C9`、W/deps2.log `3DD488E47E6A`、W/smoke1.log `B6B6AE78737B`、Q 包验。独立依赖加载、19 项界面检查、原生 Claude 和包内桌面导入通过。复演确认 397 个加载文件来自包内。四单分别一会话，57 项均结构提交，重复决定拒绝，模拟客户批准后回读八文件和四张隔离回执。 | pass |
| S4b | 核实原单并各续验一次，分列实际送达或阻塞 | 下方 W、Q 证据及独立只读核对。实测执行与记录完成，四单均未送达。本行只判实测完成情况。 | pass |

## S2e 补证复核

复算 R2 的 79 份摘要、包内 33 个运行文件及 [Q 补证清单](../../release-output/verifier-session-1216-check/Q/s2e-sha256.txt) `23B2C1B5EFB4` 的八条记录，均相符。核过[脚本](../../release-output/verifier-session-1216-check/Q/s2e.mjs) `66CC5B393D5D`、[命令](../../release-output/verifier-session-1216-check/Q/s2e-commands.txt)和三轮输出。首轮将相同本地决定重复提交预期为报错。[决定规则](../../src/service/direct-delivery/public.ts#L763)允许相同本地决定幂等返回，MCP 重复决定仍拒绝。[第二轮](../../release-output/verifier-session-1216-check/Q/s2e-2.log) `0324708A036C` 改核仅记一次决定、仅一个重测作业和拒绝冲突。第三轮补派生对照与输入哈希，后二轮均退出 0。

这是隔离合成工单，模型和审批使用夹具。桌面、账本和 Python 实际运行。模拟旧 discover 记录时清空入口并移去一条具名结果，保留总数 2。对照完整与缺行的 stderr，两项派生数分别为 `[1,1]` 与 `[0,0]`。同一脚本 `B53C0674B97F` 的两项缺证经 [repairWaves](../../app/desktop/direct-delivery-repair.ts) 合并。允许分支由原属主仅显式重测一次，输入与候选 `6C67BDD544DE` 不变，旧回执 `8D98C4112233` 保留，新增回执 `D2483E1643AB`，AC-1 原结论复用，AC-2、AC-3 通过后停在写回待批。拒绝分支未启动重测，无送达回执。两分支均拒绝写文件及再次请求命令批准。无目标另由 repairChoices 的独立反例覆盖。以上均不计入四单实绩。

## 已知失败与适用范围

[测试命令](../../release-output/verifier-session-1216-check/Q/q2-commands.txt)在 Windows、仓库 Node 24.22.1 执行。主程序与渲染类型均退出 0。以下保留非零退出，不将组合回归记为全绿。

- [桌面、直交与协议](../../release-output/verifier-session-1216-check/Q/q2-t3.txt) 1,320 过、4 败、2 跳。创世授权、普通会话 ShellGate、demo 中止和 preload 静态断言失败。[常规 UI](../../release-output/verifier-session-1216-check/Q/q2-ui.txt) 457 过、8 跳。[Electron](../../release-output/verifier-session-1216-check/Q/q2-ui-electron.txt) 11 过、1 败，抽屉夹具缺 mcp:workbench-read。五项失败位置、错误首行及测试文件摘要与[此前对照](../../release-output/verifier-session-1216-check/Q/q2-baseline.json) `5BB1C512EBF8` 相同。四单走项目 MCP、专用 Claude 会话与原主机，直接链路另有独立通过证据。现有失败仍然保留。
- [Pi 全套](../../release-output/verifier-session-1216-check/Q/q2-pi-full.txt) 371 过、2 败、1 跳。两个符号链接夹具创建即 EPERM，未测到相应保护。写入顺序单跑 3/3 含 force-exit，不能排除原退出挂起。三端声明和会话专项通过。未验公网安装、其他平台或三端真实模型全链。
- [装配记录](../../release-output/verifier-session-1216-check/W/report.md)保留首次下载失败及 builder 原包漏依赖。最终包按本地锁定版本补齐，变动仅限依赖目录。未重验上游压缩包签名。仅适用上述完整清单，不能换用原始 builder 产物或只复制 EXE。Q 首次 GUI 启动缺可核输出，采用等待子进程结束的第二次记录。

## S4b 正式原单实测

[Q3 停机对照](../../release-output/verifier-session-1216-check/Q/q3-precheck.json) `419EF6A2F16B` 的四条原记录与 Q0 相符。[W2 切换日志](../../release-output/verifier-session-1216-check/W/W2/switch.log) `F623535D332A` 和[切入清单](../../release-output/verifier-session-1216-check/W/W2/installed.json) `28CC11D1A090` 对应完整候选。独立重算切入路径主机摘要 `1B8D122A7B62`。

09:30:49 北京时间，以 SQLite `mode=ro`、`PRAGMA query_only=ON` 和同一读事务严格按项目、请求号和工单号各取一行。[独立脱敏核对](2026-12-16-verifier-session-s4b.json) `077B05611601` 保留四行摘要、原作业、决策与停卡时间、每次成功取证范围、失败序号及请求摘要前缀。八份候选文件与 Q0、原自测输入、隔离工作区、冻结存储和游戏档案的 SHA-256 一致。各单最新业务自测的原属主、启动、传输参数、严格审计摘要及成功退出与现存记录相符，八个目标文件均未写入。

[Q4 正式 MCP 记录](../../release-output/verifier-session-1216-check/Q/q4-mcp.json) `F4F916AC6C61` 中每组仅一次 renew，均获 acknowledged。对不完整的终端读数只作查询。[Q4 实单复查](../../release-output/verifier-session-1216-check/Q/q4-live.json) `F7A881863469` 与独立取证的单号、作业、候选、尝试、决策及停卡时刻、44 次调用的结果顺序、交付范围、剩余项和计数相合。共交付 28 页，拒绝 16 次读取。四单均未见测试脚本正文的成功读取。

下表时间为 12 月 17 日北京时间。调用序号从 1 起，成功数包含目录、读取、回执和搜索，按实际确认交付计。各组均为原作业，四次 MCP 决定各关联一张原卡。没有追加委托或人工动作。

| 组及原工单号 | 候选、尝试、决定至停卡 | 成功取证 / 入账调用，失败序号 | 进度与去向 |
| --- | --- | --- | --- |
| A · direct-2f141c57-f790-4b39-855c-bc992b6e1dd9 | c3e7bb32dbe8，3 → 4，09:26:35–09:26:59 | 11/15，第 9、10、13、15 次失败。查过两通道回执，第 14 次读到 duel.py 第 621 行 | 0/19，待决卡 c9db02ad35da |
| B · direct-f031c7ef-4e25-4cc2-970c-5bd45ee6c3f0 | 64f87fd7d343，3 → 4，09:27:01–09:27:24 | 8/12，第 2、3、10、12 次失败。第 11 次读到 actors.py 第 951–1000 行 | 0/5，待决卡 5e8d0710f497 |
| C · direct-67507210-6cba-4651-8b10-333471b5fff7 | a7f0634a2c5a，2 → 3，09:27:22–09:27:32 | 3/7，第 2、3、4、7 次失败。第 5、6 次成功读取，尚未见两份候选源码正文 | 0/14，待决卡 c0d0be6f8a8b |
| D · direct-bc7a974c-d756-4aef-9ef4-d703d22f42fe | fe99b2732eb9，2 → 3，09:28:21–09:28:37 | 6/10，第 5、7、8、10 次失败。查过 stdout，第 9 次在 main.py 成功搜索 | 0/19，待决卡 e42e96c95013 |

四单均为 `verification / attention / issue`，无推荐。每单 pass、missing、defect 均为零，未提交总结，未进入补证、写回审批或写回，无正式报告及送达回执。原单的一次受控机会均已使用。桌面问题卡仍列出选项不代表可以再次自动续验。须保留 v2 状态，不能直接降级。

### 实测与方案差异

1. **停卡原因可确认。** [会话预算](../../app/desktop/direct-delivery-session.ts#L39)在请求前或回合结束检查，累计纠错或连续未推进任一大于 3 即停。拒绝时两计数都加一。确认交付新页会[清零连续未推进数](../../app/desktop/direct-delivery-session.ts#L134)，不清累计纠错。四单第 4 次拒绝前都刚成功取得不同摘要的新页。末态均为 `exploration.corrections=4`、`stalled=1`，均未到十分钟期限。外层 [job.corrections](../../app/desktop/direct-delivery-session-recovery.ts#L29) 封顶 3。触发的是累计纠错，不是连续无进展或超时。
2. **停卡说明与实际触发条件不符。** [旧端判断](../../release-output/slipstream-local-win/v2-old/resources/app/app/desktop/direct-delivery.ts#L2247)也分别限制两种计数，旧版按带反馈的回合累计，新版按拒绝的工具调用累计。P1.1 保留有界纠错，不能据此要求成功读取后重置累计纠错。S3b 的预算限制仍成立。两种触发条件都显示“重复取件或回交未推进验收”，四张卡均未说明实际耗尽了哪项预算，违反方案对异常原因及具体验证差异的要求。
3. **读请求未获可操作反馈。** 16 次失败均为 `verify_read`。[错误回复](../../app/desktop/direct-delivery-session.ts#L96)保留待办，但 `field` 只填工具名，原因均为 `Invalid evidence request or unseen citation`，下一步均提示重读并按用途提交。对读取本身失败无法指明应改正的字段或如何补查。四单都没有进入交项，原有夹具对错引后重新提交的检查仍有效。
4. **具体入参无法判定。** [取证分页](../../app/desktop/direct-delivery-explore-evidence-pages.ts#L23)对不同输入错误复用同一提示。[调用记录](../../app/desktop/direct-delivery-session-recovery.ts#L8)中失败项只有调用号、绑定与参数的合并摘要、工具名、结果摘要、状态和反馈，没有原始参数或取件页。每单四个失败摘要均不同。不能指定哪条请求的编号、关联项、行区间或偏移出错，不能推定模型为何未交项。P1.1 未要求保存全部原始参数，缺原文只限制归因。

[Q4 合成探针](../../release-output/verifier-session-1216-check/Q/q4-probe.mjs) `B8B5C7176BA1` 和[原始输出](../../release-output/verifier-session-1216-check/Q/q4-probe.log) `F3BCB7EDF518` 另证实同一包的分页与预算行为。六行样本中，起始行、末行超界，空 items 和偏移超界均给出同一错误。四次非法范围请求之间三次成功读新页，末态为 4 和 1，仍报未推进。该对照使用合成输入、模拟保存和重放，仅复现了反馈与计数行为，不能倒推真实请求发生越界。

返工交统筹协调桌面取证和会话属主，按 P1.1 补齐安全、可操作的拒绝原因和实际停卡条件。用隔离案例核不同取证错误、成功与失败交错、连续无进展、正确提交与重启预算。不得据此放宽权限、修改实单、重置次数或恢复后自动重发。
