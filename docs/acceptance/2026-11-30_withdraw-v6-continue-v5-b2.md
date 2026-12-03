# B2 独立验收 · 撤回待批 V6 并续行已签 V5

2026-11-30 · `fix/blocked-scope-free-reply`。应用候选 `63bd06731fff2cab10be0eac5ff6dd95f979c771`，Git 树 `7247585a1946357178190d88b767fd6bb1d57ec0`。依据 [客户确认](../communication/2026-11-30_withdraw-v6-continue-v5.md)、[独立 B1](2026-11-30_withdraw-v6-continue-v5-b1.md)、[策划](../planning/2026-11-30_withdraw-v6-continue-v5.md) 与 [调度](../scheduling/2026-11-30_withdraw-v6-continue-v5-task-plan.md)。

## 独立结论

- 应用撤回及续接 **PASS**。Windows 原生回归重启后在同一执行消费撤回，正式复核仍按原签发标准和证据门执行。
- 原肉鸽的 V6 已撤回，原 A11 的 V5 已正式复核并把六项缺证送达幕僚。原实例仍在 A11，证据不齐，不能合并送达。

## 应用与重启验证

- 当前项目主窗口的原待批卡核对修订 ID、卡请求 ID、代次、审查摘要、草案、已生效标准、当前候选和同一执行。错误窗口、错草案、旧代、代决策或迟到批准均被拒绝。第一次登记 `withdrawing` 即封存当前审批，继续停车。并发重复只认一份请求。既有结算校验会阻止原件漂移或已进入应用的稿件。
- 同一 Dapr 执行核对持久请求、原角色送达及签发依据后消费为 `withdrawn`。待撤状态重启可恢复。旧妥协路线退役，原原因和未签草案可查，已签标准字节及审批链保持。独立应用夹具模拟首次消费前原标准漂移，确认保留待撤状态及具体理由，恢复原字节后在后续相同执行活动完成结算。
- 独立复测覆盖编排、桌面和界面，126/126，失败和跳过均为零，耗时 112.28 秒。应用及 renderer 类型检查、renderer runner 构建、Git diff check 均通过。默认 Vite 加载器遇 Windows 临时目录 EPERM，使用支持的 runner 复验通过。Windows 原生 Electron run-as-node、Dapr、SQLite 和受控模型夹具 1/1，失败和跳过为零。原生测试的 17 个输入运行前后 SHA-256 相同，与冻结提交内容一致，Windows 工作树和 Git 对文本行尾作不同归一。启动记录的 HEAD 是基线，结束 HEAD 是最终提交。日志 `C:/Users/51054/AppData/Local/Temp/ans-wv6-t-2VPWWe/native-wv6-withdrawal.tap` 第 1829 行为撤回和重启，第 1835 行为 AC-2 原证据复用及三个隔离缺项，SHA-256 `4cfc22f283b4d0fe8ba88b4c47f22fb71aa6bb87ff4b72bf61554dbbb3f6eb03`。同名 `.json` 的 SHA-256 为 `72229aa5ee8ff3355bf0311a62b9f06e758bc2e6efcf78ebc07da4d740d9f393`。

## 原业务只读核对

原业务 `dw-addb9d624d5ac97dabb8e7fadde594322f7d`、流 `intake-971c10b6c18d6ee53002257b` 与恢复执行 `dw-recovery-457fec9d47af5bbb2f285867114d9f9b7b774a73`，A11 implement，entry 14 / attempt 2。原候选 `6cdb926e0a89031901d747c7db58dd067d0731c0`，主干 `9baa9f53dedf8d8a531be16a67840f9953c4ad93`。

1. 撤回事实 #215（请求）和 #216（结算）各一条，均已消费。经本人授权，通过原可信主窗口提交撤回。账本授权时刻为 2026-11-30T06:01:37.257Z，执行 ID 与原恢复执行相同。原审批请求代次 2、审查摘要 `8a55206732ab44b95c2dd6586643e1f4177712f8957bfc8d888689030efdc5c8`。待签 V6 `rev-b97bf0bbf36ee2d8704955e37e7ca4097ae43feb` 原字节仍为 `368403ac6cdfd13f669aadd1e3b6988f944dbfff3c4fa6461eb37e6bb68ecaf0`。原 #212–214 的事实载荷逐项复算，审批无新增批准，未发布 V6 文件。
2. V5 原文件 SHA-256 `074fa2f7a9baefb6ac20e53a5a8c8a04482b2247420e95504e7a135d0a512833`。当前正式回交 `report:510c35e6f6df8d19f3fc1fa3c3da4c6e321dd733573ef0ee989fb83b70b3491c` 在同一 A11 generation 9 由应用正式复核，#217 已消费。独立核对的 21 条引用仍逐项匹配 #141 的原受信用例及 #126–129 的命令、摘要和退出码。核心汇总的三个独立原进程通过数为 7、5、11，终端为 7。#207 的两条 AC-12 文件和一条 AC-14 提交继续保留。#126–129 依次重算原回执和事实载荷，保持同一候选、原工单与历史 V2 归属。从 05:50 UTC 起对六个相关角色原日志独立查证，`run_shell` 和 `start_background_task` 均无新增记录，应用账本原取证执行仍只有四条。
3. 原幕僚在 06:02:34.150 UTC 实收一条汇总，随后有六条准确缺项理由和四条原执行摘要。缺项为 AC-1 文件证据、AC-9 同一真实终端重开后的完整状态快照、AC-13 两组签发范围、AC-15 属主回执对照、AC-16 送达说明、AC-17 正式引用。原实盘终点 为同一 A11（waiting、healthy），未选择新的处置选项，也未启用自动代决策。当前 E1 只比较渲染初始帧，AC-9 未达到 V5 的同一真实进程完整状态快照要求。补上两份现有文件仍留有证据缺项。A12b 任务、Git 合并事实、送达记录和 ACK 数均为零。Git 主干、候选逐项复核仍是上述 OID。原项目测试未由独验重复执行。

现有缺项卡可选原文件材料路线、按现有审批申请调整、或停止。原文件材料路线仅指向候选的 `src/core/index.js` 与 `src/cli/main.js`。只读源码核对发现，后续重新登记批准材料时，继承源仍只查 `evidence-collection-recorded`，未纳入 #217 的 `evidence-collection-revalidated`。本次未选择该路线，其真实继承与收口需另行验证。 [登记实现](../../src/service/durable-workflow/public.ts)
