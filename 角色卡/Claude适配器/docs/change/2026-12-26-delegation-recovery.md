---
id: claude-delegation-recovery-1226
type: change
title: Claude 直交模型故障与安全恢复
created: "2026-12-26"
updated: "2026-12-26"
timezone: Asia/Shanghai
status: implemented
---

# Claude 直交模型故障与安全恢复

按[已确认方案](../../../../docs/planning/2026-12-26-delegation-recovery.md)、[A3 指派](../../../../docs/scheduling/2026-12-26-delegation-recovery.md)和[B1](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md)，直交首次请求遇到服务忙时，以前可能由适配器自行重开，宿主难以核实原因和时限。现在由运行时核实并决定重发，保留[验收签收](../feature/direct-role-capabilities.md)和非直交调用的既有规则。

[会话入口](../../../../src/provider/claude/session.ts)按尝试号关联事件，启用后关闭本地重试和思考参数改写，限制 SDK 自行重试，核实请求终态和清理。只有可重建的首轮且无任何输出或交互才允许重发。旧会话、工具在途、签收不明和未证实的停止都不能重发。[生命周期辅助](../../../../src/common/claude-adapter/lifecycle.ts)提取受限分类和数值。错误正文留在本端，不进入宿主或新增日志。

## 受控核对

Windows、Node 24.22.1、Claude Agent SDK 0.3.299。[新增测试](../../../../test/claude-adapter/model-recovery.test.ts)接运行时、真实适配器和 SDK 工具注册，仅替换 query，使用临时项目和逻辑钟。[22 项通过](../../../../release-output/delegation-recovery-1226-check/A3/01.txt)。同一输入在 0、1、3、7、15、31 秒各请求一次，前五次 503，第六次成功。最多一个活动查询，宿主只有一个终态。中断回执到达后仍须等匹配的失败结果，缺它或消息流未收尾均未重发。取消等待、短限、鉴权、额度、未知、输出、工具钩子和旧上下文按预期停止。测试逐例核对诊断和宿主事件中没有注入的敏感标记。

此前既有回归[首跑](../../../../release-output/delegation-recovery-1226-check/A3/02.txt)有 4 例因默认存储路径受沙箱限制失败。将 HOME 与 USERPROFILE 指向同一新建临时目录，[重跑](../../../../release-output/delegation-recovery-1226-check/A3/isolated-02.txt)125/126，通过之外的一例因 Windows 目录联接 EPERM，沿用临时目录隔离[单独复跑](../../../../release-output/delegation-recovery-1226-check/A3/05-junction.txt)通过。[签收与反馈](../../../../release-output/delegation-recovery-1226-check/A3/03.txt)14/14，[定向严格类型](../../../../release-output/delegation-recovery-1226-check/A3/04.txt)退出 0。详见[候选清单](../../../../release-output/delegation-recovery-1226-check/A3/candidate.sha256)。

停稳证据仅覆盖本轮模型请求及可见工具，无法据此推断整棵进程树退出。未连接在线模型，未使用原工单，未打包或部署。整体验收另核。

## 二轮核对

[二轮交接](../../../../docs/scheduling/2026-12-26-delegation-recovery-nodes.md)记录了一次 HTTP 500 后，适配器在消息流正常结束前 1 毫秒报告不能重发。原实现给消息流清理固定 1 秒。SDK 0.3.299 的迭代器会等清理完成，其中等待进程退出这一步本身可占 2 秒。原会话的标识形态和其他条件无法从这组时间推断。

现在等待本次消息流实际结束。关闭本地工具和宿主要求中止分开处理。宿主中止、关闭会话和原生停止都会结束等待。更短期限由运行时中止，首次故障起 600 秒仍未收尾也不重发。清理耗时计入原窗口。结果与原提交会话、原生提示和唯一输入同时匹配才可核实。单号或单元素数组均可，两者同时出现必须一致。诊断仅附受限原因和耗时。消息流结束不能单独证明模型已停，仍不推断进程树退出。

[二轮受控测试](../../../../release-output/delegation-recovery-1226-check/A3/06-slow-cleanup.txt) 38/38。HTTP 500 后 1000 毫秒仍在等待，1001 毫秒消息流结束，先记结束再记故障，2001 毫秒第二次请求成功。另核宿主取消、较短期限、一直未收尾、错轮、多值、工具输出、已执行工具和迟到消息。工具反例走内存 MCP，处理函数只增一次计数。旧有签收、回执和反馈[14/14](../../../../release-output/delegation-recovery-1226-check/A3/07-feedback.txt)，[严格类型](../../../../release-output/delegation-recovery-1226-check/A3/08-types.txt)通过，[会话、请求与核心回归](../../../../release-output/delegation-recovery-1226-check/A3/09-regression.txt) 135/135，Windows [目录联接单跑](../../../../release-output/delegation-recovery-1226-check/A3/10-junction.txt) 1/1。二轮使用临时用户目录，目录联接单独在沙箱外运行。上轮证据保留为对照。见[二轮源码与测试增量](../../../../release-output/delegation-recovery-1226-check/A3/candidate-2.sha256)。未启动真实 SDK 进程或操作原单。

## 清理前保留故障

[F1 返工](../../../../docs/acceptance/2026-12-26-delegation-recovery-b2.md)要求在清理期间到期或取消时保留此前已匹配的 HTTP 500。原实现只在清理后交付，导致运行时先收到停止信号时丢失故障。现在会话在关闭前同步交付已绑定请求的错误类别、可核实的状态码及本次实际尝试数。故障通知不证明已停，不能据此接管或重发。

[受控测试 41/41](../../../../release-output/delegation-recovery-1226-check/A3/11-failure-observation.txt)。在 1100 毫秒取消与 1250 毫秒到期两例，运行时先观察一次 500，终态各交付一次故障，均为 busy、一次尝试、不可重发，停因分别为 cancelled 和 deadline。没有 modelStopped。迟到、冲突、重复结果及 SDK 内部重试另测。Windows、Node 24.22.1，沿用二轮临时用户目录隔离与模拟 SDK 查询。[回执及反馈 14/14](../../../../release-output/delegation-recovery-1226-check/A3/12-feedback.txt)、[定向严格类型通过](../../../../release-output/delegation-recovery-1226-check/A3/13-types.txt)、[回归 143/143](../../../../release-output/delegation-recovery-1226-check/A3/14-regression.txt)、[沙箱外目录联接 1/1](../../../../release-output/delegation-recovery-1226-check/A3/15-junction.txt)。见[相对二轮的代码和测试](../../../../release-output/delegation-recovery-1226-check/A3/candidate-3.sha256)。未验证桌面存储及重启，未接触真实工单。
