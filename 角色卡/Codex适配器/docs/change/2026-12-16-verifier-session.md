# Codex 在一次直交验收中连续查证

2026-12-16 · A2 · T3 · [方案 P1.1](../../../../docs/planning/2026-12-16-verifier-session.md) · [标准 B1](../../../../docs/acceptance/2026-12-16-verifier-session-b1.md) · [运行时交接](../../../运行时核心/docs/change/2026-12-16-verifier-session.md) · [功能](../feature/direct-role-capabilities.md)

桌面直交工单进入独立验收时，原 snapshot 没有查证工具。现在绑定尝试的内置 verifier 将在原会话反复查证、提交、单独交总结。未绑定 snapshot 和其他角色不获这些权限。无需用户迁移设置。

- [Codex 工厂和动态传输](../../../../src/provider/codex/session.ts)校验七工具及回执能力，关闭原生读图、网络、命令、外来 MCP、目标管理与持久化。固定 CLI 在[本机回环基线](../../../../release-output/verifier-session-1216-check/A2/before-host2.txt)中另列原生功能，故还要检查实际出站清单。动态调用向核心交原始 callId，以线程、轮次、调用号、工具和完成回显逐字确认结果。
- [Chat 传输](../../../../src/common/codex-adapter/chat-transport.ts)保留对话历史，拒绝伪造调用号，只在带原结果的下一请求成功取得有效应答后确认。两端均允许工具结束后无正文，处理器返回、发送中断或缺失回显不能确认。只消费 [Model 契约](../../../../src/model/runtime.ts)，不读账本、不做证明判断。

## 实际验证

固定 CLI 0.162.1 的[动态回显早于下一次模型请求](../../../../release-output/verifier-session-1216-check/A2/trace2.txt)。因此核对完成回显后继续等待同轮下一批模型输出，或无错误的成功终态。用量更新只划分批次，不独立确认结果。Chat 收到携带工具消息的请求对应的完整成功答复才确认。两端均测试了提交结果请求返回 HTTP 400，只有请求事件，未产生交付事件。

首次加测目录模型时看到[原生补丁工具](../../../../release-output/verifier-session-1216-check/A2/pinned-model.txt)，[非目录模型也会截断长结果](../../../../release-output/verifier-session-1216-check/A2/local2.txt)。现在仅在每次会话独占的临时目录写入固定 CLI 元数据副本，禁用补丁、协作及扩展工具，限制为标准 Responses，并将工具输出限制调到可完整承载 48 KiB 的范围。结束和创建失败均走既有临时目录清理，原始目录、用户配置和真实实例均未改。

[最终套件](../../../../release-output/verifier-session-1216-check/A2/suite2.txt) 141 项，140 通过、无失败，Windows 跳过一项已有的 POSIX 信号测试。新增 18 项均通过。Chat、默认 Responses 非目录模型以及两个有内置元数据的模型名均对接 127.0.0.1 假端点，确认每包只有七个工具，48 KiB 正文和调用号对应，原会话内完成补问、阅读、交项和无正文收尾。[类型检查](../../../../release-output/verifier-session-1216-check/A2/tsc5.txt)通过。已实施并自测，无选装。未调用真实模型、未测桌面组合、未部署。
