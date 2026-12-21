**T3 原范围返工** · 涉及原治理会话和权限边界。核两处失败的实现差异、工具反馈、隔离账本、重启与五文件完整回归，另核类型、语言守卫和差异。沿用原 B2 未受影响部分的证据和限制，不重判其余路径。

# 读取拒绝与停卡说明复核

2026-12-17 · **S2a 的读取拒绝反馈和 S3d 的原预算停卡说明均通过返工复核。** 本结论限下列源码候选。未打包或操作真实实例，未改变[原 B2](2026-12-16-verifier-session-b2.md) `899C758AFD46` 的四单实绩。超尾截取、连续计数变更和四卡再次续验见[补充 B1](2026-12-17-verifier-read-b1.md)，不在本次判断内。

按[沟通记录](../communication/2026-12-17-verifier-read.md)、[原 P1.1](../planning/2026-12-16-verifier-session.md) `CCFEB0AB5A0A`、[原 B1](2026-12-16-verifier-session-b1.md) `3E8BD649DECD` 和[返工交接](../scheduling/2026-12-17-verifier-read-rework.md)复核。对照[原 R2](../scheduling/2026-12-16-verifier-session-candidate-r2.md)，核过原写集、读取分页、交付重放、主机会话、停卡处理与用例。独立重算 [H 清单](../../release-output/verifier-session-1216-check/H/rework-1217/sha256.log) `B9C4188DCE26` 的 23 条记录，全部相符。前五份为 H、随后四份为 F，F 与[原交接清单](../../release-output/verifier-session-1216-check/F/rework-1217/sha256.txt) `DE9DDE1BBCFF` 一致。以下摘要均为 SHA-256 前缀。

按交接 `F8971E164CC2` 的 R2 路径与算法独立复算，79 份聚合为 `E423FB6B5FB6`，其中仅 9 份变化，增量为 `41A49733E9AF`。33 份运行文件聚合为 `88D71C1BC715`。本次未重跑全量 T3。

| 标准 | 所需证据 | 实际证据、候选及产出者 | 观察与判断 |
| --- | --- | --- | --- |
| S2a 读取拒绝 | 具体字段、可见范围与纠正动作，保留待办，拒绝不泄露 | F 分页 `91D143A16450`、会话取证 `5BA80A3D1786`。[传输探针](../../release-output/verifier-session-1216-check/F/rework-1217/02-transport.txt) `DF069D8E511D`、[取证复测](../../release-output/verifier-session-1216-check/F/rework-1217/06-dispatch.txt) `2DDC0D064523`。H 会话 `C69BB685485E`，[合测](../../release-output/verifier-session-1216-check/H/rework-1217/04-suite.txt) `E405EAD21F8A` 第 17–36、80–108 行 | **pass**。六行样本中 line=7 返回 1–6，line=5、end=7 仍拒绝并指明 end 有效范围 5–6。偏移、代理对、查询、编号、关联项与回执通道有对应动作。未发放和未知编号不区分，无权不报行数。桌面答复与持久化结果一致，拒绝不发引用，不回显私密值。改正后两项采纳并总结至待批。空 items、line=0、缺通道由运行时拦截，未计入桌面。 |
| S3d 原预算说明 | 成功与拒绝交错、连续空转、双触发、重启、到期 | H 主机 `62CC5A6BEE72`、会话文案 `8515DEEDB35E`、测试 `BDA8642BFF88`。[初测](../../release-output/verifier-session-1216-check/H/rework-1217/02-transport.txt) `E6AC7A187221` 和同版合测第 80–87、101–106 行 | **pass**。累计纠错与连续未推进分别为 4/1 时只报累计，0/4 只报连续，4/4 同时报两因。重启不增尝试、不重开模型，保留截止和最近反馈。合成到期优先报十分钟。拒绝条件、两种上限和审批门禁未放宽。 |

Windows、Node 24.22.1。F [首次联测](../../release-output/verifier-session-1216-check/F/rework-1217/03-unit.txt)的既有预览用例遇硬链接 EPERM，完整复测 18/18。H 使用隔离工单、临时账本和受控 Claude 工厂驱动实际工具与治理会话。[五文件命令](../../release-output/verifier-session-1216-check/H/rework-1217/04-suite-command.txt)对应 211/211，无跳过，已含 F 18 项。[类型](../../release-output/verifier-session-1216-check/H/rework-1217/03-typecheck.txt)、[守卫](../../release-output/verifier-session-1216-check/H/rework-1217/05-guard.txt) 10/10 和[差异](../../release-output/verifier-session-1216-check/H/rework-1217/06-diff.txt)均通过。受控输入只证明本候选反馈行为，不能还原原四单 16 次拒绝的失败参数。
