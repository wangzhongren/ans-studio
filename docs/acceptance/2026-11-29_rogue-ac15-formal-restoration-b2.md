# 原肉鸽 AC-15 正式补正 · B2 独立验收

2026-11-29。ANS 独立验收。实际应用 `a27d8e6ab649eb039904d1c0818b3d9ed4b5fac6`，树 `ffa3e0a7d88241c08ad36f9dcdd05a56118d801c`。原实例 `dw-addb9d624d5ac97dabb8e7fadde594322f7d`。[B1](2026-11-29_rogue-ac15-formal-restoration-b1.md) [客户确认](../communication/2026-11-29_rogue-ac15-formal-restoration.md)

## 结论

原项目停在 A11 的取证回执核对，正式 V4 修订尚未发起。四份旧回执完整，本轮未重跑测试。A12b 未派发，原项目尚不能合并或送达。

| 检查 | 可核结果 |
| --- | --- |
| A1 正式修订 | 重开并选择原项目后，实际状态为 `waiting`，A11 `implement` entry 14、attempt 2。应用报告 `product-receipt-unverified`，指向既有取证工单 `dw-a7f4e0645aea408896fd46881cf069fd`。原取证回合 `32406c4d-23f6-4428-b60d-aff8f44e1249` 已结算送达并留下部分索引，关闭前没有通过正式入口交回报告。主窗口「回复当前阻塞」返回无可处置卡，恢复面板显示的是上一代已使用的恢复。没有新的运营修订请求、派送或 V4 审批。 |
| A2 V3/V4 范围 | 实际复算已签发 V3 SHA-256 `32b0cd597852e23c66b5a1f0dacb7cd6a0266e286251d67a0105a39cd4b00058`，与旧批准记录一致。项目没有 V4 原件。第 36 条「取得核心属主回执后须引用并补核」仍待经正式修订恢复。 |
| A3 原回执 | 事实 126–129 的键、摘要、退出及归属与基线逐项一致，累计取证执行仍为四。配置和账本实际核对本轮无新的相关工具或测试执行。原 137 条业务事实和旧 Dapr 历史摘要一致，恢复开始后没有新增业务事实，最后事实仍为 163。 |
| A4 独立审计 | 未发起 A12b，无法核审计结果及归档。 |
| A5 合并与送达 | 业务候选仍为 `6cdb926e0a89031901d747c7db58dd067d0731c0`，主干仍为 `9baa9f53dedf8d8a531be16a67840f9953c4ad93`。Git 工作区状态为空。没有新的合并批准、合并提交、送达单或应用 ACK。 |

自动审批审查拒绝点击重新派发入口，给出的理由是该操作可能在已批准的正式修订范围之外变更持久状态。该操作未执行。保持原工单、账本、签发原件和批准记录。

基线 SHA-256 为 `fddd2c8912f2afa3be6896a075a1e389f8f7e40263462cb55043c89c66043996`。终点于 04:13:16 UTC 只读核对，快照 SHA-256 为 `b67e9ff55af96b21d08ad2f1126cfdba316d9d5b6d05859aecdd2430545f243c`。[恢复前基线](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/ac15-formal-restoration-before.json>) [实际阻塞快照](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/ac15-formal-restoration-blocked.json>)
