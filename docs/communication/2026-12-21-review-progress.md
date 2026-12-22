# 《霜灯夜航》逐项验收进展与原单恢复

客户明确要求“那就按这个方案修改吧，改完重新打包，用《霜灯夜航》原工单继续验收，看看能不能自动验收送达。”闸门 0 确认。这是对逐项验收规则的变更。已同意的范围包括取消每项四次补查和十二次调用限制，识别新目录和新搜索命中，拦截重复空转，保留十分钟期限，从当前项续验。沿用现有角色、候选核验、命令审批与独立验收，不代验或代交付。

原卡 direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c，候选 a87ce3442fb0，原记录在游戏项目 docs/mcp/review-stop.json。AC-1 首次调用被拒，随后列目录、搜索 DashCooldown 和 TryStartDash 成功，四次全计为空转。已保存 0/27。仅恢复获准原单，核对正式回执和实际交付。游戏预览的独立复核另有问题，不能预设通过。无需发布或推送。

只读核对原账本，首次验收状态 attention，决策卡仅有 revise、cancel，无运行中作业。客户已复制配置并退出旧版，配置仅保存在本机进程内存。未启动、未签发决定。

[方案 P1.1](../planning/2026-12-21-review-progress.md) A331E40D7DFB 和[独立复核](../planning/2026-12-21_review_review-progress.md) 9A17B08247F1 通过方案审查。F1、F2 均已处置。需区分原候选验收、原开关可能触发的返工、最终交付。旧材料供判重，旧授权和引用不可移交。

客户明确答复“确认，保留两个自动开关，允许原单自动返工和补证。按这个方案修改，改完重新打包，用《霜灯夜航》原工单继续验收，看看能不能自动验收送达。”闸门 1 通过，确认 P1.1 和实施指令。仅由工作台按原授权处理原工单。交统筹核定分工，独立验收编制基准。

[指派 J1.0](../scheduling/2026-12-21-review-progress.md) 1FB738C4B55F 和 [B1](../acceptance/2026-12-21-review-progress-b1.md) BBC69A05CD7A 已交接。客户明确答复“确认这项分工和三个文件用途，继续开发、打包和实测”。闸门 2 通过。人事同步三文件用途后由统筹派发 S、V、Q、W。运行时沿用原路径和原 MCP 配置。

## 本机实测

装配 W 按同版 2.4.0 运行包替换八个源码文件重装，完整包摘要 AC61C81592CE。待切换副本全量核对 17409/17409 一致。旧包保留在 release-output/slipstream-local-win/before-review-progress-1221。实机在原 win-unpacked 路径启动，主机摘要 E7009A8F9E55，approval、decision 均 true。切换前只读核对 17/17 实物和原候选清单相符。通过原 MCP 连接查询指定单及其真实回执，未发决定。19:16:07 规划自行签发 retry，旧记录连续数从 4 重算为 0，保留 35497 字节和 4 次查询。19:16:35 再停。MCP 回报 attention、已存 0、待验 27、当前 AC-1。无新派工、无写回回执，Game 内仅有 .ans。

下列为原卡只读采样，时间为 UTC。documentedEmptyList 表示按会话主机 requestDigest 原算法对本次 binding 和工具说明里的 verify_list({id:'index',items:[]}) 做一致性对照。仅第二次验收首笔吻合。对比 src/provider/runtime/schema.ts 的 verify_list 说明和 app/desktop/direct-delivery-session-review.ts 的补查校验，第一、三、四笔仅能根据返回分支判断 items 不符，第二笔提示材料编号不可读。未判定游戏缺陷，不修改旧记录、不重置次数、不另开单。自动送达未实现。

```json
{"observed":"2026-12-21T11:17:19.932Z","task":"direct-26aa72a6-4d0c-8947-a6a9-917d60efe64c","job":"b8028a46-29a3-43bd-8a53-994dc14396d2","revision":"change-f9833618-794e-4f14-b443-11e83595ed11","attempt":2,"candidate":"a87ce3442fb0d461a264a0fc9166385db64006a34f32eac411c94d7595481357","original":[{"ac":"AC-1","cat":"lookup","ok":false,"op":null,"reason":"调用号、参数或会话绑定不一致。请按本次任务和工具格式重新调用。","documentedEmptyList":false},{"ac":"AC-1","cat":"lookup","ok":true,"op":"list","documentedEmptyList":false},{"ac":"AC-1","cat":"lookup","ok":true,"op":"search","documentedEmptyList":false},{"ac":"AC-1","cat":"lookup","ok":true,"op":"search","documentedEmptyList":false}],"initial":{"bytes":35497,"calls":4,"stalled":4,"lookups":4},"recount":{"bytes":35497,"calls":4,"stalled":0,"lookups":4},"start":[["2026-12-21T11:16:07.573Z","delegated","retry"]],"rule":2,"calls":[{"ac":"AC-1","cat":"lookup","ok":false,"op":null,"reason":"调用号、参数或会话绑定不一致。请按本次任务和工具格式重新调用。","documentedEmptyList":true},{"ac":"AC-1","cat":"lookup","ok":false,"op":null,"reason":"id 须为本次目录已发给你的可读编号。\n用 verify_list 获取编号，正文用 verify_read 或 verify_search，回执用 verify_receipt。","documentedEmptyList":false},{"ac":"AC-1","cat":"lookup","ok":false,"op":null,"reason":"调用号、参数或会话绑定不一致。请按本次任务和工具格式重新调用。","documentedEmptyList":false},{"ac":"AC-1","cat":"lookup","ok":false,"op":null,"reason":"调用号、参数或会话绑定不一致。请按本次任务和工具格式重新调用。","documentedEmptyList":false}],"budget":{"bytes":68410,"calls":8,"stalled":4,"lookups":8},"stopped":"budget","status":"attention","failures":[["2026-12-21T09:43:56.336Z","本项调用或连续无进展已达上限"],["2026-12-21T11:16:35.120Z","当前项连续四次没有新进展"]],"saved":0,"pending":27,"submissionCount":0,"options":["revise","cancel"],"hasReceipt":false,"active":0}
```
