# 验收拒绝反馈和停卡说明 · 原范围返工

2026-12-17 · [沟通授权](../communication/2026-12-17-verifier-read.md) · [P1.1](../planning/2026-12-16-verifier-session.md) `CCFEB0AB5A0A` · [指派 V1.0](2026-12-16-verifier-session.md) `5B1957878C97` · [B1](../acceptance/2026-12-16-verifier-session-b1.md) `3E8BD649DECD` · [正式 B2](../acceptance/2026-12-16-verifier-session-b2.md) `899C758AFD46` · T3。沿原任务的返工路径，未新开权限。原候选 [R2](2026-12-16-verifier-session-candidate-r2.md) 中 F 八份与 H 十六份文件摘要均已复核，桌面窗口卡、边界及副本分别为 `340E138EAC2B`、`D10DF0444719`、`5D3740CB78F3`。

1. 先预留 F 原排他写集。对 S2a，在原拒绝条件下说明具体字段、当前已授权的有效范围、纠正或补查步骤。仅向有权查看者提供安全信息。保留编号、关联项、行、偏移、查询、预算、完整读回和引用权限。用隔离输入验证错误分类、合法读取、越权隐藏和内容脱敏，交 H 读取错误信息的接口。
2. 预留 H 原排他写集。接收 F 的诊断后，核 S2a 实际工具回复与持久化反馈，核 S3d 累计纠错、连续未推进、超时及真正停止原因。避免记录私密参数、正文或未授权信息。交错成功和失败、连续无进展、正确提交与重启预算需分别举证。桌面原变更记录归 H。
3. 改动只涉及上述反馈和反例。保持原 48 KiB、十分钟、累计纠错与连续无进展两种上限、原拒绝范围、一次受控迁移及审批门禁。不提前实施超尾行截取、取消累计上限、再次续验等增量。不得碰正式进程、连接、四单、账本与旧包。F、H 在原证据目录各用 `rework-1217/` 保留命令、首次失败、原始结果和候选清单。证据交统筹后转独立复核。之前真实四次机会均已用完。

## F 首轮交回

[四份变更摘要](../../release-output/verifier-session-1216-check/F/rework-1217/sha256.txt) `DE9DDE1BBCFF`。H 接入 F 的 `evidenceDiagnostic(error)`，仅对可公开的字段返回 reason、action 和可选 range，未发放与未知对象不区分。首次隔离硬链接 EPERM 记录保留，[取证复测](../../release-output/verifier-session-1216-check/F/rework-1217/06-dispatch.txt) 18/18、守卫 10/10，差异和类型通过。

[真实传输校验与合成答复探针](../../release-output/verifier-session-1216-check/F/rework-1217/02-transport.txt) 11 种输入。空 items 的 verify_read、line 为 0、缺 channel 在运行时即被拒，未送至桌面。正整数起止行或偏移超界、逆序、重复或未知条目、超长或含换行查询可到达桌面。桌面函数直测与运行时实际可达性分列。未变更运行时，不能从上次实单拒绝的参数摘要反推具体输入。

H 仅在隔离夹具中按旧主机 `0D3410597533` 只读引用旧代码。旧测试所指的 slipstream-local-win/win-unpacked 现已是新版，改从 v2-old 或同一旧版本的独立打包目录读。禁止修改任一包，不能连接真实环境或借测试启动正式实例。

## H 联调及独立复核交接

[逐项自测与日志行](../../release-output/verifier-session-1216-check/H/rework-1217/checklist.md) · [候选及证据清单](../../release-output/verifier-session-1216-check/H/rework-1217/sha256.log) `B9C4188DCE26` 23 份已逐一核对。[前后差异](../../release-output/verifier-session-1216-check/H/rework-1217/06-diff.txt)与原 R2 清单 79 份核对一致。按 R2 原算法，替换清单首 5 份 H、随后 4 份 F 即本次返工候选，其余 70 份沿用 R2。

| 范围 | 新 SHA-256 聚合 |
| --- | --- |
| 变化 9 份，运行 6、测试 2、变更说明 1 | 41A49733E9AF1A9468CFF8962F9D0DA0119722A47A113F51278E0F5FD6F17826 |
| 原清单 79 份复算 | E423FB6B5FB66721349814BA42446D6017E6ED6FEA7464D05EDE7F869525B7B3 |
| 运行 33 份 | 88D71C1BC7159039E49DF16EABC16D50AD42FC0495032D4EB095E4B3500161DD |
| 测试 13 份 | C4F4285E221D0A9CACE03FB5A895BF43A0EF802A95FC435920ED7BAFA700B7EB |

[五文件 211/211](../../release-output/verifier-session-1216-check/H/rework-1217/04-suite.txt)，无跳过，F 18 项及 H 193 项，含 H 新增 11 例。[类型](../../release-output/verifier-session-1216-check/H/rework-1217/03-typecheck.txt)通过，[语言守卫](../../release-output/verifier-session-1216-check/H/rework-1217/05-guard.txt) 10/10。受控 Claude 模型经治理传输至真实工具与主机处理，使用隔离账本。错误参数脱敏、未授权隐藏、改正后提交和重启均有对照。累计与连续计数 4/1、0/4、4/4 分别报告累计、连续、两种原因，过期另报十分钟。上述计数只针对原规则，补充方案实施后须另核新旧口径。

本轮是原范围返工自测，交独立验收复核。没有重打包、重跑全量 T3、触及真实实例或消耗正式机会。原连接按此前交接保留。
