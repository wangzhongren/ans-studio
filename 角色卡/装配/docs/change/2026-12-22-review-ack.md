# 查询未签收时的本机装配

2026-12-22 · [方案 P1.2](../../../../docs/planning/2026-12-22-review-ack.md) · [范围 T1.1](../../../../docs/scheduling/2026-12-22-review-ack.md) · [核验标准 L1](../../../../docs/acceptance/2026-12-22-review-ack-b1.md)

[直交验收](../../../桌面窗口/docs/feature/direct-role-capabilities.md)中，一次只读查询未签收可能导致整组停止。新规则让[会话主机](../../../../app/desktop/direct-delivery-session-review.ts)在确认旧会话已隔离、没有提交风险后，作废该次结果并对本项重新查证。累计输入继续记账，原有审批和设置入口不变。

已从原 Windows 包只读复制一份，按冻结产品清单更新 20 件文件。新旧包均显示 2.4.0，新包清单摘要以 A4D769CB8BAC 开头，直交主机以 730D39945A55 开头。隔离启动 19 项通过，见[核包报告](../../../../release-output/review-ack-1222-check/W/report.md)。未切换正式实例。回退先停派，隔离不兼容未结记录，保留历史和已交付结果。
