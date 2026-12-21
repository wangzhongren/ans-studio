# D 原单正式结果 · B2 补充

2026-12-21。本次按[B1](2026-12-21-verifier-id-b1.md)补核 L-D，保留[软件 B2](2026-12-21-verifier-id-b2.md) 49516F19F8D8。独立核对 W 和 Q 的脱敏证据与对应源码，未操作原项目、服务或凭据。

| ID | 标准与所需证据 | 候选、产出及实证 | 结果 | 判断 |
| --- | --- | --- | --- | --- |
| L-D | D 原单一次续验，19 项全过、系统自动批准、报告、回执及两份落地文件哈希匹配 | P D3CE8B47BB60，W [实装](../../release-output/verifier-id-1221-check/W/W2/report.md) 02A3EFDD1F92，Q [最终记录](../../release-output/verifier-id-1221-check/Q/Q4/final.json) 53439A02EAF6 | 尝试 4→5。通过、缺证、缺陷各 0，待验 19。未到交付审批，没有验收报告或写回回执。main.py 与 test/main/test_main.py 均未落地。 | fail |

核 W2 [清单](../../release-output/verifier-id-1221-check/W/W2/evidence-sha256.csv) 74161FDFEDD8，40 条相符。实装清单与 P 一致，主机 B8190B8E82E7。Q [预核](../../release-output/verifier-id-1221-check/Q/Q4/pre.json) 28854D7E99F7 与上次原行、任务、作业、候选、封印和旧迁移相符。[MCP 核对与签发](../../release-output/verifier-id-1221-check/Q/Q4/mcp.json) 21EAE757BCD4 决定摘要相同。14 个状态快照对应同一作业和决定，旧记录保留，仅一次 MCP retry。宿主时间 13:58:37 启动，14:02:16 停止，早于 14:08:37 时限。[首次终态快照](../../release-output/verifier-id-1221-check/Q/Q4/state-060222.json) 59B70CC1628D 与最终回读同为修订 647、原行摘要 B6B49610407C。新卡 32fe561dcb53，attention / issue，未再签发。

133 次调用中目录 1 次、回执 2 次、读取 12 次、搜索 118 次，共 129 页。第 130–133 次搜索连续因 id 被拒，封存连续数与纠错数各 4，作业外层 3。无验收提交。按[目录重放](../../release-output/verifier-id-1221-check/Q/Q4/index.json) ACBD85958F2B，主机四份反馈均为 1178 字节、同一结果摘要 da0c9c93528d，每份列出 4 个可搜索对象和 1 个回执，覆盖当次 5 个可读条目。

四次请求绑定摘要各异，无原始参数，无法断言编号相同或不同。[主机](../../app/desktop/direct-delivery-session.ts#L191)对拒绝直接记 closed，成功调用才接受交付确认。四条均为 closed、delivered=false。只能证实主机生成了正确建议，不能证明适配器已实际返回、模型已读或未读，也无证据判断是否同一批次。未取得游戏缺陷结论。保留软件与隔离验证结论，正式自动送达目标未达成。
