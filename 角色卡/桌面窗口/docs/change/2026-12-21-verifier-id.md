# 编号提示和搜索停卡后的单次续验

2026-12-21 · 桌面窗口 V、F、H · [已确认方案](../../../../docs/planning/2026-12-21-verifier-id.md) · [分工](../../../../docs/scheduling/2026-12-21-verifier-id.md) · [验收基准](../../../../docs/acceptance/2026-12-21-verifier-id-b1.md) · [直交角色能力](../feature/direct-role-capabilities.md)

旧版验收员用错编号时只能看到取号方法。已用过[读取续验](2026-12-17-verifier-read.md)的作业再次因搜索编号错误停止后，原卡不能续验。按 P1.0 调整以下入口，审批和写回仍各自核验。

- 在 [verify_search、verify_read、verify_receipt](../../../../app/desktop/direct-delivery-session.ts) 的编号拒绝中，[取证端](../../../../app/desktop/direct-delivery-session-evidence.ts)只从本次已签收的可读目录给出编号和工具建议。验收员须自行选择。重复请求沿用原结果。连续第 4 次无进展仍停卡。
- 原未决卡由 [服务](../../../../src/service/direct-delivery/public.ts)核旧迁移、读取续验及最后四次连续搜索编号拒绝。仅全部待验且轨迹完整者可经授权 MCP 选择原 retry。[主机](../../../../app/desktop/direct-delivery.ts)在 ans_get_task_status 预核，ans_decide_task 再查实物。[重放](../../../../app/desktop/direct-delivery-session-recovery.ts)按实物复核成功页及是否有内容。拒绝只核已保存的字段。
- [续验记录](../../../../src/model/direct-delivery.ts)和决定、原作业入队一起保存。保留失败尝试和旧决定。首次领取增号一次，重新取目录，同次重启不延长十分钟期限。[报告校验](../../../../src/service/direct-delivery/job-state.ts)核历史和新进度。再次失败不能再签发。

## 本轮自测

代码已接线，尚未换包。证据在 `release-output/verifier-id-1221-check/` 的 V、F、H 子目录。

- V 的 [服务用例](../../../../test/桌面应用/acceptance-evidence.test.ts)覆盖新旧记录、决定及写回格式。F 的 [会话用例](../../../../test/桌面应用/acceptance-dispatch.test.ts)覆盖建议范围、字节限制、拒绝和重放。各自整文件分别通过 89、25 项。
- H 的 [主机用例](../../../../test/桌面应用/direct-delivery.test.ts)在临时项目用三个只读旧包生成迁移、读取和搜索失败轨迹。样本为两项验收，含第 5 次回执 end 拒绝、第 6 次新页及末四次搜索编号拒绝。用受控角色和模拟审批验证并发只入队一次、尝试 4 增至 5、入队和启动后重启、历史和实物变化、撤权及再次失败。完整历史允许进入写回，篡改历史拒绝审批。测试主动在发布端口停止，不生成送达回执。
- 独立复核、原 D 组 19 项隔离复演及正式结果另验。
