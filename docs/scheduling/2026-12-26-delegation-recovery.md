# 原卡接管和模型恢复团队计划 T1.0

[客户确认和实施指令](../communication/2026-12-26-delegation-recovery.md)，[变更 P1.0](../planning/2026-12-26-delegation-recovery.md) 2E84020D428E，[复核](../planning/2026-12-26_review_delegation-recovery.md) 947A877FB24B。两闸门已过，无选装。保留上轮未提交候选 98214785914C、19 件源码 D14E54BA9015。依[法案](../../角色卡/项目管理/docs/project-rules.md)沿用无 pin 人工交接，不伪造机器状态。

## 团队与 Section 1

沿用原职责及路径。主进程沿用 12 月 14 日桌面通知与投影，直交服务限原受托决定校验、原子结算和来源审计，运行时模型归核心，直交模型限原受托决定与审计。复用现有 Pipeline 公开入口。各适配器只写本端传输事实，桌面 UI 负责双语展示，Q 独立联测，另交独立 B2。无新增角色、扩权、装配或发布。重活集中在三端与原卡并发，工时待测。两路滚动，桌面按文件拆任务，无需新角色或合并。C 代表 src/common，D 为 app/desktop，T 为 test/桌面应用。花括号逐项展开。表中列卡和边界的 SHA256 前缀，按需独占写集以表内和实际边界交集为限。

|节点／角色／卡与边界|范围|交付|
|---|---|---|
|M 项目管理 094ADDEB9CF4 A826205B587B|只读|核契约、分层、依赖和可验证性|
|R 运行时核心 0DE109A0A6A1 082BEDE491D5|`src/model/runtime.ts`、`src/service/runtime/session.ts`、`C/runtime-core/{model-recovery,verifier-session}.ts`、`test/runtime-core/{session,model-recovery,verifier-session}.test.ts`|运行时错误事实、同次调用安全和限时恢复、终态与取消|
|A1 Pi适配器 DEA1347D8E8A 79AEED3E352A|`src/provider/pi/session.ts`、`C/pi-adapter/{real-adapter,native-session,lifecycle,timeout}.ts`、`test/pi-adapter/{model-recovery,real-adapter.timeout,turn-last-resort}.test.ts`|原生 SDK 终止、重发和取证|
|A2 Codex适配器 E20BB01E02D4 5FD7562B3645|`src/provider/codex/session.ts`、`C/codex-adapter/{chat-transport,protocol}.ts`、`test/codex-adapter/{model-recovery,chat-transport,session}.test.ts`|动态工具端和 Chat 分别取证|
|A3 Claude适配器 F2217F0AD1D7 1D9B9668D57E|`src/provider/claude/session.ts`、`C/claude-adapter/lifecycle.ts`、`test/claude-adapter/{model-recovery,session,replay-safe-retry}.test.ts`|SDK 隔离、已有恢复与终态|
|H 桌面窗口 0054B4919978 C788B50E19FE|`src/model/direct-delivery.ts`、`src/service/direct-delivery/public.ts`、`D/direct-delivery.ts`、`D/direct-delivery-{change,mcp,recovery,delegation}.ts`、`D/{interface,external-ai-task-view,shared-contract}.ts`、`D/direct-delivery-{decision-text,recovery-text}.json`、`T/{interface,direct-delivery}.test.ts`|原卡核验、一次恢复、授权接管、原子落账、历史保留、双语视图与诊断|
|S 桌面窗口 同 H|`D/direct-delivery-{roles,failure,session,session-review,planning,review-teams}.ts`、`D/direct-delivery-session.json`、`T/multi-runtime.test.ts`|普通及联合角色恢复传递、净化、时限与隔离|
|P 编排 2305058AFE30 6E43831DDFF1|`src/pipeline/orchestration/run-role.ts`、`test/编排/direct-role-capabilities.test.ts`|按需转交运行时契约并核权限|
|U 桌面UI 89704083A2CC 99578261917E|`app/renderer/src/{lib/platform.ts,chat/DelegationNotice.tsx,chat/DirectDeliveryPanel.tsx,chat/PlanningDeliveryActivity.tsx,chat/PlanningDeliveryChanges.tsx,i18n/delegation.json}`、生成的 `app/renderer/dist/`、`test/桌面UI/delegation-recovery.test.ts`|按同源安全事实显示原因、下一步和重试入口，核中英文|
|Q 测试 452CEE435B7F 9A2EBA3FC842|`test/测试/{delegation-recovery.test.ts,delegation-recovery-replay.mjs,review-feedback-replay.mjs,review-feedback.test.ts}`|按 B1 隔离联测、同候选 T3、清单|

执行者按需维护 `角色卡/<角色>/docs/change/2026-12-26-delegation-recovery.md`、本角 memo.md，开发按需维护 api-spec.md、feature-map.md 和 docs/feature/direct-role-capabilities.md，桌面窗口文档 H 合写。各节点脱敏证据限 `release-output/delegation-recovery-1226-check/<节点>/`。不触真实环境、凭据、运行目录、工单、游戏和正式账本，不打包、不执行 git 操作。

## 派发和证据

先派 M 只读，属主核提案和边界，依 B1 启动 R、H 及依赖节点。R 交约定后 A1–3、S、P，各端核连续四次以上、限时、取消、永久失败、敏感错误、前次未停及已交互不重放。H 交投影后 U。H、S 核普通和联合各角色、代决策与组原时限、成功后仍保留历史。写集遇缺口停该处报统筹。按实际派单独占预留，退出解除，失败退原属主。

Q 在隔离库还原旧卡无推荐项与原封印关联，核三条恢复路径及各项竞争、撤权、写故障、泄漏，按最终组合重跑类型、渲染、分层、契约和适用全量测试。节点交命令、输入、环境、结果、未测项和路径。候选或依赖变化重测影响范围。Q 输出候选 SHA256 和相对上轮的 sources.sha256、渲染改动时的 dist 清单。统筹核变更包交沟通启动独立验收，T3 跨运行时与授权。真实续验与送达只由沟通另核。
