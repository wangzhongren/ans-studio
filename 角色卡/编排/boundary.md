# 编排边界

## Section 1: 可修改文件与目录

| 类型 | 可操作路径 | 用途 |
| --- | --- | --- |
| 单文件 | `src/interface/cli/run.ts` | `ans role run` 命令的解析与输出 |
| 单文件 | `src/interface/cli/govern.ts` | `ans govern` 命令的解析与输出 |
| 单文件 | `src/interface/cli/init.ts` | `ans init` 命令的解析与输出 |
| 单文件 | `src/pipeline/orchestration/run-role.ts` | 普通角色会话的编排 |
| 单文件 | `src/model/durable-workflow.ts` | 仅限专项规划与分组验收方案 P1.1 的直交专用的 reviewTeams 验收分组类型，保留非直交格式。普通新工单双角色方案 P1.1 另限直交专用风险依据、复核方式和条件分组契约类型，保留非直交格式 |
| 单文件 | `src/service/durable-workflow/execution-contract.ts` | 仅限专项规划与分组验收方案 P1.1 的直交专用的 reviewTeams 受控解析、验收项唯一归组校验与契约摘要，保留非直交格式和历史摘要。普通新工单双角色方案 P1.1 另限上述契约解析、分流及条件分组覆盖校验和摘要，保持旧摘要 |
| 单文件 | `src/pipeline/orchestration/direct-delivery.ts` | 仅限连续会话方案 P1.1 的直交验收 Pipeline 公开操作和 Service 交接。证据包方案 P1.1 另限新普通及联合直交单 v3 的Worker 回交、逐项核证、进度与结算的 Pipeline 公开操作及 Service 交接。专项规划与分组验收方案 P1.1 另限通过 Service 公开入口交接规划、分组进度、核证、汇总和旧单新作业，保留审批链。跨工作项回执与按进展验收方案 P1.1 另限经 Service 公开入口交接回执、进展、恢复与原卡新作业，保持审批链。引用纠错与静默检测方案 P1.0 另限经服务公开入口交接字段反馈、进度重放及原卡同作业续验，保持审批链。普通新工单双角色方案 P1.1 另限通过服务公开入口交接两角色分流、执行核验与进度重放，保留审批链 |
| 单文件 | `src/pipeline/orchestration/govern-session.ts` | 治理 bootstrap 会话的编排 |
| 单文件 | `src/pipeline/orchestration/shell-arming.ts` | shell 闸装配（I-1 三层链 + su 只读档） |
| 单文件 | `src/pipeline/orchestration/flow-state.ts` | 流程状态 YAML 契约的 Pipeline 公共出口（桌面自动验收门消费；实现同源于 src/common/编排/flow-state.ts） |
| 单文件 | `src/pipeline/orchestration/customer-directive.ts` | 客户指令运行时 Pipeline 公共句柄：解析→面板请求→落账；facts/consume/revoke |
| 目录（私有） | `src/provider/directive/` | 客户指令账本 Provider（本任务新建的模块私有根；不是整层目录授权） |
| 目录（私有） | `src/service/directive/` | 客户指令 Service：状态机/ID/target 过滤/快照（本任务新建的模块私有根；不是整层目录授权） |
| 单文件 | `src/pipeline/orchestration/download-request.ts` | 下载申请 Pipeline 公共句柄：预授权匹配、卡片呈现、审批结算、执行编排、审计、并发限制 |
| 目录（私有） | `src/provider/download/` | 下载执行 Provider：Node http/https 流式下载、DNS 钉扎、重定向、超时/上限、文件 sink（本任务新建的模块私有根；不是整层目录授权） |
| 目录（私有） | `src/service/download/` | 下载 Service：URL/IP/文件名/重定向/配置策略（本任务新建的模块私有根；不是整层目录授权） |
| 单文件 | `src/pipeline/orchestration/trunk-runtime.ts` | 主干/修订 Pipeline 公共句柄：按钮→草案→校验→逐项卡→应用/解冻/重新冻结/恢复编排；不写项目文档、不派角色；P1 D-minimal 门谓词 `evaluateChiefDispatchParent` 唯一内联实现（E2 改调门控模块后删除） |
| 目录（私有） | `src/provider/trunk/` | trunk 存储 Provider：manifest/amendment/journal/history 原子读写、坏件容错（本任务新建的模块私有根；不是整层目录授权） |
| 目录（私有） | `src/service/trunk/` | trunk Service：派生/verify/drift/修订校验/哈希定格/扩大检测/目标选择/提交对账/恢复（本任务新建的模块私有根；不是整层目录授权） |
| 目录（私有） | `src/provider/version-change/` | R9 baseline 扩展/一致性、VCA/refactor 存储、`doc-freezes` 派生缓存、原子写/坏件容错（本任务新建的模块私有根；不是整层目录授权） |
| 目录（私有） | `src/service/version-change/` | VCA 状态机/发起角色/目标校验/冻结服务/迁移/bootstrap/targets↔items/批准哈希重验/refactor 校验（本任务新建的模块私有根；不是整层目录授权） |
| 单文件 | `src/pipeline/orchestration/version-change-runtime.ts` | VCA 提交/发卡/批准/拒绝/执行外壳；bootstrap |
| 单文件 | `src/pipeline/orchestration/refactor-runtime.ts` | 重构申请记录/校验/应用调度层管理；机械写集 |
| 单文件 | `src/pipeline/orchestration/stable-write-runtime.ts` | stable 文件写入 Pipeline 公共句柄：workflow 轻量确认卡、appointment-write 钩子、一次性许可、写入校验、mini re-pin |
| 目录（私有） | `src/common/编排/` | 本角色私有辅助代码；含 `handback.ts`/`workflow-preconditions.ts` 稳定公开只读入口（编排唯一 writer；本变更默认不迁移） |
| 目录（测试） | `test/编排/` | 本角色的单元与层契约测试及夹具 |
| 单文件 | `角色卡/编排/feature-map.md` | 功能导航 |
| 单文件 | `角色卡/编排/memo.md` | 本角色工作备忘录 |
| 单文件 | `角色卡/编排/changelog.md` | 本角色治理变更记录 |
| 单文件 | `角色卡/编排/functional-description.md` | 模块笔记与代码位置 |
| 单文件 | `角色卡/编排/api-spec.md` | 实现报告 |
| 目录 | `角色卡/编排/docs/design/` | 设计记录 |
| 目录 | `角色卡/编排/docs/feature/` | 本角色功能的稳定说明与流程图 |
| 目录 | `角色卡/编排/docs/change/` | 变更记录 |
| 目录 | `角色卡/编排/docs/fix/` | 修复记录 |

未列路径默认只读。超出上述文件的业务源码须先由 ANS Governance 更新 Section 1 并经客户确认。本边界不授权修改角色卡、边界、其他角色资料或权限配置。
