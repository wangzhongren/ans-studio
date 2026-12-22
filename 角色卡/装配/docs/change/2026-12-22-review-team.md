# 专项规划和分组验收的 Windows 装配

2026-12-22 · [方案 P1.1](../../../../docs/planning/2026-12-22-review-team.md) · [装配范围 T1.0](../../../../docs/scheduling/2026-12-22-review-team.md) · [核验标准 L1](../../../../docs/acceptance/2026-12-22-review-team-b1.md)

在[直交](../../../桌面窗口/docs/feature/direct-role-capabilities.md)中，原版由一名验收员处理全部项目。新版允许[主规划](../../../../app/desktop/direct-delivery-planning.ts)整合专项建议并安排验收分工。[契约详情](../../../../app/renderer/src/chat/PlanningDeliveryReply.tsx)展示验收组，[会话主机](../../../../app/desktop/direct-delivery-review-teams.ts)按组派发，工具自动绑定当前项。原审批入口和设置保留。

组合验证放行后已制作独立 Windows 副本。复制时排除旧界面目录，按[新界面清单](../../../../release-output/review-team-1222-check/U/dist.sha256)装入四件产物。两版沿用 2.4.0，新包清单摘要以 969F519E362F 开头，主机以 A1EF60BF15FF 开头。原包未变，隔离启动 19 项通过，见[核包报告](../../../../release-output/review-team-1222-check/W/report.md)。

装配未切换正式实例，原单续验及实际送达另行查证。回退前须停止派发，隔离不兼容记录，保留旧账和已交付结果。
