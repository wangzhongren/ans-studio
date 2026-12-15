# MCP 项目决策调度

依据[客户意图](../communication/2026-12-15-mcp-delivery-approval.md)与已确认的[方案 v1.1](../planning/2026-12-15-mcp-decisions.md)，同一分支按 T3 核验。客户确认指派、人事同步边界且独立验收基线就绪后，由调度签发工单。

## 团队与写域

传输授权、工单写回和桌面呈现各有独立变更原因。复用桌面窗口与桌面 UI 两名属主，桌面窗口按可分别验证的两个上下文并行，界面只依赖已定的审计类型。三个工单各有隔离写域、单独自测和明确接口，独立验收复查。复用原属主可减少跨角色传递，模型和服务里的两个无属主文件需明确补入桌面窗口的第 1 节。

| 工单 | 属主及排他写域 | 必交证据 |
|---|---|---|
| D1 | 桌面窗口。app/main.ts、app/desktop/ 下 external-ai-mcp.mjs、external-ai-access.ts、external-ai-launch-access.ts、external-ai-launch-protocol.ts、external-ai-approval-window.ts、external-ai-approval/、受托授权专用私有模块及文案；test/桌面应用/interface.test.ts；角色卡/桌面窗口/api-spec.md | 两项工具、显式项目、申请弹窗和中止、撤销和重授、身份隔离、桌面端同步路由回归 |
| D2 | 桌面窗口。app/desktop/ 下 direct-delivery.ts、external-ai-task-view.ts、interface.ts、决策私有模块及文案；新增写域 src/model/direct-delivery.ts 和 src/service/direct-delivery/public.ts；test/桌面应用/acceptance-evidence.test.ts | 四类卡、权限中途失效、过期与并发、原有重试资格、候选和全项验收、写回、MCP 来源审计 |
| D3 | 桌面 UI。app/renderer/src/ 下 lib/platform.ts、chat/DirectDeliveryPanel.tsx 及对应的活动与翻译映射；test/桌面应用/renderer.test.ts | MCP 来源与人工、规划可区分，原显示回归与渲染构建 |

人事仅同步桌面窗口的边界双表，必要时同步角色卡。D1 维护协议与弹窗，D2 维护业务及审计的唯一实现，D3 仅消费 mcp 和 decision-mcp。按 v1.1 校验字段，D1 的 ExternalAiSelection 提供可选 decisionAccess（id 是本次授权代号，active() 即时校验）。申请仅由 D1 处理。D1 通过异步专用分支调用 D2 的 desktop.externalAiDecide(call, selection, runtime)，D2 对状态及决策分别核权，提交前复核。原同步入口保持兼容。签名变化双方在调度处先对齐。

## 顺序

1. D1 和 D2 并行，互不改动对方文件。先接通类型和边界，再交接真实调用与测试。
2. D3 在一个上下文空出后接续。各自向调度报自测命令、结果与风险，联调失败归原属主。
3. 调度复查类型、差异和对应测试。独立验收复查授权隔离、原卡、审计和失败保护。由沟通协调客户在正式弹窗给《落日海岸》C 组决定权，MCP 走原工单，核查实际写回与恢复记录。不得改生产账本、游戏或授权记录。无实机的系统需注明验证范围。

## 工单签发

客户已分别确认范围、方案与指派。[B1](../acceptance/2026-12-15-mcp-decisions.md) 先行，核对人事的桌面窗口双表两条变更生效。基线 ff3739e0，三工单独占上述写域，D1 和 D2 现在开工。D1 从 external-ai-access.ts 单独导出 ExternalAiDecisionCall，形状为 name 取 ans_decide_task 和 arguments 按方案且去除已校验 projectId。D2 的 externalAiDecide 接收该类型，返回 Promise 包裹的成功值或标准失败，调用方提供只在本次授权有效的 decisionAccess.id 与 active()。D3 接客户端来源后开工。

## 实现交接

- D1 核验 Windows 接口测试 90 项通过。覆盖新工具架构、独立授权窗、跨连接授权与撤销。弹窗单测用模拟窗口，真实授权由沟通协调。
- D2 新增受托决策测试 14 项通过，合并桌面委托和恢复回归共 58 项通过。凭原工单状态复核，安全边界包括无任务编号的旧契约卡、补交证据校验、签发前撤权、过期与重复。受限沙箱不能创建测试硬链接，文件系统测试经环境审核在外部临时目录复验。
- D3 在 D1 收尾后签发。任务抽屉标明 MCP 来源。渲染构建通过，桌面 UI 套件与新增来源测试共 461 项通过、8 项跳过，0 失败。
- 调度复核两套 TypeScript 类型与 git diff --check 通过，项目修改范围与签发范围一致。Windows C 组原卡联测与独立验收记录另交，不将平台逻辑测试视作 macOS 实机结果。
