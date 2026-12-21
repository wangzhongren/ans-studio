---
id: test-verifier-session-1216
type: change
title: 原单验收复演与受限客户端检查
created: "2026-12-16"
updated: "2026-12-16"
timezone: Asia/Shanghai
status: implemented-unverified
related: []
events:
  - date: "2026-12-16"
    kind: designed
    summary: 隔离重建原卡，分别检查旧证重放、一次续验和交付凭据。
  - date: "2026-12-16"
    kind: implemented
    summary: 源码隔离四组送达八文件，正式包与真实原单待核。
  - date: "2026-12-16"
    kind: implemented
    summary: 最终 Windows 包隔离复演完成，已登记回归失败与未测场景。
---

# 四张旧卡能否安全续验

按 [P1.1](../../../../docs/planning/2026-12-16-verifier-session.md)、[B1](../../../../docs/acceptance/2026-12-16-verifier-session-b1.md) 和 [节点交接](../../../../docs/scheduling/2026-12-16-verifier-session-nodes.md)，Q1 先核旧卡依据，再在临时项目与独立账本复演。原单的绝对路径只作比对数据。核对 Q0 输入、冻结字节和旧指纹，说明隔离项目身份对指纹的影响。

用 `node test/测试/verifier-session-replay.mjs` 运行受控 Claude 工厂，经桌面应用和真实角色入口检查预核前后选项、失效、一次迁移、逐项确认、结算和写回预检。只在隔离环境模拟审批并核对落盘摘要。测试脚本不执行游戏，不连接真实服务，不提供命令许可。

用 `node --test test/测试/verifier-session.test.ts` 检查独立客户端。仅允许四张原卡的项目列表、状态、结果和已核对的 retry。项目、候选、回执、卡或摘要失配即停，响应不明只查询。记录脱敏计数、阶段与摘要。Q2 组合回归与包内检查、Q3 正式实测另按调度执行。夹具不能证明模型判断、真实授权或原单送达。

## Q1 实测

Windows，Node v24.22.1。将本机私有临时目录放在 `ANS_Q1_COPY`，四行副本按[Q0 清单](../../../../release-output/verifier-session-1216-check/Q/q0-readonly.json)钉住摘要。运行 `node test/测试/verifier-session-replay.mjs <副本目录> <MistBell-1216 档案根> [应用代码根]`。原端为 slipstream-local-win，未切入的 mcp-direct-1216-win 不作原端依据。按绑定摘要只读核到共享契约版本 data 等于 `JSON.stringify({body: apiV1.trim()})`，来源为档案根下的 `docs/planning/api-v1.txt`。正文仅在内存核对，复演只用档案与副本。

先以原身份、原回执、原基线、冻结文件和共享契约重算四组原 basis、指纹和已读页，均吻合。再把项目和 worker 工作区改指临时目录，重建独立共享契约、冻结文件及账本。身份变动导致页号、页摘要和指纹变化，按原请求和原预算重新发放，逐页要求长度、起止行、偏移和正文摘要相符。未在原单写入新指纹，未把过去的零采纳标为通过。

[最终隔离记录](../../../../release-output/verifier-session-1216-check/Q/q1-08.log)使用假配置与内存 MCP 工具调用，真实桌面处理程序、runDirectRole、受控 Claude Provider。首次预核、撤权与冻结漂移时未给选择，刷新后只准重试一次。每张卡各有一次遗漏运行结果的提交被拒，补齐后全部采纳。每卡一个会话，应用重放后以夹具客户批准写回，核对交付日志、回执和两份实物 SHA-256。

| 组 | 尝试变化 | 已存调用 | 交付取证页 | 采纳 | 隔离文件数 |
| --- | --- | --- | --- | --- | --- |
| A | 3 → 4 | 28 | 6 | 19 | 2 |
| B | 3 → 4 | 15 | 7 | 5 | 2 |
| C | 2 → 3 | 23 | 6 | 14 | 2 |
| D | 2 → 3 | 28 | 6 | 19 | 2 |

A 的原 discover 回执未列显式入口，MCP 结果没有这个脚本的记录。按原行摘要、批准记录、当前作业和 2 份实物独立核对，另须服务端按原依据预核成功。B/C/D 的结果还核对原工具调用、脚本与审计摘要。没有从历史回执还原当时执行器环境或重新执行游戏。客户端[定向测试](../../../../release-output/verifier-session-1216-check/Q/q1-client-1.log) 3/3，主类型检查退出 0。初版脚本的路径大小写、原身份页号重发、将交付摘要混同于回执编号、错误使用仅查询在办任务的 get 等问题保留初测记录；沙箱首次写回拒绝硬链接 EPERM，改在沙箱外临时隔离目录验证。

## 正式客户端运行提示

仅在调度另行派发、核准持有配置后，进入仓库根目录，以可交互 stdin 运行 `node test/测试/verifier-session-mcp.mjs --hold <副本目录>`。只从本机剪贴板读取一次统一客户端配置，核对当前用户配置目录和 `release-output/slipstream-local-win/win-unpacked/ANS Studio.exe` 及其内置桥接脚本。显示 HELD 代表内存已保留配置，尚未启动桥接。不要将剪贴板、凭证或原始工具响应保存到日志、参数或文件。

保持该进程，等待工作台正常退出、由负责角色完成原路径切换并确认同候选启动后，再按调度逐张输入以下指令。每行将 A 换成本次指定的 A、B、C 或 D。

1. `check A` 仅查项目列表、当前卡、候选和回执并刷新预核。重名或卡片、权限不匹配即停。
2. `renew A` 先复查同一张卡与摘要，再提交一次现有 retry。仅在获准实测时执行。出现 STOPPED、unconfirmed、中断或其他非预期响应后只做只读核对，不重发。
3. `read A` 查询状态、未结数及交付回执。待批、补证或需人工处理均保留原状态，不选择任何额外选项。
4. `quit` 关闭客户端。会话不保存配置，切勿用重启恢复不明请求。

Q1 未读取真实剪贴板、未连接真实模型或服务、未决定任何原卡。正式客户端的 SDK 与实际工作台传输尚待后续核对。

## Q2 组合与最终 Windows 包

T3，共享会话、审批资格与写回路径联动。Windows x64，仓库 Node 24.22.1，HEAD `e20aa9dc` 加现有工作树。详见[实际命令](../../../../release-output/verifier-session-1216-check/Q/q2-commands.txt)、[节点输入复核](../../../../release-output/verifier-session-1216-check/Q/q2-inputs.json)和[回归对照](../../../../release-output/verifier-session-1216-check/Q/q2-baseline.json)。未跑公网安装、真实模型或 macOS 测试。未操作真实工作台、正式授权、剪贴板、工单或原账本。独立验收与真实实绩仍待核。

| 检查 | 结果与限制 |
| --- | --- |
| 主类型、渲染类型 | 均退出 0 |
| [全桌面、直交及 i18n](../../../../release-output/verifier-session-1216-check/Q/q2-t3.txt) | 1,326 项中 1,320 过、4 失败、2 项外网安装跳过，退出 1。较上次多 10 项通过。genesis-bootstrap、operator-channel、p0-halt-and-images、shell-escalation 的失败名称、位置、错误首行和测试文件摘要均与 mcp-direct-1216-check 一致。 |
| [UI](../../../../release-output/verifier-session-1216-check/Q/q2-ui.txt) 和 [Electron](../../../../release-output/verifier-session-1216-check/Q/q2-ui-electron.txt) | 常规 UI 457 过、8 跳，退出 0。独立 Electron 11 过、1 失败，退出 1。抽屉测试第 161 行仍缺 mcp:workbench-read 处理器，同上次。 |
| [会话、三端与受限客户端](../../../../release-output/verifier-session-1216-check/Q/q2-session.txt) | 57/57，退出 0。受控工厂及本机响应夹具。Claude SDK 提示 allowedTools 先于 canUseTool，实际拦截走 PreToolUse。A2、A3 原始全套见各组 suite2.txt 与 15-isolated.log，本轮重跑会话相关路径。 |
| [Pi 全套](../../../../release-output/verifier-session-1216-check/Q/q2-pi-full.txt) | 按开发 CI 的 force-exit 与 600000 ms 上限运行，371 过、2 项 symlink EPERM、1 项 chmod 跳过，退出 1。与 A1 两个符号链接失败一致。[写入顺序单文件](../../../../release-output/verifier-session-1216-check/Q/q2-pi-write.txt) 3/3，退出 0，不能据此断定 A1 的原进程挂起已消失。 |

本轮只修改 Q 组的复演入口与本文。复演在指定包时核对运行程序所在目录，禁止从包外解析应用模块，对加载的 app/desktop 与 src 文件核对源码 SHA-256。最初的 PowerShell 直接运行 GUI 程序没有可核实的退出码和输出，保留空日志。改用等待子进程结束的启动方式，捕获退出码、原始输出并对照[源码重跑](../../../../release-output/verifier-session-1216-check/Q/q2-source.txt)。

[最终包记录](../../../../release-output/verifier-session-1216-check/Q/q2-package2.txt)显示，`release-output/verifier-session-1216-win/win-unpacked/ANS Studio.exe` 用内置 Node 24.21.0 执行，包版本 2.4.0，退出 0。校验 397 个加载文件均来自包内，主机摘要 `1B8D122A7B62`。A、B、C、D 各增加一次尝试至 4、4、3、3，各组重复决定均被拒绝。源码和包内均按上表四组的 57 项完成结构提交，夹具客户批准后分别回读 8 个隔离文件、4 张有效回执。该结果限桌面实际主机、内存 MCP 调用和受控 Claude 工厂，不能推定真实模型会给出相同语义判定。
