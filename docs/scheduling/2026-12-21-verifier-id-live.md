# D 组正式续验

[软件候选](2026-12-21-verifier-id-nodes.md) 0962E052ADAC，[B2 首次放行](../acceptance/2026-12-21-verifier-id-b2.md) 49516F19F8D8。Q3 [复核](../../release-output/verifier-id-1221-check/Q/Q3/precheck.json) 28854D7E99F7，D 原行与私有副本逐字节一致，实物和绑定未变，无在途或待写回。原托盘配置由测试客户端在本机内存暂存，未切换前不启桥。

W2 首次实查旧主进程 13368 尚在。客户确认退出旧版后核实宿主已正常停机。旧包备份至 release-output/slipstream-local-win/verifier-read-1217-backup，清单 1955AA4BD80D。实装清单 D3CE8B47BB60，13:57:40 同路径启动主进程 26952，直交主机 B8190B8E82E7。13:58:04 再核在运行。[W2 报告](../../release-output/verifier-id-1221-check/W/W2/report.md) 02A3EFDD1F92、[清单](../../release-output/verifier-id-1221-check/W/W2/evidence-sha256.csv) 74161FDFEDD8，40 份逐件匹配。

## Q4 唯一决定与实际停点

[正式 MCP](../../release-output/verifier-id-1221-check/Q/Q4/mcp.json) 21EAE757BCD4，[终态](../../release-output/verifier-id-1221-check/Q/Q4/final.json) 53439A02EAF6，[目录复核](../../release-output/verifier-id-1221-check/Q/Q4/index.json) ACBD85958F2B。原任务 direct-bc7a974c-d756-4aef-9ef4-d703d22f42fe，作业 7abce71b-e624-4835-80b4-a6dbfeb8b22e，13:58:37.764 由授权 MCP 提交唯一一次 retry，13:58:37.779 领取，4→5，旧记录保留。十分钟时限内停止。14:02:22 观测终态 revision 647，14:03:47 复查一致，未补发、未代签、未操作其他卡。

133 个请求中目录 1、回执 2、正文 12、搜索 118。前 129 页签收。第 130–133 次搜索分别因 id 拒绝，连续计数和纠错均为 4。四次请求绑定摘要各不相同，不足以推出具体错误值。桌面主机封存的拒绝消息均为 1178 字节，返回值复算一致。五条建议与已签收的完整目录逐一相符。两份文件、共享契约和差异可供搜索，另有一份回执限 verify_receipt。没有未列条目。拒绝交换直接记 closed，没有成功页的回传签收，不能确认模型收到每条建议。19 项待验，0 已提交，未产生正式报告、批准或交付回执，未送达。交独立复核。

Q4 [脱敏清单](../../release-output/verifier-id-1221-check/Q/Q4/sha256.txt) 84E4408F7387，[记录说明](../../release-output/verifier-id-1221-check/Q/Q4/notes.txt) 3E5E838FEFA0。正式终止于 14:02:16.754。测试客户端 quit 正常退出，D 临时私有副本按内容摘要校验后已清除。ANS Studio 服务留在后台。
