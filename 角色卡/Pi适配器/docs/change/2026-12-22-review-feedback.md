---
id: pi-review-feedback-1222
type: change
title: Pi 验收员实收引用纠错提示
created: "2026-12-22"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented-unverified
related: [pi-direct-role-capabilities, review-feedback-1222]
events:
  - date: "2026-12-26"
    kind: created
    summary: 核对 Pi SDK 提前拒绝、业务退回及原号重放
  - date: "2026-12-26"
    kind: implemented
    summary: 双语实收、反馈重放、纠正和签收保护通过属主隔离测试
---

# Pi 验收员实收引用纠错提示

桌面直接交付使用 [Pi 验收](../feature/direct-role-capabilities.md)时，旧版提交未通过可能只返回通用提示。按[确认方案](../../../../docs/planning/2026-12-22-review-feedback.md)与[指派 A1](../../../../docs/scheduling/2026-12-22-review-feedback.md)，新规则要把具体字段、原因和纠正动作原样送回验收员，允许用新调用号重交。无选装，不制包。

[Pi 适配器](../../../../src/common/pi-adapter/real-adapter.ts) 的 buildGovernanceExtension 已用原参回报 SDK 提前拒绝并取核心 rejectionMessage。toPiTool 沿用主机答复原文。沿用生产代码，增加[实际 SDK 出站测试](../../../../test/pi-adapter/verifier-session.test.ts)，按 [B1 F4](../../../../docs/acceptance/2026-12-22-review-feedback-b1.md)核中英文、原号重放、纠正与签收。回退时停派并隔离新规则记录。

Windows、Node v24.22.1、Pi SDK 1.1.0。实际 SDK、核心和桌面 reviewSession 配合本地模拟响应和材料，使用桌面 rejectSubmission 生成业务反馈。检查发往模型的下一笔 HTTP 请求，逐字比对 tool_result、核心或桌面答复、调用及反馈摘要和 UTF-8 字节。中英文各 13 种错误，含第二条引用 end 为 0 时 SDK 提前拒绝和 173 超界时提示 86–172。均为自造输入，不推定原单错误。提前拒绝及业务拒绝各同号重放一次，账本不变。仅新号修正后先存判断、再签收、收轮结算。

[定向测试](../../../../release-output/review-feedback-1222-check/A1/03-feedback.txt) 9/9，含同批等待、同号异参、错号、断流、提交缺签和缺收轮。[类型检查](../../../../release-output/review-feedback-1222-check/A1/04-type.txt)通过。见[候选与依赖](../../../../release-output/review-feedback-1222-check/A1/05-candidate.sha256)。未连接真实模型，未操作原单或部署，原件核验和独立验收另核。
