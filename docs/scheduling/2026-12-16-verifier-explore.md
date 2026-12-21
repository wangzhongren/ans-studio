# 验收按需取证角色指派 V1.0

2026-12-16 · 变更 T3 · [沟通记录](../communication/2026-12-16-verifier-explore.md)已确认[方案 P1.1](../planning/2026-12-16-verifier-explore.md)（SHA-256 前 12 位 `184492e53baa`），[复核](../planning/2026-12-16_review_verifier-explore.md)四项已闭合。**闸门 2 已确认，实施交接见下。** 沿用 `e20aa9dc` 上的本地 R3 及[联合验收交接](2026-12-16-city-joint.md)，保留未提交的设置窗、工单交接及联合验收改动。

## 团队与唯一补权

沿用[桌面窗口](../../角色卡/桌面窗口/role-card.md)一个开发角色，分两个互斥写集并行。当前角色卡、[第 1 节](../../角色卡/桌面窗口/boundary.md)、[机器边界](../../角色卡/桌面窗口/boundary.yaml)摘要分别为 `f76e54c7d692`、`9184e8c62d22`、`b4eff4cd0b61`。现有目录覆盖桌面主进程及本角色变更记录，表中其余既有测试和接口文档均为单文件。

**仅申请补入 `test/桌面应用/direct-delivery.test.ts`，限直交验收回归。** [旧夹具](../../test/桌面应用/direct-delivery.test.ts#L386)解析首轮整份逐项证明后直接报通过，[恢复用例](../../test/桌面应用/direct-delivery.test.ts#L1287)还断言只调用一次。须改成实际取件、核证和分批交回，保留原业务断言和失败反例。查各卡均无该单文件或上级目录授权。客户确认后，人事仅同步 `角色卡/桌面窗口/` 下的 `boundary.md`、`boundary.yaml`、`role-card.md`、`changelog.md`，统筹重核版本与唯一归属。生产代码无需补权，不授权测试目录。

取件与会话恢复各有独立工作量，可同时准备和自测。两者同属桌面直交，只有一处主机接线，保留现有角色能减少交接。单人串行会推迟恢复验证，新增或拆分长期角色会重复文件与主机职责。仅变更桌面私有交互，复用原 Pipeline、报告和授权契约，不改 `src/`、通用工具、运行时、UI 或审批权限。涉及跨项目读权限核验和写回放行，按 T3 安排完整适用回归。由沟通衔接独立验收，开发自测单独交证。

## 任务与排他写集

桌面文件相对 `app/desktop/`，测试相对 `test/桌面应用/`，文档相对 `角色卡/桌面窗口/`。每行仅限列出的文件和同前缀桌面私有模块，按需修改。

| 节点与属主 | 独占写集 | 可核对交付 |
| --- | --- | --- |
| VF · 桌面窗口，冻结证据 | `direct-delivery-files.ts`、`direct-delivery-file-store.ts`、`direct-delivery-joint-source.ts`、`direct-delivery-verification.ts`、`direct-delivery-joint-flow.ts`、新增 `direct-delivery-explore-evidence*.ts`，测试 `acceptance-dispatch.test.ts`、`acceptance-evidence.test.ts` | 目录与正文分权、受限取件和片段核对、文件完整读回与逐项证明重算、有效回执和联合引文复核。交 E2、E3 的端口、搜索隔离、大文件及伪证测试。 |
| VH · 桌面窗口，直交主机 | `direct-delivery.ts`、`direct-delivery-roles.ts`、`direct-delivery-recovery.ts`、`direct-delivery-recovery-text.json`、新增 `direct-delivery-explore-host*.ts` 和同前缀私有文案 JSON，测试 `pending-card-restart.test.ts`、`interface.test.ts`、`direct-delivery.test.ts`（上述补权），文档 `api-spec.md`、`docs/change/2026-12-16-verifier-explore.md` | 唯一主接线。三端首轮与后续请求、逐项校验、私有状态、预算、中断恢复、旧卡兼容、正式结算和写回前复核。交 E1、E3、E4 的应用测试、变更记录与组合候选。 |

## 并行前交接

两方先对照 P1.1 确认以下输入输出和实际签名，再并行。VF 独占桌面私有取件接口及其类型，VH 独占模型交互、会话状态和调用点。涉及写集调整先停相应节点，交沟通重核角色指派。

1. VH 从原 `#verificationInputs` 传入候选元数据、已选可读文件、允许的差异与锁定约定、已核联合来源、逐项证明及回执、当前有效性检查和字节预算。VF 返回目录页、可发放对象编号及回执摘要。仅元数据文件不能取得正文编号或搜索结果。
2. VH 交当前尝试已发编号、关联项和本批请求。VF 按目录翻页、字面搜索、分段读行、回执详情返回片段、来源摘要、实际范围、续取位置、原始截断标志及可重核的取件记录。拒绝未知对象、路径、命令、越界和失效请求。VH 仅记实际送出部分，按无历史交接，记录实发字节和耗时。
3. VF 对原冻结对象完整读回后返回重算的证明、缺项和指纹，提供实际所见引文及联合核验结果。VH 在交项、恢复、汇总及写回预检复用同一路径，沿用原 `basis` 及兼容分支判重试资格。VH 按批调用 `verificationReport`，合法项与待办原子保存，纠错也不得把中间结果写入 `job.response` 或 `verificationDraft.rows`。同次尝试共用原十分钟、取消和重试限制，全项与模型总结齐备后全量复核。

## 顺序与放行

1. 统筹核对沟通记录的指派确认和实施指令、人事补权、独立 B1、原写入者已交回、现存文件版本及冲突。核对两方交接后分别预留 VF、VH。保留 R3 对照和旧包，不触碰在用实例或真实账本。
2. VF、VH 各交改动路径、逐文件 SHA-256、实际命令、原始结果和未测项。两者自测后 VH 合并联调。目标检查含 `npm.cmd run typecheck`、`node --test` 分别运行表中测试和既有 `direct-delivery-files.test.ts`、限本次文件的 `git diff --check`。再按 B1 做完整适用回归、隔离账本 R3 反向加载及本地独立目录打包与冒烟，禁发布。区分夹具、真实模型、桌面提示和线上实测，报告两单同口径首轮字节、后续峰值、轮数、耗时和轨迹。
3. 统筹将组合候选摘要、变更路径、节点、证据与 T3 标记交独立验收，按同版 P1.1、B1 和有效 B2 判断放行。失效部分重测，缺证补证，返工回原属主。未完成新验收时暂停切回 R3。
4. E5 由沟通衔接。软件本地验证后，S（`c6d80ab36f33`）、O1（`a2a1d2dff214`）须客户分别在原诊断卡填写实际恢复依据并选择“仅重试原验收”，仍核原重试资格。不得代点、改账、清计数或开新单。保留五单及 O1 历史，分列 AC-17、AC-5、其余条目、客户与委托动作、正式报告、批准及实际写回回执。软件验证和原单送达分别报告，待操作或受阻时写明原因。

## 实施交接

沟通已记录客户确认 V1.0（`4a795e8534f0`）及唯一补权。[B1](../acceptance/2026-12-16-verifier-explore-b1.md) `b5504919ddb3`。人事更新后核对角色卡 `98ae69c1a75d`、边界 `29dfcb1749ce`、YAML `34e74736fc11`、变更日志 `b9d494025be8`，直交测试仅归桌面窗口。仓库无项目级 `.ans/project.json`，只读 preflight-role 返回缺配置，按当前实卡和客户确认书面核对，不创建机器任务或套用测试配置。原节点已交回，当前主机 `c42a4f6e0891` 与 R3 一致。按上表分别独占预留 VF、VH，先对齐签名再并行。原始证据分别放在 `release-output/verifier-explore-1216-check/` 下各节点目录。本机包用独立目录 `release-output/verifier-explore-1216-win/`。

两个桌面窗口上下文相互确认私有接口后各自行事。VF 的 `exploreEvidence(value, inputs, files, bundle, current)` 提供目录、取件、重建证明与核验。VH 只消费当前候选的 `requests`、`quotes`、`notes`、`rows` 和 `summary`，按批保存。联合来源完整读回限已授权的验收用途，原工作项仍受单文件 64 KiB、整批 256 KiB 限制，验收专用来源不能用于工作项暂存。

### 两单冻结输入对照 E1c

VF 以 [replay.mjs](../../release-output/verifier-explore-1216-check/VF/replay.mjs)（`8f8f122507eb`）在内存替换授权、账本及取件端口，保留两版主机实际提示构造，在 `#runRole` 入口计 UTF-8 字节。旧主机 `c42a4f6e0891` 截至首轮，新主机 `0d3410597533` 用夹具搜索、批量读全部可读文件和执行回执、模拟缺证及仅补总结，正式结算前停止。未调用线上模型或操作原工单。详见[逐轮轨迹](../../release-output/verifier-explore-1216-check/VF/replay2.txt)（`5eef2062d034`）。

| 脱敏输入 | R3 首轮 | 新首轮 | 后续峰值 | 新版夹具全程 |
| --- | ---: | ---: | ---: | --- |
| S · `a9cadc9a2fe6` | 240,856 | 18,855 | 49,141 | 13 轮，27 条取件记录，552 ms |
| O1（日志 J）· `99616f7d4244` | 136,011 | 9,911 | 49,141 | 8 轮，14 条取件记录，99 ms |

[逐项证明核对](../../release-output/verifier-explore-1216-check/VF/probe2.txt)（`1c8caf8605f5`）显示 S 的 AC-17、AC-21 与 O1 的 AC-5 有执行回执。S 的 AC-1、3、5、7、9、11、13、15、19 与 O1 的 AC-1 仍有原证明缺项。夹具耗时、原证明缺项均不能代替真实验收；线上请求字节、真实耗时、批准及送达由沟通另记。

## T3 变更包

Windows x64，Node 24.22.1。下列记录均在本机 `release-output/verifier-explore-1216-check/`，摘要为 SHA-256 前 12 位。已核两组共 16 个不同文件及各自完整摘要，与 R3 逐件对照仅 9 个运行文件变化，均位于桌面窗口本次写集。独立验收依据为 P1.1 和 B1。

| 节点 | 实际变更清单与证据 | 自测结果 |
| --- | --- | --- |
| VF | [文件与摘要](../../release-output/verifier-explore-1216-check/VF/vf-hashes.csv) `e5a9d877f459`、[命令](../../release-output/verifier-explore-1216-check/VF/commands.txt)、[退出码](../../release-output/verifier-explore-1216-check/VF/exit.txt)、[最终日志](../../release-output/verifier-explore-1216-check/VF/vf-final.txt) `38ef16dd3155` | 6 个桌面文件、2 个测试。取件、权限、文件和证据 60/60，含普通及两类联合分页、长行、正文隔离、大文件重读和引文重放。保留最初沙箱硬链接失败及改用隔离临时目录的实测结果。 |
| VH | [文件与摘要](../../release-output/verifier-explore-1216-check/VH/files.sha256) `88bf541a7f2a`、[依赖](../../release-output/verifier-explore-1216-check/VH/dependencies.sha256) `8872d2b84a95`、[命令与结果](../../release-output/verifier-explore-1216-check/VH/results.txt) `90746a2244d3`、[变更说明](../../角色卡/桌面窗口/docs/change/2026-12-16-verifier-explore.md) | 3 个桌面文件、3 个测试、2 个文档。直交 23/23、接口 94/94、重启及联合 23/23，类型与差异检查通过。三端各经治理会话和受控 provider 验证五轮，工具为空。7 种恢复状态和 R3 两种反向加载通过。 |

单脚本超过 65,536 字节仍由原 Shell 审查拒绝。验收已有有效回执的分支用本地 Node 输出与模拟历史审批回执覆盖。整批超过 256 KiB 的用例实际执行受审 Shell，重启、预检后写入隔离项目。两种场景的原省略记录与完整读回各四次，详见 [VH 联合日志](../../release-output/verifier-explore-1216-check/VH/frozen-pending-card-restart.log)。

### 本机包与组合回归

[独立本机包](../../release-output/verifier-explore-1216-win/win-unpacked/) 使用本地 Electron，禁发布。[打包输出](../../release-output/verifier-explore-1216-check/package/windows.txt) `e26a6dfae4d1`。EXE `91b11ea014df` 与 R3 相同，版本由[入包清单](../../release-output/verifier-explore-1216-check/package/package-sources.csv) `f414cee912f0` 区分。622 个运行文件与工作树逐一相符，仅排除类型声明 `vite-env.d.ts`。[隔离冒烟](../../release-output/verifier-explore-1216-check/package/smoke.json) `f2afa26863ed`，19/19，另查直交依赖和 Claude 原生组件通过。

渲染类型通过。[常规 UI](../../release-output/verifier-explore-1216-check/package/ui.txt) 457 过、8 项须单开 Electron。[单开 Electron](../../release-output/verifier-explore-1216-check/package/ui-electron.txt) 11/12，含部分重复。旧抽屉夹具缺少 `mcp:workbench-read` 处理器，与[旧版对照](../../release-output/verifier-explore-1216-check/package/ui-relative.json) `8154592d99c7` 相同，渲染资源未变化。构建依赖警告也与基线一致。

### 首版阻断与指派增补 V1.1

首版暂不放行。[T3 首轮](../../release-output/verifier-explore-1216-check/package/t3.txt) 1,301 项，1,293 通过、2 项联网依赖跳过、4 项既有失败、2 项新增国际化守卫失败。独立验收另复现普通项 AC-21 在缺少实现和断言时误收通过。VF、VH 在已确认 V1.0 各自写集返工，补逐类反例和有效用例，模型指南统一转入 VH 原文案 JSON。保留首版及失败记录。

**本次仅增派既有[共享代码维护角色 shared-code](../../角色卡/shared-code/role-card.md)，客户已确认。** 该角色的[第 1 节](../../角色卡/shared-code/boundary.md#L8)已独占 `test/项目管理/shared/`。卡、边界、YAML 摘要为 `33527ed1a230`、`e1b2f739ea38`、`c5901ea11f38`。无补权或角色边界调整，不需人事改卡。桌面窗口无权改此测试，沿用唯一属主可独立复核一次性快照更新，无须拆分职责或增加长期角色。P1.1、B1、T3、原审批及其余分工不变。

| 节点 | 唯一写集 | 依赖及交付 |
| --- | --- | --- |
| VS · shared-code | [test/项目管理/shared/i18n-guard-protocol.ts](../../test/项目管理/shared/i18n-guard-protocol.ts)（原 `881802e8ce61`），仅 `app/desktop/direct-delivery.ts` 这一条的 `count` 和 `sha256` | 确认后取得冻结主机，对照 R3 逐字核查所删 15 条旧中文提示及其余协议原文，确认只从 78 条减到 63 条，独立计算新摘要。运行 `node --test test/项目管理/shared/i18n-guard.test.ts`，证明未审中文仍被阻止。交差异、摘要、命令及原始日志。禁止新增豁免、改守卫逻辑、其余项、业务代码与测试断言。发现数量或文本变化不符即停止报告。 |

[沟通已记录客户确认](../communication/2026-12-16-verifier-explore.md) V1.1（`35644a1d5575`）。主机冻结为 `0d3410597533`，统筹复核 VS 的卡、边界及原文件与上表一致，独占预留表中单文件。VF、VH 完成原范围返工，按冻结后的组合候选重新做适用回归、实包及独立验收。

## R2 返工交证

对应[独立验收首版反例](../acceptance/2026-12-16-verifier-explore-b2.md)。下文与首版证据分开保留。核对 VF、VH 的 16 个文件，哈希全部与工作树相符。相对首版，包内仅取证模块 `2dda3f4b5b71`、主机辅助模块 `7cecf96b773f` 和文案 `2ac7187912f3` 变化。

- VF [文件摘要](../../release-output/verifier-explore-1216-check/VF-r2/vf-hashes.csv) `1e67075ca257`、[执行命令](../../release-output/verifier-explore-1216-check/VF-r2/commands-by-output.json)、[退出码](../../release-output/verifier-explore-1216-check/VF-r2/exit.txt)。S 的 AC-21 按原 8,000 字节、80 字符引文复现。[修前](../../release-output/verifier-explore-1216-check/VF-r2/red.txt) `6f034e0aeec0`，三种分别替换和三者合用均误过。[包内复测](../../release-output/verifier-explore-1216-check/package-r2/host-package.txt) `2b002bcba8a9`，把另一测试当实现、普通分支当断言、有运行输出却只读命令头，四组均拒绝。正例可用于汇总，其他项模拟缺证。另有[本地 Python 与 JS 实测](../../release-output/verifier-explore-1216-check/VF-r2/behavior.txt)。应用只作可复核的最低检查，实际语义仍须独立核验。
- VH [文件摘要](../../release-output/verifier-explore-1216-check-r2/VH/files.sha256) `c213c2080793`、[结果](../../release-output/verifier-explore-1216-check-r2/VH/results.txt) `a4e9c243db50`。三端各六轮，首次只引回执命令头被拒，补实际 Node 输出后通过。含恢复与隔离写回 140/140。更新协议快照前的 8/10 国际化结果单独保留。VF 与 VH [合跑](../../release-output/verifier-explore-1216-check/VF-r2/vf-host-suite.txt) `e01a2ecef52b`，202/202，含上述重叠测试，类型和差异检查通过。
- [R2 包](../../release-output/verifier-explore-1216-r2-win/win-unpacked/)使用本地 Electron。[入包清单](../../release-output/verifier-explore-1216-check/package-r2/package-sources.csv) `5a5553a1e1b9`，622 个运行文件均与工作树相符。[冒烟](../../release-output/verifier-explore-1216-check/package-r2/smoke.json) `08d13fdadfe5`，19/19。按[执行环境](../../release-output/verifier-explore-1216-check/package-r2/environment.json)、[日志到命令映射](../../release-output/verifier-explore-1216-check/package-r2/commands-by-output.json)和[退出码](../../release-output/verifier-explore-1216-check/package-r2/exit.txt)查证，并行追加的文本命令记录有缺行。

### R2 首轮与分批读完全部可读材料

[工作树及包内逐轮对照](../../release-output/verifier-explore-1216-check/package-r2/replay-summary.json) `f1adbfe5fe78`，提示摘要逐轮相同。表内字节为桌面发出提示的 UTF-8 长度。夹具主动读完所有可读材料，累计输入会超过旧版首轮。该对照只证明首轮及单批受控，无法推断线上时延、总用量或客户两单的实际结果。

| 输入 | R3 首轮 | R2 首轮 | 后续峰值 | 轮数 | R2 累计 | 工作树 / 包内时间 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| S | 240,856 | 18,786 | 49,141 | 13 | 433,625 | 455 / 446 ms |
| O1 | 136,011 | 9,842 | 49,141 | 8 | 191,879 | 67 / 68 ms |

### R2 协议快照与回归依据

[VS 核对记录](../../release-output/verifier-explore-1216-check/VS/summary.json) `b97f420130b9`。首次探测不能调用旧版 TypeScript 解析接口，改用 Vite 语法树与守卫双重核对。R3 第 2218–2239 行的 15 条旧提示已删，保留的 63 条逐字同序。VS 仅更新一处计数和摘要，文件 `cb5eec5900d0`，主机协议新摘要 `0c1627591924`。原守卫含额外中文拒绝反例 10/10，通过[组合国际化检查](../../release-output/verifier-explore-1216-check/package-r2/guard-final.txt) `a41c34801ece` 24/24。VS 未改运行代码。

[R2 与 R3 运行文件差异](../../release-output/verifier-explore-1216-check/package-r2/runtime-delta.csv) `e0afa4dbaea6` 仅 9 项，无删除。核对[组合测试清单](../../release-output/verifier-explore-1216-check/package-r2/frozen.csv) `0e382ba40078` 的 17 项输入（含 3 项未修改的桌面依赖）和[守卫快照](../../release-output/verifier-explore-1216-check/package-r2/guard.csv) `9759f7845de8`。生产及自测变更路径以 VF、VH、VS 各自清单为准。渲染资源与旧 UI 测试未变，复用前述 UI 结果。

[T3 最终日志](../../release-output/verifier-explore-1216-check/package-r2/t3.txt) `c4a085c61c11`，1,303 项，1,297 过、4 败、2 项联网依赖跳过、0 取消，退出码 1。对照 [R3 失败记录](../../release-output/verifier-explore-1216-check/package-r2/t3-relative.json) `daad7ad8de84`，`genesis-bootstrap`、`operator-channel`、`p0-halt-and-images`、`shell-escalation` 的测试文件、行号、用例、错误与原记录相同，仍未通过。首版两项新增守卫失败已消除。

统筹重新校验[组合证据清单](../../release-output/verifier-explore-1216-check/package-r2/evidence.csv) `0a2c6a2a3501` 32/32、[取证自测清单](../../release-output/verifier-explore-1216-check/VF-r2/evidence.csv) `71c87051eea4` 18/18，包含最后追加的命令与退出码。三节点均已交回，R2 交独立验收复判。未发布、未连接线上模型，未改动真实工单及在用实例。E5 由沟通衔接。
