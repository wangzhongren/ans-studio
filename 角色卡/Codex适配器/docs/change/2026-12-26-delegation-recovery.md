---
id: codex-delegation-recovery-1226
type: change
title: Codex 直交请求失败时交由核心判断能否重发
created: "2026-12-26"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented-unverified
related: [delegation-recovery-1226]
events:
  - date: "2026-12-26"
    kind: designed
    summary: 按 P1.0 核对直交两条传输和核心事件
  - date: "2026-12-26"
    kind: implemented
    summary: 完成两端接线和隔离自测，待同候选联测及独立验收
---

# 直交请求失败后如何保留原因

按[客户确认的方案](../../../../docs/planning/2026-12-26-delegation-recovery.md)和[B1](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md)执行 A2。[直交会话](../feature/direct-role-capabilities.md)此前遇到繁忙错误时，核心缺少可判断重发的事实。此处只处理同一请求，不改变工具授权、签收、作业次数和卡片决定。

[原生会话](../../../../src/provider/codex/session.ts)在直交建连时关闭 SDK 请求及流重试，按原生轮号核对终态，只有空历史的临时线程可在清理后按相同输入重建。出现 SDK 重试通知、缺终态、清理失败或先前已有历史均停下。[Chat](../../../../src/common/codex-adapter/chat-transport.ts)核请求结束及历史回滚，保留先前的完整对话。[传输事实](../../../../src/common/codex-adapter/protocol.ts)只读取结构字段，按请求序号关联事件。两端有工具或已输出时均不重放。等待、持久记录和重发资格由运行时核心统一处理。

使用隔离目录和假 RPC、假 HTTP 联接真实核心。[恢复测试](../../../../test/codex-adapter/model-recovery.test.ts) 36 项通过，两端连续五次 503，第六次成功，分别只发一次输入事件和终态。取消、等待超期、拒绝、已交互和未确认停止均无重放。追加签收与反馈回归后[合计 62 项通过](../../../../release-output/delegation-recovery-1226-check/A2/07-tests.txt)，[类型检查通过](../../../../release-output/delegation-recovery-1226-check/A2/05-type.txt)。未连接外部模型，未操作真实工单。命令、输入和结果见 [A2](../../../../release-output/delegation-recovery-1226-check/A2/)。
