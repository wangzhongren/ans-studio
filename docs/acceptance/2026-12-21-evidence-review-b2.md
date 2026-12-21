# 逐项审查证据包 B2 · T3 · 通过（隔离候选）

共享模型、跨端传输及验收权限有变，核对结构、类型、真实模块联调及适用全量回归。复用同版未变部分的原始输出，仅以旧结果比对既有失败。**十项适用标准均通过。** 结论限下列源码与测试，不推及在线模型、旧工单实绩、安装包或发布。

[客户确认](../communication/2026-12-21-evidence-review.md) · [P1.1](../planning/2026-12-21-evidence-review.md) `407A523EF459` · [B1](2026-12-21-evidence-review-b1.md) `97D960A8FECE` · [E1.0](../scheduling/2026-12-21-evidence-review.md) `6064730F6D1B` · [节点交接](../scheduling/2026-12-21-evidence-review-nodes.md) `77909A38B89E`。独立验收主上下文顺序复核，未另开取证上下文。各项共用账本、候选和联测轨迹，逐项回查原始输出和对应代码。

**候选 K** 为 Windows、Node v24.22.1 下 HEAD `1fe3ffa563252d665d19eafa57bcd80a1ffa6b2d` 含原 D 组改动及[清单](../../release-output/evidence-review-1221-check/Q/final-candidate.sha256) `EBFB85C0E958DE6977A066190908E80282499E2C7E79548510C4ED6C10642704`。复核前后独立重算 47/47，与 [Q 排序清单](../../release-output/evidence-review-1221-check/Q/candidate.sha256) `9DE4D6AB40CA`、实际源码与测试差异集合相同。核对指派写集及三端清单，复算 [Q 汇总](../../release-output/evidence-review-1221-check/Q/summary.json) `695B70B5A28D` 中 15 份日志，摘要相符。下文短码为 SHA-256 前 12 位，命令和退出码见同名 `.cmd.txt`、`.exit`。

## 验收表

| ID | B1 标准 | 所需证据 | 实际证据与摘要 | 候选 | 产出角色 | 实际结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 19 项一次 600 秒内结算 | 回交至写回逐项轨迹、实物与耗时 | [q12](../../release-output/evidence-review-1221-check/Q/q12.txt) `17A95C6E8836`，nineteen | K | Q 测试 | 3,465 ms，1 次启动，19 次签收及提交，73 引用，零另取包、目录、搜索或补读。核对写回两件。 | pass |
| A2 | 双模块真实联合与撤权 | 逐模块四类引用、获批执行和拒写 | q12 的 joint、revoked，[桌面联测](../../release-output/evidence-review-1221-check/Q/t3c.txt) `235CC813D05F` 第 25–37 行 | K | Q、F 桌面窗口 | 真实加载来源项目及本地模块，同次 stdout，逐模块各四引。撤权后交付决定被拒，无文件或回执。 | pass |
| E1 | Worker 线索与真实证明分开核验 | 错号、重复、越界、错通道、漏填、歧义、冲突 | t3c 第 34、261、1779 行及[回交与证明](../../src/service/direct-delivery/reports.ts) | K | Q、V 桌面窗口、P 编排 | 有效相邻线索保留，缺定位仍取实物。运行定位须唯一匹配同作业实际回执，同轮成功不能掩盖失败。 | pass |
| E2 | 限项补查及冻结引用重放 | 签收、范围、用途、原文、断言和回执反例 | t3c 第 33–40、1286 行，q12 的 correction、duplicate，[引用核验](../../app/desktop/direct-delivery-session-receipts.ts) | K | Q、F | 40,766 字节包留续读定位，残缺回执无结果引用。搜索命中、错项、替身、无效断言和伪造结果不得证明通过。有效补读后可纠正。 | pass |
| E3 | 四种处理、返工及复验 | 已存行、报告、原属主、重测与重复停止 | q12 的 mixed、blocked，t3c 第 262 行及 repeated defect，[修复复测](../../release-output/evidence-review-1221-check/H/21-repair.txt) `3CF254680330` | K | Q、H 桌面窗口、V | 两项缺证一项缺陷，原属主改实现后合并只读重测，复验三项通过。待决保留首项，无正式报告。重复无进展停止，联合项不复用。 | pass |
| E4 | 客户例外、授权、审批与问题卡 | 桌面及 MCP 展示、越权、决定和发布摘要 | [H 终测](../../release-output/evidence-review-1221-check/Q/h-final.txt) `0E7EAAE8BE61` 第 8–15 行，t3c 第 263 行，q12 | K | Q、H、V | 已存数、当前项、剩余和停因可见，私有正文未外露。代决策和 MCP 不能接受缺证，客户明确接受后仍留 missing，须另批交付。 | pass |
| C1 | 三端首包与工具结果实际签收 | 注册、实发消息与后续响应、同批预交、删改、中断和取消 | [三端会话](../../release-output/evidence-review-1221-check/Q/session.txt) `77D0BE24DE50`，[Pi、Codex](../../release-output/evidence-review-1221-check/Q/adapters.txt) `42F50207814D`，[Claude](../../release-output/evidence-review-1221-check/Q/claude.txt) `C101AC9ABD10` | K | Q、R 运行时、A1–A3 适配器 | Pi 受控 SSE、Codex 本地 Responses 与 Chat、Claude SDK 和 CLI 接回环响应。核对提示、调用、结果及换会话。仅开轮或回显、改包、未确认传输不能激活，禁止同批预交。 | pass |
| C2 | 每次 48 KiB、每项 96 KiB，补查及停止上限 | 字节、空轮、拒绝、重放、分页和轮换 | t3c 第 1154–1160 行，q12 的 rotation、budget、duplicate、correction，[会话主机](../../app/desktop/direct-delivery-session-review.ts) | K | Q、S 桌面窗口、R | 19 项大样本两会话，累计 144,616 字节，项间轮换。拒绝计数、重放去重，补查限 4 次，连续 4 次无进展或累计 12 次未交项停止。 | pass |
| C3 | 认领起 600 秒，安全故障最多明确重试一次 | 期限、停因、并发、重启、保留预算和再次失败 | q12 的 interrupted、retry，H 终测第 8–13 行，t3c 第 264、1158–1160 行，[认领与决定](../../src/service/direct-delivery/public.ts) | K | Q、H、S、V | 到期和交付不明不可重试。并发仅一个决定入队，第二次重核已存项、继承未决计数，另起 600 秒，再失败无重试。 | pass |
| C4 | 仅新单启用，旧单、重放和回退隔离 | 版本删损、旧报告、待批与写回、旧端隔离 | H 终测第 1–6、34–36 行，t3c 第 256–264 行，[版本校验](../../src/service/direct-delivery/job-state.ts)及[回退说明](../../角色卡/桌面窗口/docs/change/2026-12-21-evidence-review.md) | K | Q、H、V | 旧记录按原版本恢复，混版无可执行动作且账本不变，拒删标降级。回退按停派、隔离未结 v3、保留已送达核对，未在客户现场回退。 | pass |

## 证据边界及回归

[隔离用例](../../test/测试/evidence-review-replay.mjs)用受控模型与模拟审批，实际执行获批的 `node exercise.cjs`，退出 0，核对写回 `exercise.cjs` 和 `rate.cjs` 全文，回执摘要 `1ecda81bd085`。从 q12 逐项复算 19 次调用，新增 51,645 字节，最大单次 3,776。启动 4.66 ms、签收 1,403.31 ms、受控判断 1.67 ms、重核保存 1,661.53 ms、结算及轮询 139 ms，分段未涵盖全部开销。11 个场景均过。保留 q7、q8 的混合返工失败，修复后复测通过。q10 重读旧原文触限，q12 分测重复原文停止与新原文纠正。三端是实际传输测试，未以在线模型完成 19 项。

[主工程](../../release-output/evidence-review-1221-check/Q/types3.txt) `595E7611F857`、[渲染](../../release-output/evidence-review-1221-check/Q/renderer3.txt) `87E693F55411`、[差异](../../release-output/evidence-review-1221-check/Q/diff.txt) `12D970418367` 通过。[分层增量](../../release-output/evidence-review-1221-check/Q/layers2.txt) `C5EC4B473876` 无新增违规，原有跨目录导入仍在。核对桌面交接经 Pipeline 进入 Service 公开入口，沿用原账本、专用工具和授权。第三版清单至 K 只改 H 一份、Q 两份测试，已由 H 终测 53/53 与 q12 覆盖。

桌面等回归 1,376 过、6 败、2 跳。W10 回环连接中断计父子两败，[整文件](../../release-output/evidence-review-1221-check/Q/chief.txt) `62C8EF5F3CD9` 复测 66/66。Pi 与 Codex 548 过、2 败、2 跳，Claude 144/144，[Electron](../../release-output/evidence-review-1221-check/Q/electron.txt) `880DCCB4DFEB` 11 过 1 败，[UI](../../release-output/evidence-review-1221-check/Q/ui.txt) `975B9870041B` 457 过 8 跳，会话 110 过 3 跳。各套有重叠。

其余七败逐条与[上轮对照](../../release-output/verifier-id-1221-check/Q/summary.json) `6FDA5FD55F9D` 的测试名、位置和错误相符，涉及创世授权、ShellGate、demo 停止、preload、两项 Pi 链接权限及 Electron 工作台处理器。没有证据表明由本次变更引入，未计通过，跳过亦未计通过。未操作真实工单、凭据或正式决定。候选、输入、契约或依赖改变须重核受影响项。
