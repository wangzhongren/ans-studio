---
id: desktop-mcp-direct-decisions-20261216
type: change
title: MCP 在已许可的项目内读卡和重试原工单
created: "2026-12-16"
updated: "2026-12-16"
timezone: Asia/Shanghai
status: implemented-unverified
related: []
events:
  - date: "2026-12-16"
    kind: implemented
    summary: 完成读卡、许可复核和原单重试自测，待独立验收
---

# 已许可项目的读卡和原单重试

按[已确认的变更方案 v1.1](../../../../docs/planning/2026-12-16-mcp-direct-decisions.md)实施。桌面窗口工单 D2 已自测，未部署。

过去，模型请求已发出但没有规划推荐的 Worker 会在读卡时丢失重试选项。现在，正式统一客户端用明确的项目号调用 `ans_get_task_status`，普通 Worker 首次异常卡上的免说明 `retry` 可供选择。关闭本地规划代决策也能操作。仍需外部 AI 用原卡号和摘要明确提交 `ans_decide_task`。

- [受托决策服务](../../../../src/service/direct-delivery/public.ts)限定卡片选项。[桌面主进程](../../../../app/desktop/direct-delivery.ts)在提交时另核对原工单、修订、契约与审批记录。重试沿用同一 Worker、隔离工作区和已登记写入。命令仍单独审批。
- [模型请求诊断](../../../../app/desktop/direct-delivery-failure.ts)必须匹配本轮、角色和隔离目录。现有证据源是 Claude 本地诊断，滚动保留 24 小时，读取相关日期日志尾部。仅有报错文字、记录过期或缺失、普通中断、已回交、需要本人说明，都不能据此重放。旧工作区缺少本轮外部联合来源快照时，也不能凭今天的来源推断当时内容。
- [许可与文件复验](../../../../app/desktop/direct-delivery-mcp.ts)只将目标、所绑定共享契约的发布者和实际联合来源的许可摘要纳入卡片。异步核对之后和账本签发时再查当前授权。撤销无关目录不影响本卡。原单若已写文件，逐项核对写域、成功回执及最终文件摘要，签发前再查保留文件。无须迁移旧工单。
- 契约、修订、特殊恢复和送达沿用原有签发路径。送达仍要求独立验收全项通过且证据一致，以状态 `delivered` 和写回回执为准。

Windows、Node 24.22.1 上，[隔离测试](../../../../test/桌面应用/acceptance-evidence.test.ts) 56 项通过，跳过 0 项。模拟旧单和模型诊断，使用真实本机项目连接、账本、隔离文件和 Worker 调度，模型与命令审批响应使用夹具。两次并发提交只签发一次。测试另覆盖撤权、签名变更、文件变化、审批拒绝、四类卡和写回回执。未接入真实项目或线上模型。完整证据由[调度记录](../../../../docs/scheduling/2026-12-16-mcp-direct-decisions.md)汇总。
