# MCP 受托决策 v1.1

依据《落日海岸》C 组原工单及客户补充确认，本次覆盖契约、修订、工单异常和通过独立验收后的送达。客户在 ANS Studio 单独授权当前项目，外部 AI 可接手规划转人工的卡。原有自动决策、人工入口及命令审批保持独立。本次不变更 MCP 安装标识。

## 产品与权限

- Windows、macOS 的 MCP 后台模式使用现有项目连接。已授权目录默认无决策权。仅允许明确传入 projectId 的已授权统一客户端申请，桌面复用授权弹窗，单独显示真实项目路径、四类范围、仅本次服务有效、不含命令及允许与拒绝。超时、关窗、拒绝、断连均不授权，重复请求不叠窗。
- 主进程内存按服务代次、客户端和项目授权身份保存同一项目的决策权，允许同一配置重复连接。撤销项目、停服或退出即失效，恢复时重新申请。授权前后及异步校验后到提交前重新检查服务、连接、目录身份与权限。旧连接和单体接口不得绕行。
- 权限不代替决策。模型须读卡并明确选择。默认只给继续、修订和修复等可恢复动作。禁止命令、权限授予、放弃/取消、越过验收、接受缺证或强写。拒绝未列明的动作，保留人工处理。

## MCP 接口与落点

1. 新增 ans_request_decision_access(projectId)，经 external-ai-mcp.mjs、external-ai-access.ts 和 main.ts 项目连接异步请求桌面弹窗，仅反馈当前项目授权结果。连接期间取消、超时和撤权不可迟到生效。
2. 扩展 ans_get_task_status。仅授权客户端可看到待决卡 approvalId、kind、决策依据摘要、允许的 optionId 与必填说明、decisionDigest。摘要区分本地执行契约与共享接口版本，包含修订影响、异常原因或候选清单及验收结论。实测证据沿用 ans_get_task_result。限制长度，过滤密钥、本机绝对路径和内部上下文。
3. 新增 ans_decide_task(projectId, taskId, approvalId, decisionDigest, optionId, detail?)。只接受当前项目精确工单。摘要绑定项目、任务、卡片、选项、决策依据、契约、候选、验收及写回版本。拒绝不匹配、过期、未知选项和缺少必填说明。重复与并发请求最多结算一次，失败返回可识别原因并提示刷新。
4. 项目入口复用 DirectDelivery 的 decide 校验及后续调度，保留重试资格、基线、合同和服务层原子决策。送达批准还须验收与当前候选相符、必要条目齐全且全部通过、原写回校验生效。决策成功返回受限任务状态，实际交付以 delivered 为准。审计持久化 MCP 来源、卡号、选择、说明、时间和对应项目工单，不冒充客户或规划，桌面可辨。不得直接写账本绕过服务。

## 验收

- 既有客户端无新增权限。验明单独授权、拒绝、超时、撤权及异步撤权、项目串用、客户端串用、停服重启，均不能误批。
- 四类卡各验证允许动作及失败路径。覆盖人工/规划抢先处理、重复提交、候选变化、未通过或缺证、必填说明、命令卡及越权动作。失败不写回、不伪造记录，已有状态查询和桌面审批回归通过。
- 用原 C 组卡通过 MCP 读证据、获项目许可、批准送达，核对实际文件、用户可见来源及恢复后决策记录。未获许可则如实标明未验证。Windows 实机与 macOS 能验证范围分别记录。

## 权限细则和代码影响

- 按当前卡实际选项与下列范围取交集。contract 允许 approve、revise。change 允许 approve-change、retry-change、keep-current。issue 允许 retry、repair、repair-plan、repair-investigate、reverify-baseline、revise。delivery 允许 approve、repair。禁止 reply、accept-missing、cancel、其他未列动作以及仅限客户的人工恢复。重试只能走现有自动代理同等或更严的资格校验，包括写入变化、超时次数、基线、委托模式和撤销检查。不可把 MCP 当作 customer。重试写回仍须全项通过并核对候选。
- 错误码至少区分 invalid-arguments、access-revoked、decision-access-required、decision-stale、decision-not-allowed 和 delivery-decision-rejected。返回前清除内部诊断。可直接读取尚未签发的旧卡，无须新建工单或重跑验收。审批弹窗明确写出撤销方式，服务停止或项目授权撤销时销毁许可，新授权必须重新授予决策权并重新读卡，旧摘要不再有效。申请专用超时覆盖弹窗有效期，客户端中止需传到弹窗。
- 审计新增 mcp actor 与 decision-mcp 活动，涉及 src/model/direct-delivery.ts、src/service/direct-delivery/public.ts、app/desktop/direct-delivery.ts、app/renderer/src/lib/platform.ts 和活动展示映射及测试。接入另涉及 app/main.ts、app/desktop/ 下项目授权弹窗、external-ai 系列、interface.ts 及各入口测试。既有服务层与桌面层分别由对应属主实施。保留原客户、规划决策历史。
- 增测授权撤销后同项目同客户端重新授权仍需重读、原有 C 组卡的直接处理、MCP 重试后写域变化不得继续、服务重启后原决策记录仍标明 MCP。

## 复核处置

[复核记录](2026-12-15_review_mcp-decisions.md) 中 F1 和 F2 均采纳，v1.1 补齐选项清单、失败码、重试资格与撤销后的授权边界。
