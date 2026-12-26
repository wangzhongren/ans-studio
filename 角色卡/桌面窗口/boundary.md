# 桌面窗口边界文档

本表与运行时读取的 `boundary.yaml` 条目一一对应；两者表达同一个 Section 1，不产生额外权限。未列路径默认只读。`role-card.md`、`boundary.md`、`boundary.yaml` 仅由 ANS Governance 维护。新增目录、改动归属或增删逐条列出的路径必须交 Governance 处理并取得客户授权。

## Section 1: 可修改文件与目录

<!-- Delta-B2930-1（2026-11-11，客户 B29/B30 授权）：B29 fixed `complete_team_plan` 回执形状——本表补登 2 条精确测试文件（test/桌面应用/b3-fixed-baseline-pathb.test.ts、test/测试/fixed-path-full-chain.test.ts），逐文件授权，无目录级授权。 -->
<!-- Delta-B0-1（2026-11-13，B0 派发/客户协调者授权）：B0 会话结构保护骨架——本表补登 1 条精确测试文件（test/桌面应用/session-structure.test.ts），逐文件授权，无目录级授权。 -->

| 类型 | 可操作路径 | 用途 |
| --- | --- | --- |
| 单文件 | `app/main.ts` | Electron 主进程入口：建窗与窗口生命周期、IPC 注册、诊断与恢复接线 |
| 单文件 | `app/preload.cjs` | 受限 IPC 桥（contextBridge 白名单） |
| 目录 | `app/desktop/` | 桌面 Interface（主进程侧纯逻辑）：会话、项目装配、历史、交互、引擎配置、图片、批推与诊断 |
| 单文件 | `src/model/direct-delivery.ts` | 直交 Model 唯一主属，维护受托决策来源及审计活动类型。连续会话方案 P1.1 另限 v2 进度、依据、报告与续验类型。验收读取补充方案 P1.1 另限一次性续验及旧尝试保留类型。编号纠正方案 P1.0 另限编号错误单次续验与历史保留类型。证据包方案 P1.1 另限新普通及联合直交单 v3 的工单和作业版本、定位、包引用与签收、逐项判断、进度预算、停因、重试和报告类型。逐项验收进展方案 P1.1 另限普通及联合 v3 旧预算停单的受限续验，新旧进展规则标识、旧尝试封存及续验记录类型。专项规划与分组验收方案 P1.1 另限规划分支、验收分组、轮次与版本、旧新作业关系类型。查询失联后继续验收方案 P1.2 另限新旧签收规则、等待与拒绝关联、作废与同项反复补查、累计输入记账、迁移目标二次尝试和封存类型。跨工作项回执与按进展验收方案 P1.1 另限回执来源和覆盖、证据版本、组进展与事件、原卡封存决定与新作业关联类型。引用纠错与静默检测方案 P1.0 另限按尝试区分反馈与静默规则、拒绝记录、组账、首次封存及同作业续验类型。普通新工单双角色方案 P1.1 另限新工单版本、复核原因、执行证据批次、进度和实际判断者类型 |
| 单文件 | `src/service/direct-delivery/public.ts` | 直交 Service 公开入口，维护受托决策校验、原子结算与来源审计。连续会话方案 P1.1 另限验收进度、重放、续验及写回校验。验收读取补充方案 P1.1 另限续验资格、封存轨迹与决定入队的原子校验。编号纠正方案 P1.0 另限编号错误单次续验资格、封存轨迹和决定入队的原子校验。证据包方案 P1.1 另限新普通及联合直交单 v3 的新单定版、回交与核证公开操作、进度与重放、卡片和决定校验、受限重试原子入队、结算与写回校验。逐项验收进展方案 P1.1 另限普通及联合 v3 旧预算停单的受限续验，旧卡无 retry 时独立核验资格，重放后校验决定、原子入队及再认领复核。专项规划与分组验收方案 P1.1 另限定版与投影、分支记账、组增量串行合并、原卡资格核验与原子封存入队、重启认领、结算及写回复核。查询失联后继续验收方案 P1.2 另限核新签收规则、累计输入只记账、原卡特例、原子决定封存入队、认领恢复、组增量、结算与写回时复核关联和授权。跨工作项回执与按进展验收方案 P1.1 另限进展认领、保存和恢复，原卡资格、原子决定封存关联入队、授权及结算写回复核。引用纠错与静默检测方案 P1.0 另限反馈与静默规则定版、进展保存恢复、旧次数停办资格、同作业二次决定封存入队及认领结算写回复核。普通新工单双角色方案 P1.1 另限创建定版、契约分流、免卡、执行检查进度、认领恢复、投影、结算及写回前复核 |
| 单文件 | `src/service/direct-delivery/midrun-change.ts` | 仅限专项规划与分组验收方案 P1.1 的正式重订时的验收分组展示、修订影响与复用范围判定。普通新工单双角色方案 P1.1 另限修订时复核方式和范围展示、升级、转联合与旧判断失效 |
| 单文件 | `src/service/direct-delivery/reports.ts` | 核对同属主脚本来源与本工作项实际执行，以及真实联合测试的完整输入。连续会话方案 P1.1 另限普通与联合逐项证明、回执派生、结果与复用校验。证据包方案 P1.1 另限新普通及联合直交单 v3 的Worker 定位解析与归属、普通和联合逐项证明与回执匹配、引用和结果校验、复用与汇总。专项规划与分组验收方案 P1.1 另限首次规划的分组归一、正式重订的显式分组校验、分工展示、逐项证明、分组归属、复用及唯一报告。跨工作项回执与按进展验收方案 P1.1 另限按出具方核跨项正式回执和覆盖、冲突与替代、证明指纹、复用及普通与联合报告校验。引用纠错与静默检测方案 P1.0 另限按原下标区分引用、证据组合及非引用拒因，校验逐项、联合、复用与重放报告。普通新工单双角色方案 P1.1 另限按风险解析初版和修订，分支报告、跨批实发依据和跨项回执的真实性、冲突、复用校验 |
| 单文件 | `src/service/direct-delivery/job-state.ts` | 仅限连续会话方案 P1.1 的正式报告摘要、v2 识别及旧摘要兼容。验收读取补充方案 P1.1 另限按需识别一次性续验记录，防止报告降级并兼容旧摘要。编号纠正方案 P1.0 另限新旧续验链的兼容校验和报告防降级。证据包方案 P1.1 另限新普通及联合直交单 v3 的作业版本绑定、进度和报告互核、发布摘要、旧版兼容与拒绝降级。逐项验收进展方案 P1.1 另限普通及联合 v3 旧预算停单的受限续验，按尝试核对旧账与新进度、跨次绑定及防降级。专项规划与分组验收方案 P1.1 另限逐组核对进度、重放、报告与发布摘要，防止删损记录后降级。查询失联后继续验收方案 P1.2 另限按作业、组、项、会话与尝试核签收顺序、累计输入及进展、作废和多次重发、续验链、报告摘要与防降级。跨工作项回执与按进展验收方案 P1.1 另限版本识别、进展时间及事件、组账重放、续验关联、报告及发布摘要校验与防降级。引用纠错与静默检测方案 P1.0 另限核各次版本、反馈、连续数与时间、跨次组账、续验和旧关联、报告及发布摘要与防降级。普通新工单双角色方案 P1.1 另限分支自洽、批次重放、执行报告及送达摘要绑定、防删损降级与旧版兼容 |
| 单文件 | `src/model/project-document.ts` | B 专属 Model 唯一主属：版本、文档引用、可信导入类型、请求/结果与错误类型；不含 IO |
| 单文件 | `src/pipeline/project-document/read-project-document.ts` | B Pipeline 公开入口：编排文档 reader 创建、scope 更新、读取与关闭 |
| 单文件 | `src/service/project-document/abstract/document-reader.ts` | B Service 抽象：受限文档服务接口与 Provider 所需读取条件 |
| 单文件 | `src/service/project-document/public/read-project-document.ts` | B Service 公开入口：创建/调用受限文档服务 |
| 单文件 | `src/service/project-document/impl/read-project-document.ts` | B Service 实现：唯一 scope registry、清单资格、预算/格式/编码政策与错误映射 |
| 单文件 | `src/provider/project-document/abstract/file-reader.ts` | B Provider 抽象：文件句柄事实与受限有界 IO 接口 |
| 单文件 | `src/provider/project-document/public/file-reader.ts` | B Provider 公开入口：平台文件读取能力工厂 |
| 单文件 | `src/provider/project-document/impl/file-reader.ts` | B Provider 实现：lstat/realpath/open/fstat、有界 read/close 与平台能力检查 |
| 单文件 | `test/桌面应用/ans-wiring.test.ts` | 主进程侧测试：`.ans` 生效配置接线 |
| 单文件 | `test/桌面应用/boundary-refresh.test.ts` | 主进程侧测试：边界陈旧重建 |
| 单文件 | `test/桌面应用/composer-images.test.ts` | 主进程侧测试：图片校验与 Interface 接线 |
| 单文件 | `test/桌面应用/diagnostics.test.ts` | 主进程侧测试：诊断与交互通道 |
| 单文件 | `test/桌面应用/direct-delivery.test.ts` | 仅限直交验收回归 |
| 单文件 | `test/桌面应用/dispatch-delivery.test.ts` | 主进程侧测试：派发投递机 |
| 单文件 | `test/桌面应用/dispatch-fresh-enum.test.ts` | 主进程侧测试：派发前新鲜枚举 |
| 单文件 | `test/桌面应用/genesis-bootstrap.test.ts` | 主进程侧测试：创世态配置 |
| 单文件 | `test/桌面应用/handback-delivery.test.ts` | 主进程侧测试：回交自动投递 |
| 单文件 | `test/桌面应用/hot-path.test.ts` | 主进程侧测试：合帧批推/状态去抖 |
| 单文件 | `test/桌面应用/interface.test.ts` | 主进程侧测试：Interface 处理器 |
| 单文件 | `test/桌面应用/message-queue.test.ts` | 主进程侧测试：消息队列与状态快照 |
| 单文件 | `test/桌面应用/operator-channel.test.ts` | 主进程侧测试：操作者确认通道与 arm 分发 |
| 单文件 | `test/桌面应用/operator-wiring.test.ts` | 主进程侧测试：交互通道与锚点键 |
| 单文件 | `test/桌面应用/p0-halt-and-images.test.ts` | 主进程侧测试：停止/图片端到端 |
| 单文件 | `test/桌面应用/pi-config.test.ts` | 主进程侧测试：Pi 配置读写纪律 |
| 单文件 | `test/桌面应用/project.test.ts` | 主进程侧测试：枚举构造 ProjectConfig |
| 单文件 | `test/桌面应用/queue-withdraw-lru.test.ts` | 主进程侧测试：撤回与 LRU |
| 单文件 | `test/桌面应用/session-history.test.ts` | 主进程侧测试：JSONL 解析与锚点 |
| 单文件 | `test/桌面应用/session-rebuild-race.test.ts` | 主进程侧测试：并发重建竞态 |
| 单文件 | `test/桌面应用/session.test.ts` | 主进程侧测试：会话开启/多轮/保活 |
| 单文件 | `test/桌面应用/su-effective-boundary.test.ts` | 主进程侧测试：su 生效边界 |
| 单文件 | `test/桌面应用/e2e/main.mjs` | 桌面端到端总自检台（真实 Electron） |
| 单文件 | `test/桌面应用/multi-runtime.test.ts` | 多引擎会话隔离、路由、设置及恢复契约测试 |
| 单文件 | `test/桌面应用/project-document.test.ts` | B 专属测试：服务/Provider 预算、编码、句柄竞态、grant/scope 与引用失效 |
| 单文件 | `test/桌面应用/acceptance-dispatch.test.ts` | 主进程侧测试——自动验收证据门、触发面与持久化去重（interface/governance-advance）。跨工作项回执与按进展验收方案 P1.1 另限跨项证据包、调用链、签收引用、权限隔离与旧版重放夹具及反例。引用纠错与静默检测方案 P1.0 另限逐字段引用反馈、组合与联合证明、权限、修正和旧版重放夹具与反例。普通新工单双角色方案 P1.1 另限分流、跨批核证、报告与修订限制正反例 |
| 单文件 | `test/桌面应用/runtime-resolution.test.ts` | 主进程侧测试——自动派发/冷启动引擎解析优先级、per-project 持久化与「无法确定时不派发」 |
| 单文件 | `test/桌面应用/task-restart.test.ts` | 主进程侧测试——任务/报告/未决申请重启恢复（`request.orphaned`/`approval.expired`；结果只通知、任务回投，不自动执行原动作） |
| 单文件 | `test/桌面应用/star-routing.test.ts` | 主进程侧测试——星形派发/汇报路由：幕僚→任意角色、任意→幕僚；角色间无工作派发/汇报、运营无 dispatch |
| 单文件 | `test/桌面应用/chief-workflow.test.ts` | 主进程侧测试——幕僚任务卡字段、短报截断/合批、项目 worker 直接汇报、系统通知 |
| 单文件 | `test/桌面应用/role-log.test.ts` | 主进程侧测试——每角色日志写入点/格式/脱敏/轮转/坏行跳过（不写密钥/完整 prompt） |
| 单文件 | `test/桌面应用/log-patrol.test.ts` | 主进程侧测试——10 分钟日志巡检 tick 计数、巡检消息、只列 working、防重入跳过与连续跳过日志 |
| 单文件 | `test/桌面应用/log-stuck.test.ts` | 主进程侧测试——最后日志慢/卡死阈值、长任务正常日志不误杀、等待态暂停、`role_activity_log` 读取 |
| 单文件 | `test/桌面应用/stuck-redispatch.test.ts` | 主进程侧测试——卡死判定→终止→任务标失败→重派（同角色/新角色）→`retryOf` 链→上限 2→应用决策升级 |
| 单文件 | `test/桌面应用/stuck-redispatch-safety.test.ts` | 主进程侧测试——终止/重派副作用安全（子进程树/幂等/部分写入） |
| 单文件 | `test/桌面应用/log-actions.test.ts` | 主进程侧测试——幕僚提醒/终止/重派/换人/上报客户；应用执行、日志、去重与风暴护栏 |
| 单文件 | `test/桌面应用/watchdog-reuse.test.ts` | 主进程侧测试——既有四信号与 `log-silence` 不重复告警、主人改为幕僚、tick 复用、自动中止默认关 |
| 单文件 | `test/桌面应用/application-line.test.ts` | 主进程侧测试——角色直接提交申请：来源角色、应用呈现/裁决、系统通知幕僚、结果回角色（幕僚不转发/不代答） |
| 单文件 | `test/桌面应用/decision-service.test.ts` | 主进程侧测试——两开关、decision 卡按唯一推荐代选、approval 卡按现有 rubric、关闭客户卡、fail-closed、judge 代批审计 |
| 单文件 | `test/桌面应用/pending-card-restart.test.ts` | 主进程侧测试——申请/审批卡快照持久化、重启回待办/对话框、无原 tool call 的结算与回投、shell/审批卡不重放、requestId/approvalId 幂等 |
| 单文件 | `test/桌面应用/write-safety.test.ts` | 主进程侧测试——边界内预授权/边界外拒绝/`.ans` 禁写、appointment-write 审批与结构校验失败不落盘、写后刷新、负例（内置 id/越界/重叠） |
| 单文件 | `test/桌面应用/optional-acceptance.test.ts` | 主进程侧测试——可选验收链路：幕僚调度→质检/交付角色直接提交→judge/客户 |
| 单文件 | `test/桌面应用/chain-enforcement.test.ts` | 招人链/前置校验（意图文档→名单→D3→交付运营）负例与顺序断言 |
| 单文件 | `test/桌面应用/run-pin.test.ts` | 主进程侧测试：run 冻结——draft→pin 同 runId、pin 前 handoff 拒绝、pin 后只读 pinned、mid-run 新版本不激活与并发 pin，含 pin/run-change 负例（session/interface） |
| 单文件 | `test/桌面应用/run-change.test.ts` | 主进程侧测试：run-change 复用 decision 卡三路径（continue-frozen/stop-and-restart/stop）与 approve/reject/cancel 映射（customer-input/session） |
| 单文件 | `test/桌面应用/rejection-copy.test.ts` | 主进程侧测试：拒绝三段式文案——code/missing/action/owner/docs/retryable、客户卡只人话、系统行折叠技术 code（session/interface/customer-input/operator-channel） |
| 单文件 | `test/桌面应用/acceptance-evidence.test.ts` | 主进程侧测试：验收证据自洽——AcceptanceFact/P0 派生、sidecar 重算、evidence_check、mismatch 负例（AC-28）与未校验标识（interface/session/customer-input）。另限查询失联后继续验收方案 P1.2 的分组签收证据自洽测试夹具与混版拒绝反例。跨工作项回执与按进展验收方案 P1.1 另限分组进展、回执与续验封印的新旧版证据自洽夹具及反例。引用纠错与静默检测方案 P1.0 另限新旧反馈、组账、连续数及同作业续验封印的自洽夹具与反例。普通新工单双角色方案 P1.1 另限版本、进度、执行报告、重放及送达摘要正反例 |
| 单文件 | `test/桌面应用/turn-lease.test.ts` | 主进程侧测试：turn lease——origin 不覆盖、settled 按 turnId 兜底清 busy、补 delivery.end/failed、stop 强制复位投递 origin/busy/activeDeliveries 与空闲-busy 楔死自愈（P0，session） |
| 单文件 | `test/桌面应用/queue-visibility.test.ts` | 主进程侧测试：队列可见性——ageMs/headKind/blockedReason/activeTurnId、drain/age/depth 与 role-state 队列字段（P0，session/interface） |
| 单文件 | `test/桌面应用/abort-unwedge.test.ts` | 主进程侧测试：手动停止强制解开 target-busy 楔死——abort 复位 origin/busy/activeDeliveries、队列排空且不重复投递（P0，session/interface） |
| 单文件 | `test/桌面应用/request-timeout-wiring.test.ts` | 主进程侧测试：请求超时接线——首字节/流空闲 deadline 的失败终态系统行/短报，不伪造成功（P1，session/interface） |
| 单文件 | `test/桌面应用/network-monitor.test.ts` | 主进程侧测试：网络监听——net.isOnline/5s 采样、powerMonitor suspend/resume/lock/unlock、1s 稳定窗口与连续 2 次离线判定、离线 fail-fast/安全暂停/恢复重试窗口/锁屏≠离线（P2，main/interface/session） |
| 单文件 | `test/桌面应用/replay-safe-retry.test.ts` | 主进程侧测试：仅 replay-safe 同 turn 安全重试——重试失败/终态/短报、不重复 settled/handback、取消优先（P3，session/interface） |
| 单文件 | `test/桌面应用/shell-escalation.test.ts` | 主进程侧测试——升级卡 presenter/三选项/超时/replay、卡片仲裁与暂停 IPC |
| 单文件 | `test/桌面应用/acceptance-proposal-path.test.ts` | 主进程侧测试——验收 judgeContext 的 proposalPath 派生（pinned manifest 优先/最新 `-proposal-vN`/缺失 fail-closed/别名不选/不可读不回退） |
| 单文件 | `test/桌面应用/run-change-trigger.test.ts` | 派发受理后不再自动弹 run-change——受理 + advisory、客户卡请求数为 0、显式入口/提案卡路径保留 |
| 单文件 | `test/桌面应用/run-change-entry.test.ts` | 源码钉更新——移除 `runChangeRejectionForDispatch` 钉，保留 `proposalCardFrozenRejection`、`requestRunChangeDecision`、显式入口与 `run-change-required` 码表钉 |
| 单文件 | `test/桌面应用/acceptance-return-card.test.ts` | 主进程侧测试——SessionManager 级验收回交卡展示载荷：正常/>16 KiB 截断/空缺失/不可读/无 flowId/非法 flowId/旧 payload；断言 `ctx.acceptanceReport`/presenter payload 与 fail-closed（session/customer-input） |
| 单文件 | `test/桌面应用/project-state.test.ts` | 主进程侧测试——全局状态 IPC/裁剪/备注/零写入 |
| 单文件 | `test/桌面应用/version-decision.test.ts` | 主进程侧测试——发卡/决定/拒绝/超时/中止/重试/新版本开发/恢复 |
| 单文件 | `test/桌面应用/directive-input.test.ts` | 主进程侧测试——识别拦截/指令 IPC/面板通道/重推/关窗取消/高危复核/面板共存 |
| 单文件 | `test/桌面应用/directive-decision.test.ts` | 主进程侧测试——decision 消费者确定性规则/冲突与不匹配绕过默认推荐/Q9 归属读者 |
| 单文件 | `test/桌面应用/download-request.test.ts` | 主进程侧测试——能力注入/卡片字段/生命周期/项目根/并发/中止/审计归属 |
| 单文件 | `test/桌面应用/download-decision.test.ts` | 主进程侧测试——项目角色 judge 可达/manual 转客户卡/unavailableReason 防御/开关/single/指纹去重/无 request_confirmation |
| 单文件 | `test/桌面应用/trunk.test.ts` | 主进程侧测试——trunk IPC/状态快照/客户卡通道/acknowledgments 结算/客户主权排除/修订在途抑制/apply 对账/重启/通知 |
| 单文件 | `test/桌面应用/version-change.test.ts` | 主进程侧测试——VCA/冻结/迁移/bootstrap/重构/客户主权/IPC/面板/重启 |
| 单文件 | `test/桌面应用/b3-fixed-baseline-pathb.test.ts` | A9 基线/A12 归档/路径 B 桌面接线测试（B29 触及） |
| 单文件 | `test/测试/fixed-path-full-chain.test.ts` | fixed 两条路径确定性全链集成测试（B29 触及） |
| 单文件 | `test/桌面应用/session-structure.test.ts` | B0 会话结构保护骨架——导出面/导入图/体量预算/openRoleSession 工具面快照（session.ts 重构批次保护层） |
| 单文件 | `test/桌面应用/durable-acceptance-browser.test.ts` | 主进程侧回归测试，核对原生窗口创建及验收浏览器执行链路已移除 |
| 单文件 | `角色卡/桌面窗口/feature-map.md` | 功能导航 |
| 单文件 | `角色卡/桌面窗口/memo.md` | 本角色工作备忘录 |
| 单文件 | `角色卡/桌面窗口/changelog.md` | 本角色治理变更记录 |
| 单文件 | `角色卡/桌面窗口/functional-description.md` | 模块笔记与代码位置 |
| 单文件 | `角色卡/桌面窗口/api-spec.md` | 实现报告（IPC 通道与导出） |
| 目录 | `角色卡/桌面窗口/docs/design/` | 设计记录 |
| 目录 | `角色卡/桌面窗口/docs/feature/` | 本角色功能的稳定说明与流程图 |
| 目录 | `角色卡/桌面窗口/docs/change/` | 变更记录 |
| 目录 | `角色卡/桌面窗口/docs/fix/` | 修复记录 |

边界纪律（与 boundary.yaml 顶部注记同义）：

- 写资格判定一律调门禁引擎，Pi 调用一律经 Pi 适配器；本角色不得出现第二份写门禁。B 的阅读清单与句柄校验不授予写权。
- B 仅含上述 8 个 Model/lowerlayer 单文件与 1 个新增测试单文件；不授权整个 `src/`、各层目录或 `common/`。B 的唯一 Model 主属、各层职责和必读合同见本角色卡及 functional-description。
- preload 不暴露任何 Node 能力；通道增改须同步 `preload.cjs`、`main.ts`、渲染消费面与 api-spec。
- `package.json`、`README.md`、`bin/`、`tsconfig.json` 属装配角色；`app/renderer/` 属「桌面UI」角色。
- `角色卡/桌面应用/`（已拆分冻结）为只读归档，不在任何角色的写入面内。
