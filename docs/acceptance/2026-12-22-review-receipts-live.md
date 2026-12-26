# 《霜灯夜航》原单实测 · 2026-12-22

**已自动续验一次，读到匹配候选的真实回执。AC-1 首次提交被拒，连续四次无新增进展后停办。新作业 0 项判定、27 项待验，未送达。** 无待执行的自动重试或审批。旧三项缺证只留在原作业。

按 [B1](2026-12-22-review-receipts-b1.md) L2、L3 补记 [B2](2026-12-22-review-receipts-b2.md)。时间为本地 UTC+8，短码为 SHA-256 前 12 位。沟通执行切换和实测，独立验收于 14:03–14:05 只读复算。未发起调用、代签、重试、改账或提交 Git 更改。

## L2 · 正式切换与原卡关联通过

- 依沟通交接，先推送分支，再按客户后续指令合并 main。独立复核本地 Git 对象 `1044900b` 与 origin/main `dcdfb0a0` 树均为 `0b5addb7d8b2f17defa3f875293ceea8ec938f14`。Get-Process 查五个进程均为 release-output/slipstream-local-win/win-unpacked/ANS Studio.exe，首启 13:54:10。Get-FileHash 核该路径下主机 `02ACE368D3CD`、回执链 `37A91CC2BB66`、会话证据 `AEC89C46D4DC`。preferences.json 仅核 judgeSwitches 的 approval 和 decision，均为真。
- Node SQLite readOnly 仅取原单 `direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c` 的 delivery.data，终态 `BBC30BF3C843`。按 integrated.snapshot `A87CE3442FB0` 核 17 件冻结文件长度与摘要，均相符。以上命令退出 0。
- 13:55:50.436 唯一 verifierReceiptRetry 由 delegated 决定 retry。旧作业 `80a969ff-d4a8-851d-9fe3-0181b4bb28e0` 封印 `CA76EEA5A364` 与决定一致，关联新作业 `receipt-b39eb02f-e6ad-472d-95f0-cfa044d9a50d`，双向编号一致。旧两作业各两次尝试、末作业 AC-1 至 AC-3 的 missing 保留。新作业第 1 次，ackRule、receiptRule 均为 1，reviewDeadline 为 0，候选不变，未复用旧判断。

## L3 · 读到的证据与停办原因

实测一组 review-all、一名验收员、一个会话。13:56:02.558 开始，AC-1 的包 `A3BCEF6D2B1A` 已签、38,139 字节，未收轮。组账共 170,522 字节，29 次查询和 1 次提交。27 次成功查询均已签收。第 2 次参数无效，第 3 次取证未完成，此后有新进展。以下序号按 exploration.teams[0].calls 从 1 起计。

| 调用 | 账本核实 | 对进展的影响 |
| --- | --- | --- |
| 4、25 | 原集成作业 tests[10] 按 JSON.stringify 复算为 `4D023017FC53`，stdout 为 `3414BD841872`。两次签收同摘要 stdout 的 81–172、172–210 行分页。 | 有进展，已取得含第 86–89 行四项冲刺结果的页。 |
| 26 | RunRules.cs 第 720–830 行，14:00:40.637。 | 最后一次有新增覆盖。 |
| 27 | RulesAssertions.cs 第 43–150 行，已签。首包已有 43–153 行。 | 连续无进展 1。 |
| 28 | 同笔 stdout 第 85–91 行，已签，完整覆盖 [12] 至 [15]。 | 已在第 4 次取得，累计 2。 |
| 29 | 同笔 stdout 第 35–62 行，已签。 | 首包已有 1–81 行，累计 3。 |
| 30 | 唯一提交返回 `Invalid reference or range. Read the authorized page again.`，ok=false，未保存判断。 | 累计 4，14:02:55.636 记 budget，失败详情为「当前项连续四次没有新进展」。 |

从最后一次进展到停办为 134.999 秒。[停组代码](../../app/desktop/direct-delivery-session-review.ts#L34)在本版不按累计字节或补查次数停组，本次触发 stalled=4，未达 600 秒静默。签收说明这些页已交给验收会话，无法证明模型具体采用了哪些内容。

**定位边界。** 第 30 次只留请求摘要 `54C342846C4F`、结果摘要 `24E65B5C7865` 和通用拒绝信息，submissions、rows 均为空。[引用匹配](../../app/desktop/direct-delivery-session-evidence.ts#L288)与[区间检查](../../app/desktop/direct-delivery-session-evidence.ts#L38)对页标识、所属项、摘录用途、页类型、行号、偏移和长度等多处使用同一消息。原单未保存被拒的 refs 参数，无法辨认具体字段、所交状态或断言。离线校验通过的示例不能还原这笔提交。没有证据表明游戏行为不合格。

**送达未达成。** 其余 26 项查询和提交均为零。无后续返工、活动作业、verification、publication 或 receipt，原项目根目录只见 .ans。当前卡仅有「返回规划调整契约」（须说明）和「结束交付」，无推荐项。[新依据续验](../../src/service/direct-delivery/public.ts#L1022)限符合条件的旧超时作业，本次已启用新规则且停因为 budget。[MCP 选项](../../src/service/direct-delivery/public.ts#L1197)仅可留下需说明的退回选项，[自动决定](../../src/service/direct-delivery/public.ts#L1502)必须匹配推荐项。保留原卡，无自动后续动作。
