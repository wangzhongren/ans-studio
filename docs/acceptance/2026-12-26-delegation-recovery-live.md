**T3**。涉及授权接管与共享模型恢复，沿用[同候选 B2](2026-12-26-delegation-recovery-b2.md)的适用全量回归。实测补核运行版本、冻结件、原单、判定与送达。实测暴露的停稳判断问题须在原范围复核，变更后重验受影响部分。

# 《霜灯夜航》原单续验 · 12 月 26 日第一次实测

**内置恢复启动一次，规划调用遇到 HTTP 500，未形成决定。MCP 没有可用的 retry。仍为首次尝试，0 项已判、27 项待验，未送达。** 结果截至 12:02，时间均为 UTC+8。

依据[确认与实测记录](../communication/2026-12-26-delegation-recovery.md)、[P1.0](../planning/2026-12-26-delegation-recovery.md)和[B1](2026-12-26-delegation-recovery-b1.md)。沟通操作原流程，独立验收仅作只读复核。以下短码是 SHA-256 前 12 位。

## L1 · 运行版本与原件符合

- Get-Process 核主机 35304、客户端 38772 均于 11:57:57 从[原测试目录](../../release-output/slipstream-local-win/win-unpacked/)启动。主机 app.start 为 11:57:58.513。沟通记录 11:58:17 MCP 首读。未打包。复算 2.4.0 入口 app/main.ts `F5BE186D1F52`、desktop/interface.ts `F7CC1DB14CDC`、direct-delivery.ts `20A2E4A48877`、Claude session.ts `EA7B0670D48E` 符合 B2 与 Q/sources.sha256 `E0F0B056671E`。原目录 644 件核验见 B2。
- [上轮原卡](2026-12-22-review-feedback-live.md)与本轮启动前授权状态由沟通核对，原项目许可有效，两个独立开关开启。验收未读取或更改授权配置。Node DatabaseSync 以 readOnly 打开 `%APPDATA%/ans-cli/ans/direct-delivery/direct-delivery.sqlite`，按 delivery.data 中的 id 只取 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c`。当前记录 `8A35118D1140`，仅在内存副本去除 delegationAudit、modelFailures 后 JSON.stringify 摘要为原值 `BDFD3F4A1824`。
- 同级 direct-files 下按项目与工单定位。快照文件 `6533C225C20A` 深比较符合 integrated.snapshot。候选 `A87CE3442FB0` 的 17 件 blobs 长度与 SHA-256 全合。jobs[30].tests[10] 集成回执 `4D023017FC53`，stdout `3414BD841872`。进程、文件与数据库复核退出 0。

## L2 · 旧卡恢复触发，未进入二试

只取 `%APPDATA%/ans-cli/ans/diagnostics/ans-diagnostics-2026-12-26.jsonl` 中 pid 为 35304、11:59 这一分钟、component 含 claude、delivery 或 runtime 的七条事件。按文件顺序 JSON 解析为数组再 JSON.stringify，摘要 `0D821D8F4EDF`。两次失败日志的 requestId 与原卡持久记录 callId 相同。

| 时间 | 原始事件 | 观察 |
| --- | --- | --- |
| 11:59:09.628 | request.attempt.start | 规划代决策本次第 1 次请求 |
| 11:59:26.246 | request.recovery | Claude 标为 busy、unsafe |
| 11:59:26.247 | native.pump.finished | 事件流结束，state 为 finished |
| 11:59:26.336 | delivery.model.failure | HTTP 500，1 次，禁止重放，inspect |
| 11:59:26.368 | delivery.delegation.pending | model-error |
| 11:59:26.465 | delivery.model.failure | 同一调用更新为 manual |
| 11:59:26.466 | delivery.delegation.held | 保留原卡 |

卡 `01B1B2E9CE8C` 的唯一委托审计为 legacy、blocked，没有 stoppedCallId，决定数 0。沟通报告 MCP 查询仅见 revise，未提交决定。原卡存储选项仍为 revise、cancel。没有排队、活动或持租作业。三笔 exploration 摘要仍为 `60ECA3CE4C47`、`C125058BBD43`、`F405293E6F86`。作业 `receipt-b39eb02f-e6ad-472d-95f0-cfa044d9a50d` 仍是首次 attention，AC-1 的 29 查 1 交、170,522 字节原样保留。未新增判定、纠错、返工、补证或候选变动。

### 停稳判定返工范围

本次实机运行的 [Claude 适配器](../../release-output/slipstream-local-win/win-unpacked/resources/app/src/provider/claude/session.ts#L1503)在失败清理中最多等事件流 1 秒（626–634 行）。第 1503–1512 行只在生成失败事实的瞬间读取 pumpEnded，随后记录 request.recovery。第 1240–1245 行先置 pumpEnded，再记录 native.pump.finished。此处先有 unsafe，后有 finished。该版对这笔稍后才出现的结束事实没有再次核验路径。[运行时](../../release-output/slipstream-local-win/win-unpacked/resources/app/src/service/runtime/session.ts#L1500)又以当时的 stopped 为停稳证明前提，桌面不能仅凭清理完成自行恢复接管。

**建议同案退回 A3 复核这一时序并补迟到结束的受控反例。** 原始日志能证明先后次序，未记录等待起点、终帧与本次请求是否匹配、工具状态等，不能断定 1 秒超时是唯一原因，也不能推定等待更久一定可恢复。单独的 finished 不能证明重放安全或可接管。按 P1.0，停稳未证实则保留卡片。不得从日志补签、取消阻断或按旧卡再次自动启动。该限制适用于此次候选，更新后须另核。

## L3 · 送达目标未达成

原单无 verification、publication 或正式 receipt，未进入送达审批。本次属于内置尝试后未完成，未发生 MCP 接管。尚不能评判任何游戏条目是否合格。原单实际恢复与送达未通过，受控三路通过记录仅对应隔离样本。
