# A11 取证缺项处置 · B2 独立验收

2026-11-28。ANS 独立验收。最终生产及测试候选 `7e31f14f135acce979f7335b16762cff038f0ade`，树 `030d27fa7336e56e6beee29a11bd16b34643eca2`，基线 `434c274f051e4ed100b897a42d2d8c6eb97adbc0`。独立核对写集和 `git diff --check`。[B1](2026-11-28_a11-evidence-disposition-b1.md) [客户确认](../communication/2026-11-28_a11-evidence-disposition.md) [任务调度](../scheduling/2026-11-28_a11-evidence-disposition-task-plan.md)

## 结论

当期缺项分流、已回复卡换代、正式修订和同修订一次格式重提通过独立验收。最终原生隔离试验完成了原修订批准。原肉鸽的两份新草案仍违反 A12b 字段校验，未形成候选或审批。本轮原项目实际重跑测试 0 次，仍在 A11，尚未到 A12b、合并或送达。

| 检查 | 独立核验 |
| --- | --- |
| E1 缺文件原属主 | 以真实 Git 候选核混合缺项。已批准且唯一有属主的缺失文件进入原处置，审批后同一 A11 的续工单只授精确文件。实际补文件提交和原角色回交后接入新候选，其他缺项仍在。派工前核当前 Git 候选、原批准写域、属主任务与提交、路径安全和禁重跑约束。原肉鸽 AC-16 的索引 `docs/verification/intake-971c10b6c18d6ee53002257b/index.md` 未入候选、没有获批 Git 写域且已被忽略，现场走正式签发修订。 |
| E2 回执与禁重跑 | 原事实 126–129 的业务键、回执摘要、退出和负载与原快照逐条相同。AC-13、AC-15 签发的按目录要求所缺实际证据仍显示。受控原生案的前台、后台工具当场被拒且未产生执行。原业务进程核证本轮 0 次新测试，原四条执行事实继续保留。 |
| E3 正式处置与审批 | 原项目事实 146 的第 3 代卡显示「申请调整签发要求」「换用已核实的取证来源」「停止本次工作流」。事实 147 由委托幕僚选择 `compromise`。原运营收件 148 后实际发起正式修订 149，原质检获派 150。最终原生隔离案从真实本人审批入口提交，先拒失效请求，再对准确候选记录 `approve`，状态 `applying`，仍处 A11。 |
| E4 旧卡与一次性重提 | 用只读 SQLite 对比原 #143–145，三个历史 payload 和业务键逐项相同，#145 外层回执仅由 `pending` 消费为 `consumed`。已有两条自由回复送达效果键相同且没有重投。最终原生核并发刷新、旧卡失效和主窗口重开。原项目旧质检实际结束后，旧阻塞事实 151 保留，唯一成功的重提事实 152 绑定原修订、原质检工单及新真实回合。独立定向也验证陈旧回合、旧窗口和重复重提被拒。 |
| E5 原项目与对照 | 原肉鸽 `dw-addb9d624d5ac97dabb8e7fadde594322f7d` 截至 12:10:01 UTC 仍在 A11 entry 14、attempt 2。修订 `rev-b0091824bb52fb3f4a9984f02d644801d757f654` 为 `blocked`，无候选或审批。主干 `9baa9f53dedf8d8a531be16a67840f9953c4ad93`、候选 `6cdb926e0a89031901d747c7db58dd067d0731c0` 及旧 Dapr 历史不变，送达和确认均为 0。普通对照从取证通过并实际合并送达，证据见下。 |

## 实盘格式结果与可复核证据

- 原质检旧七次草案均含 A11 非法 `paths`，只读排查还识别旧 A12b `command`。最终版在正式入口回条目、阶段和字段，候选仍须通过原校验。原质检的新真实重提回合 `40518b42-3e9c-411e-8b9f-272fcbb430d0` 又两次提交，均去掉上述缺陷。两稿仍有 A12b AC-15 的两条 `behavior` 长度 414、303，以及 AC-16 的 `behavior` 长度 317，超过 256 字符限值。应用拒绝两稿，具体字段长度经只读复算核实。[旧七稿校验](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-original-draft-diagnostics.jsonl>) [重提两稿校验](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-retry-diagnostics.jsonl>)
- 最终独立定向 9/9，覆盖唯一属主、现行和历史已结束回合、一次重提、原精确审批、失效来源和前后台禁执行。最终编排 58 通过，1 项 Windows junction 环境跳过。桌面合流 117/117，新增格式定向 2/2。[编排定向](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/编排/durable-workflow/workflow-owned-dispatch.test.ts>) [标准修订](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/编排/durable-workflow/document-revision.test.ts>) [桌面定向](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/桌面应用/durable-path-a.test.ts>)
- 最终候选真实 Windows Electron、Dapr、SQLite 原生混合缺项 1/1，运行前后 HEAD 均为 `7e31f14f`，来源哈希未变。第 1632 行核旧卡、回复和四回执，第 1648–1651 行核原质检正式候选及批准。TAP SHA-256 为 `69554891d33ec20bd561343bd639189069a8805e7f5e493e523b8df12e89d822`。[最终原生日志](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-verification/native-final-mixed.tap>) [运行元数据](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-verification/native-final-mixed.json>)
- 较早生产候选 `26d8f7a6` 的混合案和普通对照另各通过 1/1。混合案实际前后台工具拒绝见第 1675–1676 行。普通对照使用当时夹具，第 1588 行有实际 Git 合并 `082985fedd887d41f96545ec1154f258b7d27b05` 及应用 `delivered`。[早期混合对照](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-verification/native-mixed-blocker.tap>) [普通回交流程](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-verification/native-normal-path.tap>)
- 独立复算现场终稿快照 SHA-256 `c11d168773d8c569cd47848b39415e29c9629f667a2132aadf634d6d25f63842`，进程核对 SHA-256 `25d27f7328863813dcd8b6ce65832bfbdfbec859d8b4a5d98334ffdcf1d0527`。[现场账本](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-final.json>) [现场进程及历史核对](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/evidence-disposition-final-processes.json>)
