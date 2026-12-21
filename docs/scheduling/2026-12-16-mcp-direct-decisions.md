# MCP 项目允许一次即可决策 · 角色指派 S1.0

2026-12-16 · 变更 T3 · **闸门 2 已确认，三单已交回，待独立验收。** [沟通记录](../communication/2026-12-16-mcp-direct-decisions.md)已确认意图及[方案 v1.1](../planning/2026-12-16-mcp-direct-decisions.md)（SHA-256 前 12 位 `C79B7C714788`），含[复核](../planning/2026-12-16_review_mcp-direct-decisions.md) F1–F3，无选装项。基线为当前分支 `e20aa9dc` 加现有全部工作树改动。

## 团队和权限

**不变，新增写权为零。** 沿用[原调度](2026-12-15-mcp-decisions.md)中桌面窗口的两个固定上下文，分别处理许可与工单，原桌面 UI 无本轮任务。双语使用说明由现有装配角色在核心工单空出槽位后另开固定上下文接续。最多两名工作者并行，不切换身份。

- 责任和契约。桌面窗口组是 MCP 接口的唯一维护者。许可生命周期与原单结算可各自验证，旧工具语义及读卡资格有变化，复用原工具、存储、审计和命令审批。无需新增公共抽象、拆分角色或迁移文件。
- 归属和缺口。[桌面窗口第 1 节](../../角色卡/桌面窗口/boundary.md)（`29DFCB1749CE`）已有主入口单文件、桌面目录、受托决策服务单文件、两项原 MCP 回归及本角色文档。[装配第 1 节](../../角色卡/装配/boundary.md)（`9FDD595795A1`）已有两份 README 单文件。桌面窗口缺少 README 写权，直接交原属主。无需人事增补。沿用已有测试中的 MCP 夹具，不扩展仅限直交验收回归的 `direct-delivery.test.ts`，不写 Model、reports 或渲染端。
- 工作量和证据。两条核心路径都有异步失效、兼容性和反例测试，并行能提前核对交界。装配只核对两个语言版本，独立验收按组合候选判定。旧版二次授权、重试及其调用方证据需重验。

## 排他写集和交接

下表无前缀的代码路径相对 `app/desktop/`。每项只按需改列出的文件。目录授权不扩大本任务写集。

| 工单及属主 | 独占写集 | 验证责任 |
| --- | --- | --- |
| D1 桌面窗口 · 项目许可 | `app/main.ts`、`external-ai-launch-access.ts`、`external-ai-launch-protocol.ts`、`external-ai-access.ts`、`external-ai-mcp.mjs`、`external-ai-approval-window.ts`、`external-ai-approval/` 下的 `labels.json`、`window.js`、`index.html`、`preload.cjs`、`window.css`，以及 `test/桌面应用/interface.test.ts`、`角色卡/桌面窗口/api-spec.md` | 首次许可一次、旧许可和冷启动零次、旧探测只查询、两类提示、拒绝关窗超时、客户端及旧入口隔离、明确项目号、停服和断连、撤销重授、命令独立审批及拒绝不执行。 |
| D2 桌面窗口 · 读卡与结算 | `src/service/direct-delivery/public.ts`、`direct-delivery.ts`、`direct-delivery-failure.ts`、`direct-delivery-recovery.ts`、`direct-delivery-worker-workspace.ts`、`direct-delivery-joint-source.ts`、`shared-contract.ts`、`external-ai-task-view.ts`、`interface.ts`、可新增私有 `direct-delivery-mcp.ts`，以及 `test/桌面应用/acceptance-evidence.test.ts`、`角色卡/桌面窗口/docs/change/2026-12-16-mcp-direct-decisions.md` | 四类卡正反例和审计、异步撤权与并发只结算一次。模拟 C 组首次模型失败无推荐且本地代决策关闭，核对同轮证据、基线、写域及副作用后仅原单重试一次。覆盖缺证、错轮、中断、文件变化、本人专属及特殊恢复。独立验收全通过才允许交付，核查 delivered 和拒绝时无写回。 |
| D3 装配 · 使用说明 | 根目录 `README.md`、`README.en.md` | 对照 D1 的接口说明及 v1.1 逐项对齐一次项目许可、适用客户端、四类决定、命令另批、撤权和服务恢复，查清旧二次授权指引。 |

1. 沟通交回同版指派确认和 B1 后，调度复核实施指令、读写边界和在途冲突，记录预留再签发 D1、D2。按工作树当前内容增量改动，保留设置窗、游戏工单交接、联合验收及按需取证等已改和未跟踪文件。只用隔离开发数据，不连接、重启或更改真实游戏、工作台、批准记录及账本，不构建发布包、不发布。
2. D1 负责 `ExternalAiSelection` 的许可标识、实时有效性及供 D2 重取当前授权范围的主进程入口。D2 负责 `ContractScope`、实际依赖识别及卡摘要。先对齐类型，再联测撤销或替换 A 对 A、独立 B、依赖 A 的 B 三种结果，覆盖共享契约和联合来源。读卡和提交均不得以客户端参数充当授权。签名冲突交调度处理，严禁互改。
3. D1 交出稳定接口说明后签发 D3。三单回传改动清单、环境与候选摘要、命令、结果和未测项。合并候选复跑受影响调用链、类型、完整适用回归和差异检查。调度将版本、路径及证据经沟通交独立验收做 B2。新增写权需求先停对应项，经沟通重开指派确认后才交人事。

## 签发记录

沟通已记录客户确认 S1.0（`B7BFD59A53ED`）及实施指令，[B1](../acceptance/2026-12-16-mcp-direct-decisions-b1.md) `F4559CC540C2`、v1.1、两方第 1 节均核对一致。桌面窗口卡 `98AE69C1A75D`，机器边界 `34E74736FC11`。项目无 `.ans/project.json`，沿用同仓前次调度记录。D1、D2 各自按表独家预留并签发首轮，互不写入。D3 等待接口说明。D1 在原 `decisionAccess` 内提供可选 `currentScope?: () => ContractScope | undefined`，每次由主进程按本次许可重读，D2 复核目标及实际来源。未取到所需许可时拒绝。仅在隔离临时项目和各自测试输出目录验证。

D1、D2 已分开启动，约定 `ContractScope.grants` 仅在主进程内部按项目身份核对许可替换。工作区初值见[文件摘要](../../release-output/mcp-direct-1216-check/before.csv) `2B3920BFDA5D`。D1 已交[接口说明](../../角色卡/桌面窗口/api-spec.md#MCP-项目决策) `79E635FEBD73`。D3 装配卡 `DA6B1365F533`、机器边界 `932965E88FFB`，独占两份 README，首个开发槽位释放后签发。Windows 开发验证另用隔离目录 `release-output/mcp-direct-1216-win/`，仅 `--dir --publish never`，不覆盖既有实例。

## 首轮进展

D1、D2 各自继续实施，保留写集。D1 首轮发现新临时目录取真实路径过早，D2 已恢复原服务先初始化的顺序，待复跑。D2 报首轮 17 项 MCP 通过，含原单并发提交后仅一次签发。尚待联合验证、D3 和 B2。

Windows Node v24.22.1 渲染类型通过。[常规 UI](../../release-output/mcp-direct-1216-check/ui.txt) 457 过、8 跳。[隔离 Electron](../../release-output/mcp-direct-1216-check/ui-electron.txt) 11/12，抽屉用例仍缺少 `mcp:workbench-read` 处理器。[前后错误相同](../../release-output/mcp-direct-1216-check/ui-relative.json)，[命令](../../release-output/mcp-direct-1216-check/ui-commands.txt)及退出码同目录。

D1、D2 已交回候选，分别 95/95、56/56，类型通过。D3 已按表签发，原两份 README 摘要 `CAE6DF1799D2`、`C8D221A0EE58` 未变，其他文件只读。

## 交独立验收 · R1

Windows x64、Node 24.22.1、分支 `codex/release-v2.4.0`。按 v1.1 及 B1 交 [17 项候选清单](../../release-output/mcp-direct-1216-check/candidate.csv) SHA-256 `FDDEB42A8B113A9A7F254BE2C6A8DE42C487632D9205C0928E0B779ACA3D28D0`，其中 D1 八项、D2 七项、D3 两项。[65 项证据清单](../../release-output/mcp-direct-1216-check/evidence.csv) `441BD6CA250A293CA86B8DB21C0255A166D09BC75115B2023702775C3FD24CFB` 已逐项复核，保留迭代过程中的失败及最终日志。[运行文件与上版差异](../../release-output/mcp-direct-1216-check/runtime-delta.csv) 11 项，无删除。测试输入与冻结值一致，仅两份使用说明在回归期间接续完成。

| 产出 | 当前证据与限制 |
| --- | --- |
| D1 · M1–M4、M6–M9 | [接口测试](../../release-output/mcp-direct-1216-check/D1/interface-final.log) 95/95。[隔离工单往返](../../release-output/mcp-direct-1216-check/D1/chain5.log)经真实 stdio、签名回调、HTTP、工单服务与命令审批。模拟 Electron 启动转发、授权窗口和模型失败。一次目录许可，无独立决策弹窗。原单批准、重试各记一次 MCP，重试后命令拒绝且未执行。暂停、恢复与重新授权后旧摘要无效。初测硬链接受限后在系统临时项目复测，修正了新目录初始化顺序及命令夹具调用编号。 |
| D2 · M5–M10 | [证据与审计](../../release-output/mcp-direct-1216-check/D2/evidence-final.log) 56/56，含 26 项 MCP。异步与原子提交阶段各核对目标、独立项目、共享来源、联合来源，许可变更用夹具模拟。原单无写入和受控写入各测一次，错轮、改动及缺证反例均有记录。新重试路径依赖 Claude 同轮本地诊断。过期、缺证或外部联合来源缺原始快照时拒绝。 |
| D3 · M1 | [中文](../../README.md) `4CBA1B31FF0F`、[英文](../../README.en.md) `1B670E455FAE`。装配静态核对 13 个工具名、许可与撤权用语、旧指引清除及两份文档各 8 条本地链接。 |

[组合命令](../../release-output/mcp-direct-1216-check/commands.txt)与退出码同目录。双端类型及限定路径差异检查通过。[T3 日志](../../release-output/mcp-direct-1216-check/t3.txt) `84061D4BE2A2`，1,316 项，1,310 通过、4 失败、2 个外网安装项跳过、0 取消，退出码 1。[前后核对](../../release-output/mcp-direct-1216-check/t3-relative.json)与[上版](../../release-output/verifier-explore-1216-check/package-r2/t3.txt)相比通过数增加 13，原 `genesis-bootstrap`、`operator-channel`、`p0-halt-and-images`、`shell-escalation` 四项的文件摘要、行号、用例和错误一致。常规 UI 和隔离 Electron 结果见上，旧抽屉失败仍在。

首次 Windows 目录构建受沙箱网络限制失败，保留失败目录，经环境审核重试成功。使用本地 Electron 和 `--dir --publish never`，沿用既有依赖警告。[目录比对](../../release-output/mcp-direct-1216-check/package/compare.txt) 623 个运行文件匹配，仅略过类型声明 `vite-env.d.ts`。[独立临时用户目录冒烟](../../release-output/mcp-direct-1216-check/package/smoke.txt) 19 项通过，直交及 Claude 包内探针通过。未实测 macOS、真实模型或实际用户的项目许可，未操作在跑的游戏、工作台、授权及工单，未发布。
