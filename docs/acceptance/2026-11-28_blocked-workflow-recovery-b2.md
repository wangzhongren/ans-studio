# 原取证卡点恢复 · B2 独立验收

2026-11-28。ANS 独立验收。最终生产候选 `3fa7f2c829d354e9a45152cc91000c1a6448b2db`，Git 树 `599b3eb11c027dc12781b7d8a237c74266a36df2`。基线 `99168a58d7787d06a4d5e4d4edb0b07dc2cbc2a1`。独立核对写集和 `git diff --check`。早期实盘恢复运行使用 `467f61a2dbb7e92f87c4229947e8e993761e5b5b`，最终版使用同一原项目和配置重开。[B1](2026-11-28_blocked-workflow-recovery-b1.md) [客户确认](../communication/2026-11-28_blocked-workflow-recovery.md) [调度](../scheduling/2026-11-28_blocked-workflow-recovery-task-plan.md)

## 结论

工作流恢复修复通过独立验收，具备合并条件。最终生产和测试字节在真实 Windows Electron、Dapr、SQLite、Git 的隔离环境中完成 A11 恢复、A12b 接受、A13 合并和送达确认。原肉鸽已按同一业务实例恢复并登记补交，目前仍在 A11。首次实盘后续发生两次测试重跑，最终版拦截已复测，原实盘的这两次执行仍保留。原项目未通过验收，不能合并或送达。

## 原项目与验收判定

| 项目 | 独立核验 |
| --- | --- |
| R1 原历史和起点 | 同一业务 ID `dw-addb9d624d5ac97dabb8e7fadde594322f7d` 从旧 `blocked` entry 13 恢复到 A11 `implement` entry 14，沿用 attempt 2。新 Dapr 执行为 `dw-recovery-457fec9d47af5bbb2f285867114d9f9b7b774a73`，由同一检查点稳定派生。独立复算摘要 `457fec9d47af5bbb2f285867114d9f9b7b774a737af0083ef95ec659dfaa9ad4` 与记录一致。恢复前后原 137 条业务事实和 17,714 条旧 Dapr 历史的摘要一致。原候选为 `6cdb926e0a89031901d747c7db58dd067d0731c0`，标准 SHA-256 为 `d719a7562c5f2fd67227cc52ef6aa67c84c3a8f6e8796df5fe36eaf213f67312`。 |
| R2 正式主窗口和原属主 | 在原项目的 Windows Electron 主窗口点击「恢复取证报告」并确认。事实 138 创建恢复点，139 只向原 `acceptance-evidence-collector` 工单发送一次，真实 DeepSeek 配置经 Claude SDK 开始新回合 `8f4208b5-9da5-4730-8bf6-5aaaa14a5bc6`。收到正式报告后，事实 141 登记取证，142 实际通知原运营。桌面定向测试覆盖主窗口、项目切换、实例和陈旧来源。 |
| R3 复用原件和禁止重跑 | 四条原回执 126–129 的事实键、内容摘要、退出码与恢复前一致，事实 141 从它们登记 23 条用例证据。早期候选的下游运营回合实际执行了两条 `node --test` 命令，重跑了原四次测试所覆盖的文件。运营执行记录与专用取证账本是两套证据，取证执行事实数量仍为四。这次原项目实跑未达到全程零重跑。最终候选限定同一恢复引出的 A11 取证缺项自由回复，实际运行入口在命令分类和审批前硬拒前台及后台执行。独立定向验证受约束回合拒绝和普通回合按原规则运行。 |
| R4 并发和重开 | 原项目重开最终版时仍是同一业务 ID、同一新 Dapr actor、同一检查点与 A11 工单。对照两次快照未发现新增补交发送或测试。受控验证的并发确认和重启证据见下。 |
| R5 拒绝及所有权 | 独立复测错误阻塞来源、候选分支和标准漂移、旧回交来源不明、外部仓库 owner、检查点损坏、旧执行活动和迟到报告。正确拒绝并保留外来 owner；普通合法取证回交和普通运营命令路径通过对照。 |
| R6 原项目后续 | 原项目仍在 A11，最后可核事实为 143 取证缺项、144 幕僚代回复和 145 原运营送达。AC-13 与 AC-15 的按目录执行要求无法由原四份按文件运行的回执证明。AC-16 缺签发要求的 `index.md` 候选证据。A12b 未开始、无验收归档、无合并，原主干仍指向 `9baa9f53dedf8d8a531be16a67840f9953c4ad93`，送达通知和 ACK 均为 0。 |

## 复测证据

- 最终版独立定向 4/4，含真实命令门禁和桌面回合绑定 2/2，以及原取证回交、恢复与不明回执 2/2。实施回归为编排 54/54、桌面 70/70、结构 8/8、真实 Electron 界面 4/4 和类型检查通过。[命令执行测试](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/编排/shell-operator-only.test.ts>) [后端恢复测试](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/编排/durable-workflow/workflow-owned-dispatch.test.ts>) [桌面测试](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/桌面应用/durable-path-a.test.ts>)
- 最终测试提交为 `b7c7b986d1cc8d651510c37c33850f553a9b74fd`，树 `d1b8ca5a9ac71b17213786c2f5b788fdcf9d9980`，相对最终生产候选只改八份测试。隔离全链复测 1 通过、0 失败、0 跳过，使用受控模型。运行开始与结束的 Git HEAD 分别为生产提交和测试提交。对运行元数据独立复算并核对 Windows 行尾后，23 个生产文件和两个原生夹具都符合最终版本内容，运行前后哈希一致。TAP SHA-256 为 `f59e13092a48ff25bb5f1fb267adf8b10de30215cc80627f560f854949f87cb1`。第 1672、1675、1678 行分别核对旧终态与四回执、地址和漂移拒绝、并发及报告送达前的真实重启。第 1711 行保留原执行并到 A12b，第 1719 行到 A13，第 1722 行实际合并提交 `19dc4fe34fb77e3b1deae1a0d586581461a958aa` 并取得应用 `delivered` 确认。[最终原生 TAP](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/角色卡/测试/docs/change/2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f-full.tap>) [最终运行元数据](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/角色卡/测试/docs/change/2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f-full.json>)
- 另一条原生全链对照也通过 1/1，运行文件记录的生产内容与最终版一致，使用较早的报告测试夹具版本。其成功仅作补充。服务定向覆盖检查点写入后重开、迟到活动与旧发送回写，其中有生产和隔离服务对照。[另一条原生全链](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/角色卡/测试/docs/change/2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f.tap>)
- 原项目最终重开快照 SHA-256 为 `d82a74c7f5a05796b85260fc02ac1ec3fa628f573dfaadc2b1c0f0e69ba48236`。与恢复前基线相比，原业务事实摘要 `ef324fbc9b2e3b5abd20c08348ff550e6598c36558111b05195af1e26cf11103`、Dapr 历史摘要 `79ab9d55df93a859efb476bf94028f37d8f6c74018b411be000f03f3a3e0e4d1` 以及四条执行身份不变。[基线快照](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/recovery-before.json>) [正式恢复](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/recovery-live-started.json>) [最终重开](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/recovery-live-reopened.json>)
- 原运营日志中的两条实际测试，各有开始和完成记录，SHA-256 为 `3aa07585afd1cf19e08a327a594e2d1ec32c7078066504c1c3a89a6d243c18cf`。完整重开活动日志另外保留两条此前的只读 Git 操作。[原运营执行](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/recovery-live-operations.json>) [证据缺项](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/recovery-live-inspected.json>) [重开后同一活动历史](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/recovery-live-reopened-operations.json>)
