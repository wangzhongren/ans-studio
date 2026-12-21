# Pi 独立验收会话如何确认查证结果

2026-12-16 · A1 · T3 · [方案 P1.1](../../../../docs/planning/2026-12-16-verifier-session.md) · [S1 验收标准](../../../../docs/acceptance/2026-12-16-verifier-session-b1.md)

用户在直交验收中需要质检连续查证、逐项提交并交总结。此前 snapshot 没有工具，Pi 的服务端工具仍可能受环境变量影响。此次只改 [Pi 适配器](../../../../src/common/pi-adapter/real-adapter.ts)和本组测试。沿用[运行时核心契约](../../../运行时核心/docs/change/2026-12-16-verifier-session.md)，无选装，无账本、文件、审批或业务裁决权限。

已核本机 SDK 的 createAgentSession、tool_call 和 anthropic-messages 转换。Pi 会把原生执行结果编成后续请求的 tool_result，且可能改写调用号。只对内置 verifier 的绑定会话装配七个顺序工具，禁止持久化、项目技能、内置、外来 MCP 和服务端工具。未绑定 snapshot 仍为空。用实际出站请求核对工具名、调用号与结果原文，在对应请求收到完整正常助手响应后回交确认。仅 handler 返回、回显缺失、错误、中断或取消均不激活。补问沿用原生会话，允许总结后助手无正文。

## 实施验证

[本地测试](../../../../test/pi-adapter/verifier-session.test.ts)经过运行时 Service、Pi 适配器和安装版 SDK 1.1.0，在 fetch 接住实际请求并注入 SSE。首轮发现 SDK 将单段结果编码为字符串，断流后也会自动重试。已按实测核对字符串或单段文本块，并核验重试后仍无交付。两次 prompt 共九次出站，逐一确认七个调用号，最后助手无正文。[定向 7/7](../../../../release-output/verifier-session-1216-check/A1/04-wire.txt)和[主工程类型检查](../../../../release-output/verifier-session-1216-check/A1/05-types.txt)通过。真实模型、组合验收和正式操作不在本节点内。

[Pi 全套](../../../../release-output/verifier-session-1216-check/A1/06-pi.txt)共计 375，371 通过、1 项 Windows chmod 跳过、3 项失败。两项 [Windows symlink EPERM](../../../../release-output/verifier-session-1216-check/A1/07-symlink.txt) 在沙箱外复跑一致，见[既有基线](2026-11-05_governance-authority-matrix-pi-adapter-implementation.md)。write-sequencing 的三项断言均通过，子进程超过 120 秒仍未退出，限时停止后 Node 另记该文件失败。[既有挂起记录](../../../../docs/scheduling/2026-10-22-governance-split-1-3-5-team-plan.md)见第 683 行。未改这些测试。
