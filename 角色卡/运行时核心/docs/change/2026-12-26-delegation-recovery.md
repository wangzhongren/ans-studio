---
id: runtime-delegation-recovery-1226
type: change
title: 直交角色调用内的恢复与失败记录
created: "2026-12-26"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented
related: [runtime-review-feedback-1222]
events:
  - date: "2026-12-26"
    kind: created
    summary: 核心区分原调用和内部请求，按一次失败记录与一次终态约定传给宿主
---

# 直交角色调用内的恢复与失败记录

2026-12-26 · 运行时核心 R · [P1.0](../../../../docs/planning/2026-12-26-delegation-recovery.md) · [T1.0](../../../../docs/scheduling/2026-12-26-delegation-recovery.md) · [B1](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md) · [功能](../feature/direct-role-capabilities.md)

以前请求失败时只有部分错误码能随终态传给宿主。现在直交调用注入 [modelRecovery](../../api-spec.md#直交请求恢复) 后，如果适配器确认临时限流、前次已停、上下文可复用且没有产生对外效果，[会话服务](../../../../src/service/runtime/session.ts) 会等宿主保存失败事实，按服务端要求和退避时间中较长的一项等待，再用原输入请求。已经输出、调用工具或签收的轮次不能重发。

每次请求有独立序号，宿主只收一次终态。普通对话、作业尝试数、委托和审批权限保持原样。核心不写工单，宿主按调用号保存[封闭字段](../../../../src/model/runtime.ts)，成功后仍可查上次故障。

## 验证

补核桌面接管和分组验收。核心把纯模型请求已停止的证明与重发安全性分开，分组验收仅在评估等待和重发时读取动态时限。部分文本已输出时禁止重放。原请求确已结束、无工具或待交互且保存成功，才可提供独立的停止证明。

[隔离测试](../../../../test/runtime-core/model-recovery.test.ts) 模拟连续五次 429。六次调用相对开始时间为 0、3200、5200、9200、17200、33200 毫秒，第六次成功。服务要求的 3200 毫秒生效。取消立即停等，无信号撤权在下次 250 毫秒检查时阻断。保存失败、已签收和旧请求迟到均有反测。

本角 [80 项受控检查](../../../../release-output/delegation-recovery-1226-check/R/06-tests.txt) 和[定向类型检查](../../../../release-output/delegation-recovery-1226-check/R/08-type-core.txt)通过。[全仓类型检查](../../../../release-output/delegation-recovery-1226-check/R/07-type.txt)当时有 7 处桌面字段待接线。T3 组合回归与独立验收另核，未部署或访问原单。

接线后补测 10 项。首次类型检查发现条件展开推断错误，改为显式分支后[全仓类型](../../../../release-output/delegation-recovery-1226-check/R/12-type.txt)和 [90 项受控检查](../../../../release-output/delegation-recovery-1226-check/R/13-tests.txt)通过。原证据保留供比对。

## F1 清理中断

[独立复核](../../../../docs/acceptance/2026-12-26-delegation-recovery-b2.md)发现已匹配的 500 在清理中取消时没有传到原账。现按请求隔离，清理前可接收可信错误和实际次数，只记不可重发。取消或到期时保留既有故障和停因，不接受迟到结果，也不提供停止证明。

[核心受控回归](../../../../release-output/delegation-recovery-1226-check/R/17-tests.txt) 98 项和[全仓类型检查](../../../../release-output/delegation-recovery-1226-check/R/18-type.txt)通过。虚拟时钟下 1100 毫秒主动取消、1250 毫秒到期、宿主到期信号先到及 TimeoutError 均保留 HTTP 500 和实际一次请求。先取消后跨过时限仍记取消。首次存储抛错、迟到和未匹配上报不能放行。此记录只覆盖运行时契约，Claude 实际上报和桌面重启后可查另验。
