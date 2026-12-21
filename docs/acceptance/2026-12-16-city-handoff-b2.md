# 《潮湾市》交接修复 B2 · R2

**通过，限 H1–H5 软件范围。** 2026-12-16，独立验收主上下文核对[客户确认](../communication/2026-12-16-city-handoff.md)、[交接 B1](2026-12-16-city-handoff-b1.md)（`dc1528895777`）、[联合 B1 的延伸范围](2026-12-16-city-joint-b1.md)和[返工调度](../scheduling/2026-12-16-city-handoff.md)。首轮 [H1 反例](2026-12-16-city-joint-b2-precheck.md)保留。R2 证明此版本能从真实 A 单的隔离副本重建文件，实际客户端操作及业务验收、写回另计。

## 候选与证据

下表均为桌面窗口 JF 交回的 R2 组合候选，沿用 JH 的脚本来源核对与 WO-A 诊断。Windows x64、Node 24.22.1。证据相对 `release-output/city-joint-1216-check/package/`，摘要均为 SHA-256 前 12 位。独立复算 `evidence-r2.csv`（`0380d98d49e2`）32 行及 `a-r2-hashes.csv`（`8bf2c7f1af6a`）4 行，全部相符。命令与重放脚本见 `a-r2-commands.txt`（`a12b041d518f`）。仅读取脱敏结果及代码，不接触生产库。

首包至 R2 的运行代码差异仅在 `direct-delivery-change.ts`（`084c2103896b`）和 `direct-delivery-files.ts`（`319c5bbd5aea`）。另核对 `acceptance-evidence.test.ts`（`c5ce69d766f4`）及[修复记录](../../角色卡/桌面窗口/docs/fix/2026-12-04_fix_verification-evidence-binding-and-partial-retry.md)（`d2b0b6f422c3`）。`ahsuite.log`（`ce6a5b703e81`）65/65，`aext.log`（`fa2c6188b5de`）47/47，类型与差异检查退出 0。下表中“桌面回归”均指该版 `ahsuite.log`。

| ID | 需要的证据 | 实际证据与判断依据 | 判断 |
| --- | --- | --- | --- |
| H1 | 同属主先后写入、合项及再次修订，核实最终字节与完成状态 | 见下方 A 单重放对照。桌面回归另验证合项后再次修订、实物回读及三代来源。仅取回仍授权文件，受影响项无旧完成记录。 | pass |
| H2 | 真实冲突、撤权、删除及不完整历史反例 | `a-red3.log`（`03db661e1b36`）修复前失败，`a-green3.log`（`43f244d04014`）修复后通过。三代用例含批准、归档、绑定、分代、整合、范围、摘要与依赖等 12 种反例，核对原快照不变。桌面回归覆盖异属主、乱序、篡改、收窄与删除。 | pass |
| H3 | 本项无写入复测与前后项各自的当前凭据 | 桌面回归 WO-B-H3 核对前项空变更、自测输入、脚本和回执，AC-3 至 AC-9 绑定前项，AC-11、AC-12 保留后项。交换历史次序结果一致。 | pass |
| H4 | 无执行、错项、失效或篡改的拒绝证据 | 桌面回归 WO-B-H4 去掉前项有效执行后缺证，逐项改变入口、输入、审批、角色、工作区、审计、回合、文件回读及作者来源均不能放行，恢复有效记录后再通过。 | pass |
| H5 | 原绑定项补测与补写分判 | 桌面回归 WO-B-H5、H2/H5 仅缺执行时七条指向原项只读自测，越界无写入目标，缺脚本或断言才补写，有效复测后无重复补证。 | pass |

## A 单隔离重放

`CityBench-1216/Evidence/continuation-1216/A-third.json`（`5e95dfc0566c`）显示前两次新建都从同一基线起算，后项在第二次结果上续写。结合 `a-structure-ro.log`（`16f747ca2836`）及[返工调查](../scheduling/2026-12-16-city-handoff.md)，仅可确认 v124 取证时找不到原整合快照，不能推断它从未落盘。代码要求相邻代、批准链、归档候选等于原基线、无沿用项、受影响项与实际回交可核实，才允许从基线重新起算。

对照 `a-red2.log`（`5cd96d7c4935`）、`a-green.log` 与 `a-r2-replay.log`（后两者均为 `c171e27b782c`），三次均为 v124、对象 `ff19504d5051`、18 份冻结件、候选 `63477088d34d`。修复前报 `delivery-rebase-owner-conflict`。源码与实包重建均得到新快照 `0e3f6089bb88`，文件清单与原冻结候选逐项相同，`economy.py` 为 `6ec819c54657`，`test/a/test_economy.py` 为 `656d9e7c40dd`，与五单起点及第三次冲突记录相符。`itemIds` 和 `taskIds` 均为空。

## 实包、对照与未完项

- `release-output/city-joint-1216-r2-win/win-unpacked` 的 `r2-package-sources.csv`（`3dd627ee384a`）所列 618 个文件已逐一复算，清单、包内文件和工作区均相符。工作区多一份类型声明 `vite-env.d.ts`。外壳摘要 `91b11ea014df` 与首包相同，必须同时核对源码清单。`r2-smoke.json`（`63f5205a436b`）19/19。
- R2 限局部返工，重跑上述 112 项及冒烟，未重跑首包 1261 项。首包 `t3-final.log`（`012ff4065dc9`）1255 过、4 败、2 个联网用例跳过。另测旧抽屉 UI 失败。对照同级 `../baseline/` 的 `baseline.log`（`554f96bf6ba8`）、`app.log`（`5d53b58f9bce`）和 `ui.log`（实物 `529bded6ee76`，调度初报 `5bab967292e1`），提交 `e20aa9dc` 叠加设置窗后，创世授权、Pi 会话、demo 停止、preload 断言及 `mcp:workbench-read` 夹具五处失败均同样出现。保留失败结果，不归因于 R2。
- [联合验收](2026-12-16-city-joint-b1.md)单独结算。R2 补测覆盖 J1 声明、J5 双语言证据以及审批、预检转正式、撤权和重启等隔离流程。角色和审批答复由夹具模拟。J1–J7 的组合判断及 J8–J10 原单、O1、双路线外测与真实写回均不在本次 H1–H5 通过范围内。
