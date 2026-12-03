# A11 已送达取证回交恢复 · B2 独立验收

2026-11-29。ANS 独立验收。生产候选 `c2cfb6662aea69c8224e08af62a6f21d912fe847`，树 `51523c879b4d3a3e3b5da46aa9b37c07e0c171a9`。测试提交 `78898e90cd3ad38d0f104446508062f50fc327c9`，树 `ca564473c7d7082aec8ebd270f8bd93ba48eb1f2`，相对生产候选只变两个测试文件。 独立核对生产写集及 `git diff --check`。[B1](2026-11-29_a11-formal-report-recovery-b1.md) [客户确认](../communication/2026-11-29_a11-formal-report-recovery.md) [调度](../scheduling/2026-11-29_a11-formal-report-recovery-task-plan.md)

## 结论

A11 已送达取证恢复通过独立验收。原项目由原取证角色补交了正式报告，未重跑四项原测试。原运营与质检随后完成了 V4 提请和候选回交，但草案超出只补 AC-15 第 36 条的批准范围，保持待批，业务尚未进入 A12b，未合并或送达。

| 检查 | 执行结果 |
| --- | --- |
| F1 准入 | 当前正式主窗口执行 `/恢复中断回交`，原实例 `dw-addb9d624d5ac97dabb8e7fadde594322f7d` 的事实 164 绑定 A11 entry 14、attempt 2、原取证角色和原工单 `dw-a7f4e0645aea408896fd46881cf069fd`、同候选与正式 V3。旧回合 `32406c4d-23f6-4428-b60d-aff8f44e1249` 成功送达且无正式回交。定向复跑核不匹配项目、工单、候选、标准、活动回合和原有效报告的处理。 |
| F2 一次正式补交 | 原工单仅出现一条成功的新恢复发送，事实 165 绑定新回合 `fb13deca-a7e1-457a-a5ec-670e0f8c779e`，旧发送仍在。事实 166 是原角色实际正式报告 `bab6e616f55dacd78243a9b228a1589e8173676c2b7be86cce9227bb441c9f1a`，167 是消费后的证据登记，原运营收到后续效果 168。受控原生测试在原角色回合中断、授权后待送达和正式报告登记后各核重启，重复与并发操作均维持一条授权、一条新送达、一份正式报告。 |
| F3 权限和原回执 | 原恢复回合实际只调用一次 `submit_report`；后续原运营只执行只读 Git 状态和日志，另经正式入口提交报告与修订请求。质检走正式修订工具。真实活动中前后台测试增量为 0。原事实 126–129 的键、摘要、退出和归属与基线相同。原生分别核命令、写文件、Git 写入拒绝，后台和派工入口不开放，格式错可在同回合修正。 验证期间关闭命令自动审批。 |
| F4 V4 未符合原批准范围 | 原 V3 下登记一条证据，事实 169 如实列仍缺 15 项。第 170 事实由委托幕僚选择调整来源，原运营实际请修、事实 172，原质检获派、173，并提交待批 V4、174。修订 `rev-690f6a3f0a1e379574c3e482d682b0ead5c940a5` 尚未批准。独立从账本复算待批稿 SHA-256 `0bb5d7309292a4769d3680eb564c4ed89346b50892111ec8d4b1b1900a4c89a5`，41 条中 19 条 `behavior` 改动，正文亦改。正文明确补回取得核心属主回执后引用并补核的句子，第 36 条结构化行为却仍无该条件，另加可放行替代核对的说法。只补第 36 条的验收条件未达。审批前关闭业务委托，保存原 V3 与原审批，现场没有 V4 文件。命令自动审批在此次验证结束时的恢复未获确认，业务委托保持关闭。 |
| F5 A12b、合并和送达 | 原业务仍在 A11 `implement` entry 14、attempt 2 等待，未到 A12b。Git 候选 `6cdb926e0a89031901d747c7db58dd067d0731c0`、主干 `9baa9f53dedf8d8a531be16a67840f9953c4ad93` 与前置一致，未实际合并。送达单和 ACK 均为 0。|

## 实际证据

- 独立定向 6/6，涵盖真实旧送达、已有原报告优先、一次新工单恢复、普通正式修订、桌面当前会话、报告校验和工具守卫。[编排](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/编排/durable-workflow/workflow-owned-dispatch.test.ts>) [桌面](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/桌面应用/durable-path-a.test.ts>)
- 确切生产原生 1/1，0 失败、0 跳过。两运行端的 17 份生产、定义和测试文件均与最终提交内容匹配，运行前后哈希相同。测试采用真实 Windows Electron、Dapr、SQLite、Git 和受控模型。第 1771 行原角色中断，第 1777–1783 行查权限和实际回交，第 1787 行查重新启动、一次正式送达及回执保留。TAP SHA-256 `d1b3b462d8969f99ad26cb2bc0bad850803f9bdd34e7560e2e1dfb0e2e046880`。前几次原生夹具分别混认回退回执、等待错误处置事实及深比较旧卡消费状态，均未计为通过。实盘用同生产叠加包、原 Claude SDK 适配器及 DeepSeek 配置，沿旧试跑 profile 的 8 MiB Dapr 回放配置。[最终原生 TAP](<C:/Users/51054/AppData/Local/Temp/ans-afr-t-E0Gaks/native-afr-report-recovery.tap>) [运行元数据](<C:/Users/51054/AppData/Local/Temp/ans-afr-t-E0Gaks/native-afr-report-recovery.json>)
- 独立复算现场 04:33:42 UTC 快照 SHA-256 `b4ff648476d75d7e602747effa50fcde966442793b30ea470bea037a1d89241c`。四原回执、旧 137 条业务事实和原 Dapr 历史摘要均一致。角色工具清单 SHA-256 `02a2a68a9600a7472ef2cb956ba24bdbdbd038e41701ba024c011de4ab08ca94`。[原现场](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/afr-original-latest.json>) [工具活动](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/afr-original-tool-census.json>) [原回执基线](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/ac15-formal-restoration-before.json>)
