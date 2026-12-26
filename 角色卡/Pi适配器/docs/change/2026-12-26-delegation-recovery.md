---
id: pi-delegation-recovery-1226
type: change
title: Pi 直交模型恢复
created: "2026-12-26"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented-unverified
related: [pi-direct-role-capabilities, delegation-recovery-1226]
events:
  - date: "2026-12-26"
    kind: created
    summary: 核对恢复契约和 Pi 会话停稳条件
  - date: "2026-12-26"
    kind: implemented
    summary: 完成 Pi 接线和隔离自测，待独立验收
---

# Pi 直交模型恢复

T3。按 [P1.0](../../../../docs/planning/2026-12-26-delegation-recovery.md) 和 [B1](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md)，[A1](../../../../docs/scheduling/2026-12-26-delegation-recovery.md) 在 [直交会话](../feature/direct-role-capabilities.md) 增加请求取证。沿用运行时核心的模型与重发判断，无选装。

本轮修改 Pi 私有 real-adapter、lifecycle、timeout、native-session 与本端 model-recovery 测试。启用时关 SDK 重试和压缩重放，在传输位置提取固定类别、时限与状态，按次捕获事件。仅原请求已停、无输出与工具交互、内存会话可回到原位置时报告可重发。停稳核实原生调用、流与工具。未知和清理失败保守停下。

Windows、Node v24.22.1、Pi 1.1.0，临时 HOME 和 USERPROFILE，假认证、拦截 HTTP 和受控 SDK 故障。见 [A1 证据](../../../../release-output/delegation-recovery-1226-check/A1/) 和 [测试](../../../../test/pi-adapter/model-recovery.test.ts)。

- `node --test test/pi-adapter/model-recovery.test.ts`。初轮 02-direct 16/16，最终 05-direct 18/18，退出 0。真实运行时、Pi 和 SDK 在 0、1、3、7、15、31 秒发送同一消息，5 次 503 后第六次成功。一次收轮。另核取消、限流等待、超时、断网、永久错误、未知错误、工具、旧历史、原生延迟与清理失败。未响应中止时停止重发。验收首包失败无签收。记录、消息、请求历史和诊断未见合成敏感串。
- `node --test test/pi-adapter/verifier-session.test.ts test/pi-adapter/runtime-outcome.test.ts test/pi-adapter/abort.test.ts test/pi-adapter/settled-once.test.ts test/pi-adapter/timeout.test.ts test/pi-adapter/turn-last-resort.test.ts test/pi-adapter/real-adapter.timeout.test.ts test/pi-adapter/reasoning-effort.test.ts test/pi-adapter/length-followup.test.ts test/pi-adapter/diagnostics.test.ts`。04-regression 122/122，退出 0。
- `node node_modules/typescript/bin/tsc --noEmit`。01-type 退出 0，03-type 曾报 Codex 测试 TS2352，06-type 复测退出 0。按候选清单核私有依赖，无新增跨角色私有引用。全量回归交 Q。未接真实网关，未打包或实单验证。
