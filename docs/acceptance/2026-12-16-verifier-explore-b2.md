# 验收按需取证 B2

## R2 复核 · 2026-12-16

**R2 软件验收通过，限 E1–E4 的本地验证。可衔接两张桌面原卡续测。** 首版 E3b 和新增中文守卫问题已修复。S 与 O1 的实际验收及送达分别证据不足。两单仍须客户分别在原诊断卡填写恢复依据并选择“仅重试原验收”，保留资格检查、联合验收和写回审批。此结论不授权代点或发布。

依据[客户确认](../communication/2026-12-16-verifier-explore.md)、[方案 P1.1](../planning/2026-12-16-verifier-explore.md)（`184492e53baa`）、[B1](2026-12-16-verifier-explore-b1.md)（`b5504919ddb3`）及[调度 V1.0、增补 V1.1 和 T3 交接](../scheduling/2026-12-16-verifier-explore.md)。以下摘要为 SHA-256 前 12 位。证据目录为桌面窗口 [VF](../../release-output/verifier-explore-1216-check/VF-r2/)、[VH](../../release-output/verifier-explore-1216-check-r2/VH/)、共享代码维护 [VS](../../release-output/verifier-explore-1216-check/VS/) 和统筹 [P](../../release-output/verifier-explore-1216-check/package-r2/)。

本节只适用于 [R2 本机包](../../release-output/verifier-explore-1216-r2-win/win-unpacked/)，Windows x64、Node 24.22.1。独立核对 P 的 `package-sources.csv`（`5a5553a1e1b9`）622 个运行文件与包和工作树一致，`frozen.csv`（`0e382ba40078`）17 项、`test-sources.csv`（`a35a1d0df2ad`）159 项及 VF、VH 文件清单均相符。相对本地 R3 新增 4 个、修改 5 个桌面文件，未改运行时、模型、通用工具、报告契约和界面。相对首版仅取证 `2dda3f4b5b71`、主机辅助 `7cecf96b773f` 和文案 `2ac7187912f3` 变化。两版主机均为 `0d3410597533`，不能单凭主机摘要区分。

### 原反例与有效对照

独立验收用 Node 在内存导入 R2 包中取证、主机辅助模块，输入为脱敏 S `a9cadc9a2fe6`，同首版 AC-21、目录预算 16,000、取件预算 8,000、引文至多 80 字符。在 `consumeExploration` 后按 JSON 保存再加载，调用 `checkExploration`。原三段合用及逐一替换有效对照中的任一段，四组均返回纠错，保存行数为零。对照组取 `economy.py` 第 14 行、入口脚本第 194 行与同次回执第 2 行，获一条 pass，证据前缀 `2cc5ff30d394`。另核 P 的 `host-package.txt`（`2b002bcba8a9`）及脚本，四个反例均不能汇总，正例可汇总，其余项模拟缺证。该对照验证应用能核对已见证据的类型和出处。是否覆盖全部游戏行为仍须在真实验收中逐项判断。

### 按 B1 复判

| ID | 所需证据及实测 | 判断 |
| --- | --- | --- |
| E1a、E1b | VH `final-direct-delivery.log`（`a77b097cd602`）23/23。Pi、Codex、Claude 各经治理会话接夹具 provider，空工具、无历史、六轮。首轮目录不含正文，连续搜索、跨轮查实现和断言，先引命令头被拒，补实际输出再汇总。 | pass，限夹具链路 |
| E1c | P `replay-package.txt`（`d7509cb5d2eb`）与 VF `replay.txt`（`f6cb8136238e`）逐轮提示摘要一致。见下表。 | pass，限冻结输入对照 |
| E2a、E2b | VF `vf-host-suite.txt`（`e01a2ecef52b`）202/202，含 VH 重叠项。核普通及联合目录翻页、中文长行、无命中、二进制、工作目录替换、跨项与过期回执。仅元数据对象不发正文编号，路径、指令、错误编号、链接及撤权未越界。 | pass |
| E3a | VF 合跑与 VH `frozen-pending-card-restart.log`（`4082a3c03eb5`）23/23。两类超限均完整读回、重算，经恢复到写回预检。部分正文、解码失败和关键输出截断不放行。单文件超 64 KiB 用真实 Node 输出配模拟历史审批，原 Shell 仍拒绝新运行。总量超 256 KiB 用受审 Shell 实测。 | pass |
| E3b | 上述独立反例及正例、VF `behavior.txt`（`2289bfc27c12`）Node 与 Python。另核同批保留合法行、未发片段、伪造引用、缺回执、替身和输入漂移。 | pass |
| E3c | VH 直交及联合日志。未全、重复、冲突、缺总结不结算。混合缺证不豁免联合项。候选来源止于预检，正式来源重核后按原批准写回隔离项目。 | pass |
| E4a–c | VH 直交与 `frozen-interface.log`（`a71c4209576f`）94/94。已收未处理、已存一批、仅缺总结只续待办，同次尝试未延时。在途不明、时限耗尽、版本不符转问题卡。隔离 R3 加载两份中间账本，均重新索要两行。核对重复唤醒、撤权、迟到、旧卡和二次超时无自动重放。 | pass |
| E5a | S 原单 `c6d80ab36f33` 仍须核 AC-17 及全部其余项、客户与委托动作、正式报告、批准及写回回执。 | insufficient evidence |
| E5b | O1 `a2a1d2dff214` 单列，仍须核 AC-5、A/B/C 正式来源、其余项及实际送达记录。 | insufficient evidence |

### 桌面提示对照

按同一冻结输入在桌面 `#runRole` 入口计 UTF-8 字节。夹具读完全部可读材料，模拟缺证，止于结算前。累计输入大于原首轮，不能由首轮缩小推断线上总用量或超时改善。

| 脱敏输入 | R3 首轮 | R2 首轮 | 后续峰值 | R2 累计 | 包内轮次、取件记录及耗时 |
| --- | ---: | ---: | ---: | ---: | --- |
| S `a9cadc9a2fe6` | 240,856 | 18,786 | 49,141 | 433,625 | 13 轮、27 条、446 ms |
| O1 `99616f7d4244` | 136,011 | 9,842 | 49,141 | 191,879 | 8 轮、14 条、68 ms |

### 范围与回归

VS `literals.json`（`325d7010ea03`）及 `changes.diff` 仅涉及主机旧验收提示 15 条删除，原 78 条保留 63 条，按客户确认只更新对应计数与摘要。守卫逻辑、白名单及负例保留。VS `test.txt`（`e16bde545e9f`）10/10，P `guard-final.txt`（`a41c34801ece`）24/24。VH `final-types.log`（`b2f082a050dd`）及差异检查退出 0。P `smoke.json`（`08d13fdadfe5`）19/19。

T3 以 P 的 `commands-by-output.json`（`e55b0219fdd7`）为准。独立复核 P、VF 最终 `evidence.csv`（`0a2c6a2a3501`、`71c87051eea4`）32/32、18/18 文件摘要一致。P 的 `t3.txt`（`c4a085c61c11`）共 1303 项，1297 通过，4 失败，2 项在线依赖跳过，0 取消，退出 1。对照 `t3-relative.json`（`daad7ad8de84`）和前次原始日志，创世授权、操作员通道、停止状态、预加载桥四项测试文件、失败位置及原因均与旧版相同。渲染资源、UI 用例未改，复用首版记录，仍有抽屉夹具失败。既有失败和联网跳过保留原结果。本次变更路径及其回归未见新增失败。

## 首版初检 · 2026-12-16

**软件返工，S 与 O1 送达均待证。** 依据[客户确认](../communication/2026-12-16-verifier-explore.md)、[方案 P1.1](../planning/2026-12-16-verifier-explore.md)（`184492e53baa`）、[B1](2026-12-16-verifier-explore-b1.md)（`b5504919ddb3`）与[统筹 T3 交接](../scheduling/2026-12-16-verifier-explore.md)。本节仅针对主机 `0d3410597533`、取证模块 `31c11eff64f2` 的[本机包](../../release-output/verifier-explore-1216-win/win-unpacked/)。以下摘要为 SHA-256 前 12 位，文件相对[原始记录目录](../../release-output/verifier-explore-1216-check/)。

**E3b 可复现误判。** 独立验收用 Node 内存调用包内模块，按 `VF/probe.mjs` 读取脱敏 S 输入 `a9cadc9a2fe6`，只测普通行为项 AC-21。调用 `page(16000)` 后，以已发编号一次 `take` 下表三段，预算 8000 字节。每段引用开头至多 80 字符。未取业务实现或测试断言。

| 对象 | 实际取得内容 |
| --- | --- |
| `test/econ-owner/test_economy.py` 第 1 行 | 测试文件开头的说明 |
| `test/integration/test_integration.py` 第 57 行 | `if method == "delete" and args == ("all",):` |
| AC-21 执行回执第 1 行 | 引用命令头部 |

把目录及取件轨迹放入新尝试，以候选原值、上述 quotes 及单行 `status=pass`、`detail=test` 调用 `consumeExploration` 后，反馈为空。`checkExploration` 返回 AC-21 为 pass，绑定证据 `2cc5ff30d394`。首版 `direct-delivery-explore-evidence.ts` 第 173–176 行把另一测试文件当实现、普通分支比较当断言。此反例只证明逐项校验失守，未操作真实程序、账本或写回。由统筹交 VF 返工，复测各缺项与有效实现、可失败断言及同次回执的正例，连同 VH 恢复、汇总和写回预检重核。

| B1 | 产出及实测 | 初检判断 |
| --- | --- | --- |
| E1a–b | VH `frozen-direct-delivery.log`（`5b032073365a`），23/23。三端经治理会话和夹具 provider，分别验证空工具及五轮交接。无线上模型推断。 | pass |
| E1c | VF `replay2.txt`（`5eef2062d034`）在桌面调用入口重放。S 首轮 240,856 → 18,855 字节，13 轮 552 ms。O1 为 136,011 → 9,911 字节，8 轮 99 ms。后续峰值均 49,141 字节。夹具模拟缺证，终止于正式结算前。 | pass，仅隔离对照 |
| E2a–b、E3a | VF `vf-final.txt`（`38ef16dd3155`）60/60，含目录隔离、冻结取件、撤权、长行、二进制、两类超限及伪引文。VH `frozen-pending-card-restart.log`（`a7bc53d090b6`）23/23。超过 64 KiB 的脚本用模拟历史审批回执，原 Shell 仍拒绝。整批超过 256 KiB 用实际受审 Shell。 | pass，限上述覆盖 |
| E3b | 包内独立反例如上。合法行为证据缺失仍可存 pass。 | fail |
| E3c | VH 联合与普通结算用例通过，E3b 影响后续报告，修订后须补反例至结算。 | insufficient evidence |
| E4a–c | VH 直交日志含七种隔离恢复及两次 R3 加载，接口日志 `frozen-interface.log`（`82ccb3db93f7`）94/94。未发现中间结果经旧字段放行。修订后须按影响重核。 | pass，限已测路径 |
| E5a–b | VF `probe2.txt`（`1c8caf8605f5`）仅为原证明盘点，未见新正式报告或写回回执。 | insufficient evidence |

独立复算统筹 `package/frozen.csv`（`fca7b4c75ac9`）17 项及 `package/package-sources.csv`（`f414cee912f0`）622 项，首版包和工作树一致。Windows x64、Node 24.22.1。类型和差异检查退出 0，`package/smoke.json`（`f2afa26863ed`）19/19。常规 UI 457 过、8 跳过，Electron 11/12，原抽屉缺处理器。T3 `package/t3.txt`（`fbe08d1faf50`）1293 过、6 失败、2 跳过。其中第 1722 行起明确列出两个新增中文硬编码来源，分别位于取证文件第 14 行和主机辅助文件第 53 行。交统筹处理并复核基线差异，保留失败记录。
