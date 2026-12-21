# D 组恢复验收与编号提示联调

2026-12-21，根据[实施方案](../../../../docs/planning/2026-12-21-verifier-id.md)与[B1](../../../../docs/acceptance/2026-12-21-verifier-id-b1.md)检查[直交连续验收](../../../桌面窗口/docs/feature/direct-role-capabilities.md)。实际入口是已授权客户端读取未决问题卡并显式选择 retry。

在[客户端](../../../../test/测试/verifier-session-mcp.mjs)固定 D 原行和完整卡号，核对任务、请求、作业、自测回执和决定摘要。[隔离重放](../../../../test/测试/verifier-session-replay.mjs)先核原件指纹，再换成临时目录和本地授权，重新生成绑定变化影响的成功页和封印。检查旧失败、签收顺序、四次拒绝、重复决定与重启，沿七工具取得编号和引用并验证 19 项。模拟模型与客户审批仅证明软件路径。真实结果另核。

检查命令、失败和复测见[测试证据](../../../../release-output/verifier-id-1221-check/Q/)。
