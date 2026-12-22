---
id: pi-review-ack-1222
type: change
title: Pi 验收区分查询失联与回显冲突
created: "2026-12-22"
updated: "2026-12-22"
timezone: Asia/Shanghai
status: implemented-unverified
related: [pi-direct-role-capabilities, review-ack-1222]
events:
  - date: "2026-12-22"
    kind: created
    summary: 核实 SDK 回显、同批拒绝和原生收轮位置
  - date: "2026-12-22"
    kind: implemented
    summary: 已接实际 Pi SDK、核心工具及桌面会话完成受控传输自测
---

# Pi 验收区分查询失联与回显冲突

桌面直接交付使用 [Pi 验收](../feature/direct-role-capabilities.md)时，原自动绑定遇到待签收的查询和同批后续调用会停办。按[确认方案 P1.2](../../../../docs/planning/2026-12-22-review-ack.md)与[指派 A1](../../../../docs/scheduling/2026-12-22-review-ack.md)，仅在 ackRule 为 1 时保留首笔等待。核心和桌面核等待关系，签收前同批预交与后续重放返回相同拒绝。同项能否补查由桌面核实旧会话隔离后决定。旧版协议和授权不变，无选装。

在 [Pi 适配器](../../../../src/common/pi-adapter/real-adapter.ts) 的 buildGovernanceExtension 传原生拒绝参数及核心反馈。verifierResultsSent 与 buildReasoningExtension 区分回显缺失和明确错配。仍须同次正常响应才能签收。makeRoleSession 区分 prompt 返回与真实 agent_settled。提交后缺签收或缺收轮均不能结算。

按 [B1 A1–A3](../../../../docs/acceptance/2026-12-22-review-ack-b1.md)用[本地传输](../../../../test/pi-adapter/verifier-session.test.ts)接实际 SDK、核心工具和桌面 reviewSession。回退前停派并隔离新协议未结记录。

## 属主验证

Windows、Node v24.22.1、Pi SDK 1.1.0。用临时项目、占位配置和本地响应，证据材料及存储受控。[首测](../../../../release-output/review-ack-1222-check/A1/01-ack.txt)发现 SDK 清理可把缺回显标为中止，已先锁定失败，避免误记用户取消。

[七套测试](../../../../release-output/review-ack-1222-check/A1/03-suite.txt) 92/92，[定向严格类型检查](../../../../release-output/review-ack-1222-check/A1/04-type.txt)通过。同批异号查询和无引用预交先拒后重放，四次都收到等待提示，实际仅四笔入账，包含首查和新号提交。收轮缺回显、断流无收轮两例均在隔离前拒绝作废，关闭旧会话后作废重签，迟到交付被拒，新会话重取目录并完成。错号、改文、私有答复号不符、同号异参均按冲突停办。未签包、提交断流、提交缺回显、提交签收后缺收轮均无结算。

[候选与依赖](../../../../release-output/review-ack-1222-check/A1/05-candidate.sha256)。未连接真实模型、服务或原工单，未部署。跨组、真实材料授权、持久化和正式交付另核，待独立验收。
