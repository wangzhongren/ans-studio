**T3**。共享运行时恢复和授权接管影响多端。按同一候选核类型、分层、适用全量回归、受控接管及运行目录。上轮仅用作原件及历史失败对照，测试结论不复用。

# B2 · 直交恢复与接管

**当前二轮候选 C2 返工。** 上层联测证实，已收到 HTTP 500 后若在清理期间取消或到期，故障没有进入持久化通道，违反 F1，详见末节。首轮候选 C 的受控验收通过，[原单实测](2026-12-26-delegation-recovery-live.md)未进入二试，未送达。全仓仍有历史失败和环境限制。

依据[确认记录](../communication/2026-12-26-delegation-recovery.md)、[P1.0](../planning/2026-12-26-delegation-recovery.md) `2E84020D428E`、[B1](2026-12-26-delegation-recovery-b1.md) `AEE2FF8E9540`、[T1.0](../scheduling/2026-12-26-delegation-recovery.md) 和[节点交接](../scheduling/2026-12-26-delegation-recovery-nodes.md)。独立验收主上下文单独只读复核。下列短码为 SHA-256 前 12 位。

## 候选与取证

以[本轮证据目录](../../release-output/delegation-recovery-1226-check/)为基准。C 是 Q/candidate.sha256 `0ED5AEF26D71`，40 件含 10 件测试。复算 Q/sources.sha256 `E0F0B056671E` 30 件、Q/dist.sha256 `1C623FAC82D9` 4 件及 C 均合。对照团队写集，复算 R 二轮、H 二轮、A1、A2、A3、S、U 节点清单各 9、11、8、9、8、6、7 件相符。节点自测只作分项证据，跨角色结果看 Q 的同候选运行。

Windows 10.0.26300，Node v24.22.1。Q 采用临时目录、临时项目和数据库，关闭联网安装，隔离用户配置，控制模型输入、角色响应和原生传输。下文 Q 文件名省略 .txt，具体命令和退出码见同名 .cmd.txt、.exit。套件有重叠，不加总。R 为运行时核心，A1/A2/A3 分别为 Pi、Codex、Claude，S/H 为桌面窗口两个节点，U 为桌面 UI，Q 为测试。

- R/13-tests.txt `A3C80D103C28` 90/90，S/06-multi-runtime.txt `E8441E58670C` 83/83。A1/05-direct.txt `A8EC305BA009` 18/18，A2/07-tests.txt `4366EC52A7A4` 62/62，A3/01.txt `A5FA671598B8` 22/22。核三端受控传输和断言，最终组合以 Q/adapters-bounded、Q/desktop-iso 为准。
- H/handoff3.log `6B8A69BA0B5E` 22/22，U/05-check.txt `0ACFE6689E27` 30/30。双语用真实 React 组件静态渲染，未以此主张实机点击或外部客户端登录。U/03-build.txt `160EA2B58CBA` 为渲染构建，保留分块、混合导入等提示。
- Q 的三路入口为 [delegation-recovery.test.ts](../../test/测试/delegation-recovery.test.ts)。以 node --test --test-name-pattern 分别跑 automatic2 `DBB0771B2CFC`、mcp2 `4F864D75F387`、explicit2 `B4F60FB08D73`，各 1/1、退出 0。还原 29 查 1 交、170,522 字节、134.999 秒、0 判 27 待、旧两作业各两试及三笔 missing。首包 4,971 字节，原单首包 38,139 字节。三路均在 AC-1 收到 refs[1].end 及 86–172 的纠正建议，第 34 次累计 180,424 字节，随后 AC-1 至 AC-27 全过，模拟审批后有隔离回执。未据此推断原单引用错处或送达。
- 首轮 automatic `28835E6339BC`、mcp `4B54CCFC5216`、explicit `C01095388666` 各退出 1。在全过断言后，[夹具](../../test/测试/review-feedback-replay.mjs#L349)按角色会话次数断言只有 1、2 两次。实际同作业记录 1、2、2。复核[换会话逻辑](../../app/desktop/direct-delivery-session-review.ts#L730)及修订后断言，仍逐次核同一作业、二试、首试封印、一次决定和判定。H 单组另核只出现 1、2。第二次尝试中换会话与新增作业尝试分别计数。

## 受控判断

| ID | 方案标准 | 应核证据 | 原始证据及摘要见上、下文 | 候选 | 产出角色 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | 有据瞬态恢复、永久或未知停 | 请求次数、时序、作业号 | 三端、R、S 和 Q/adapters-bounded、desktop-iso | C | A1–3、R、S、Q | 三端五败后第六次成功，Codex 双传输均测。Claude 请求时刻为 0、1、3、7、15、31 秒。四角色 429 后原输入同轮恢复。鉴权、额度、配置、拒绝和未知未重发。 | pass |
| R2 | 原限内串行等候、取消 | 计时、原期限、撤权、迟到结果 | R、S、三端同上 | C | R、S、A1–3、Q | 运行时首等 3,200 毫秒尊重服务要求，后续失败不延 600 秒。代决策限 10 分钟，组余 10 秒遇要求等 10,001 毫秒即停。无信号时每 250 毫秒重核权限，双信号可打断。未见重启重放已登记委托。 | pass |
| R3 | 有副作用或停稳未知禁止重放 | 输出、工具、签收、清理与会话 | R、S、三端及 Q/ack1-iso | C | R、S、A1–3、Q | 输出、工具或签收、回交不明、原生调用未完、上下文不可复用、错号等均阻断重发。部分输出已停只允许核对是否接管。 | pass |
| C1 | 旧卡只自动征询一次 | 先登记、重建选项、重启及轮询 | Q 三路、H | C | Q、H | 原卡无 retry，核后只有一项受托动作，先持久登记 legacy。重启和切换后无重复自动征询。改封印、历史、时钟、候选、租约等 12 类被拒。 | pass |
| C2 | 明确结束后才可接管及显式重试 | 结束审计、失败提示、重试和人工分支 | H、S、Q/explicit2、desktop-iso | C | H、S、Q | 显式重试产生 legacy、explicit 两次征询，最后一笔 delegated。停稳证明缺失、错号、人工专属、不允许选项、写入失败和存储中断未误签。 | pass |
| C3 | 有效项目许可、查询无派工、明确选 | 状态、动作和决定参数 | Q/mcp2、desktop-iso、H | C | Q、H | 重启后原 revise 外只新增 retry。模拟授权通过真实宿主入口查询并明选，决定来源 mcp。原命令审批和写回证明仍受限。 | pass |
| C4 | 旧摘要失效、原子结算 | 异步核验、并发、撤权及同作业二试 | Q 三路、desktop-iso、H | C | Q、H | 断连 access-revoked，重授或开关变化 decision-stale。目标、独立来源、所有者及联合项目在核验或提交时撤权被拒。竞争两请求一成，保留本人、内置或 MCP 真来源。 | pass |
| F1 | 最近故障同源、可重查 | 事实、终态、重启、日志和视图 | Q/mcp2、explicit2、H、U、R | C | Q、H、U、R | 受控第七次 429 余时不足，时间、调用、角色、阶段、状态、次数、重发安全性和下一步重启一致。接管后仍可读，旧错不补造。保存失败阻断并提示。 | pass |
| F2 | 不泄漏原始错误 | 敏感注入、字段白名单与投影 | 三端、R、S、H、U、Q/guard | C | A1–3、R、S、H、U、Q | 核模拟密钥、网址及正文未进入新增事件、持久化事实和诊断。损坏字段被拦，MCP 隐藏注入值，双语界面拒绝污染数据。 | pass |
| A1 | 分层、兼容、同版本回归 | 写集、类型、导入、完整运行记录 | Q/summary、layers3、两端类型、以下各套件 | C | Q、各节点、独立验收 | 类型及增量分层通过，当前恢复与接管用例通过。原有跨层导入、无关失败及环境缺口见下。 | pass |

## A1 原始结果与限制

复算 [Q/summary.txt](../../release-output/delegation-recovery-1226-check/Q/summary.txt) `25D4818E5D48` 所列 37 组命令及日志 SHA-256，核对退出码或中断记录，均相符。汇总退出 0 只说明汇总校验成功。

- types2 `595E7611F857`、renderer `87E693F55411` 退出 0。layers 初次检查器加载失败，layers2 将 Pi 的 import type 计入运行环。layers3 `DF2BB82AC1EE` 排除类型后运行图无新增环，空白检查通过，**严格分层仍退出 1**。独立对照覆盖前备份，interface.ts 对 resolve-role、resolve-boundary，model/runtime.ts 对 runtime-shared、diagnostics 的四条导入均已存在。本次未新增相同问题。原卡按核验后投影，沿原公开入口校验，传输事实由模型事件传递，服务统一判定。
- 退出 0 的套件有 guard 24/24、tools-iso 120/120、direct-iso 75/75、four1-iso 25/25、ack1-iso 11/11、receipts1-iso 4/4、feedback `BC1F5F5411A3` 4/4。shared 224 过、5 跳过。ui 733 过，跳过 8 项已构建界面及 3 项私有样本。adapters-previous 461 过、1 跳过。首轮沙箱存在链接 EPERM，tools、adapters-final2、adapters-iso 中断，见 Q/interrupted.txt，不计通过。
- [desktop-iso](../../release-output/delegation-recovery-1226-check/Q/desktop-iso.txt) `270CBBD78ED6` 退出 1，1,355 过、2 项联网安装跳过、4 败。与[上轮原始输出](../../release-output/review-feedback-1222-check/Q/desktop.txt) `2BCB3E1D54FE` 同位同错，涉及 genesis-bootstrap:151、operator-channel:299、p0-halt-and-images:144、shell-escalation:486，仍交原属主跟踪。
- [adapters-bounded](../../release-output/delegation-recovery-1226-check/Q/adapters-bounded.txt) `1CD9885D7C4A` 退出 1，942 过、2 项平台用例跳过、2 败。Pi injected-runtime:185、193 在建目录与文件符号链接时 EPERM，未执行目标存储断言，不认定通过。两项涉及既有存储防护，未作为本次恢复机制证据。三端本次受控恢复用例均单独核到成功输出。

## L1 运行目录

使用 Get-FileHash 复算[旧 W 清单](../../release-output/review-receipts-1222-check/W/candidate.json)中的 EXE、package.json、app、src 共 638 件，叠加[上轮清单](../../release-output/review-feedback-1222-check/Q/sources.sha256)得到 641 件。按 C 覆盖 24 份运行源码与 4 份渲染产物，[备份](../../release-output/slipstream-local-win/before-delegation-1226-source/) 25/25 符合覆盖前版本，[运行目录](../../release-output/slipstream-local-win/win-unpacked/) 644/644 符合，命令退出 0。旧 JS 文件保留，index.html 指向 index-Dqpqea5q.js。未打包。目录核对仅证明磁盘内容，实际加载版本及 L1–L3 另核。

## A3 二轮 · Claude 失败后的停稳判断

**本次返工的受控时序验证通过。二轮合并候选的完整验收证据不足，未在原单运行。** 依[统筹二轮交接](../scheduling/2026-12-26-delegation-recovery-nodes.md#a3-二轮返工)，复核 [A3/candidate-2.sha256](../../release-output/delegation-recovery-1226-check/A3/candidate-2.sha256) `9F6AA714923D`。相对 C 只有 [session.ts](../../src/provider/claude/session.ts#L1530) `CA11ECC55173` 与[测试](../../test/claude-adapter/model-recovery.test.ts#L289) `5C55AD06ECFE` 两行文件摘要变化。按原 Q 清单逐行替换对应行并保留顺序和换行，在内存重算得到二轮源码清单 `80D260197818` 和含测试清单 `75CCCE0D5636`（下称 C2），30/30、40/40 与工作区相符，dist 4/4 不变。dependencies-2 中 9 件相符，节点文档追加交接，原前 13,834 字节仍为 `37FE270B50E0`。运行目录的适配器仍是首轮 `EA7B0670D48E`。

| ID | 方案标准 | 应核证据 | A3 原始记录及摘要 | 候选 | 产出角色 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1、R2 | 等前次结束、沿原限退避 | 请求与结束时序、取消 | [06-slow-cleanup.txt](../../release-output/delegation-recovery-1226-check/A3/06-slow-cleanup.txt) `F9465C8D5430`，38/38 | C2 | Claude 适配器 | 同轮单号、单元素数组、两者一致三例均模拟 HTTP 500。1,000 毫秒时无判定或新请求，1,001 毫秒事件流结束后才记可重试，2,001 毫秒发第二次并成功。持续未结束到 600 秒、提前取消、较短期限均无第二次请求。 | pass |
| R3 | 关联与副作用防护 | 异步事件、签收、工具 | 同上及 07-feedback.txt `17BE6CEF4FB0`，14/14 | C2 | Claude 适配器 | 错号、冲突、多号、异会话、缺提交钩子、工具、排队及关闭后迟到内容均未声称停稳，工具处理效果只出现一次。原签收、回交与引用纠错专项通过。 | pass |
| F1 | 记录可信原因 | 诊断和故障对象 | 06-slow-cleanup.txt 及对应断言 | C2 | Claude 适配器 | 已确证失败保留分类、状态和尝试次数。清理期间被取消和到期的样本均仅见取消诊断，未取得新的失败回调记录，无法据此证明这两个分支的桌面或 MCP 持久化展示。 | insufficient evidence |
| F2 | 净化新增记录 | 诊断、错误注入 | 06-slow-cleanup.txt 及对应断言 | C2 | Claude 适配器 | 补记等待耗时和封闭原因码，检查注入敏感值未泄漏。 | pass |
| A1 | 类型、分层与同候选联测 | 增量检查及调用方回归 | 08-types.txt `B83E033D625E`，09-regression.txt `BBDDFCE624EF`，10-junction.txt `4E87180F28A9` | C2 | Claude 适配器 | 差异无新增导入。两文件严格类型检查退出 0，适配器与运行时定向回归 135/135，另测链接 1/1。各套件有重叠。未收到 C2 对受影响上层调用方和整体验收的更新证据。 | insufficient evidence |

上述五份记录均退出 0，命令见各文件开头。测试替换 SDK 查询并控制时钟。代码将失败后的事件流结束等待改为受首次故障余时与宿主停止信号约束，打断请求的确认另有 1 秒等待。真实原单没有记录完整请求关联和清理起点，不能认定旧版等待上限就是唯一停因，不能由受控结果推定实机可以恢复或授权接管。首轮实测结论及原卡阻断均保留。

## Q0 补证 · 已收到的失败在清理中丢失

按原 P1.0 第三节和 B1 复核[测试角色的 Q0 记录](../../release-output/two-roles-1226-check/Q/q0.md)，本节更新上表对 C2 的判断。复算 q0-baseline.sha256 `F84767CFB56B` 的 47 件，44 件等于 C2 和 dist，另有编排入口、作业状态与原测试夹具。q0-delta.sha256 `A80DE79C3AB2` 仅增加[上层联测](../../test/测试/two-roles.test.ts#L54) `E38149582AFD`。未操作实机。

| ID | 标准 | 应核证据 | Q0 输出及摘要 | 候选 | 产出角色 | 结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1–3 | 等待结束、串行重发、取消或到期停下 | 调用、结束、回合和安全性 | [q0-chain2.txt](../../release-output/two-roles-1226-check/Q/q0-chain2.txt) `B7ACE967E6B5` | C2 | 测试 | 第 1,001 毫秒结束，第 2,001 毫秒同输入重发成功。单回合、最大并发 1。取消和到期各 1 调，均禁止接管。 | pass |
| F1 | 运行时保留已知故障到终态，供原账记录 | 已匹配的结果帧、停止时刻、失败回调及写入路径 | 同上及 [q0-integrated.txt](../../release-output/two-roles-1226-check/Q/q0-integrated.txt) `B42F5909B5F3` | C2 | 测试、独立验收 | 取消和到期前均已收到 500，但到终态时两例均为 `failures: []`。实际尝试数、状态码与停因未送到原账记录入口。 | fail |
| A1 | 上层调用方、类型及适用回归 | 组合测试与检查范围 | q0-upstream.txt `D8EB09955EE8`、q0-types.cmd.txt `275646BF428E` 和上述两项 | C2 | 测试 | 上层联测缺口已补。tsc --noEmit 退出 0，121/121、3/3 和组合 124/124，范围重合。未覆盖完整 T3 组合。 | insufficient evidence |

**判断依据。** 临时项目使用默认工厂、受控 SDK query 和虚拟时钟。初跑 q0-chain.txt `46733FC168E6` 因自定义提供方的释放证明不足，退出 1。换为默认工厂后，复测与组合运行均退出 0。第 54 行送出带同轮标识的 500 错误结果，第 90 行等到关闭已开始，随后才在 1,100 毫秒取消或 1,250 毫秒到期。授权检查始终为真，回调仅收集事实。第 114 行明确断言零回调，故测试通过同时证实了这项缺失。

[适配器](../../src/provider/claude/session.ts#L1076)在关闭前核对输入和原生会话，取得状态码并记入 fault。[运行时](../../src/service/runtime/session.ts#L1186)遇中断可在生成 turn.modelFailure 前返回，终态[仅在已有该事实时](../../src/service/runtime/session.ts#L1485)调用 onFailure。[宿主](../../app/desktop/direct-delivery-delegation.ts#L49)通过该回调更新 modelFailures。受控联测未访问实际数据库或界面，已足以判定原通道未收到这笔故障。取消后禁止重发和忽略迟到结果仍然正确，先前取得的可信故障应保留。若取消前没有可信失败、结果迟到或已撤权，不据此要求补写。

由统筹交运行时核心、Claude 适配器与桌面窗口原属主核对交接。复测上述两例，核已知 500、实际 1 调、不可重发、对应停因和重启后原记录，保持无二次请求、无接管、无敏感值泄漏。不得为记录错误延长原期限或接纳迟到结果。
