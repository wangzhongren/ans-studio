# 编号纠正与 D 原单单次续验 B2

2026-12-21 · T3。**软件与隔离复演通过，可切换到下述唯一整包，按既定授权对 D 原单实测一次。** 此处未判正式送达。仅复核角色产出、代码、隔离证据和打包实物，未操作真实服务、项目或凭据。

[客户确认](../communication/2026-12-21-verifier-id.md)的 [P1.0](../planning/2026-12-21-verifier-id.md) 32886D4C0BC2、[B1](2026-12-21-verifier-id-b1.md) 7DC3D4FD9198、[统筹交接](../scheduling/2026-12-21-verifier-id-nodes.md) 0962E052ADAC 已核。候选 S 为基线 1fe3ffa5 上[生产八件](../../release-output/verifier-id-1221-check/W/delta-source.txt) 66CEF7D11CC8，候选 P 为 [Windows x64 2.4.0](../../release-output/verifier-id-1221-win/win-unpacked/) 清单 `D3CE8B47BB60A6B66E829478C3A932ADB583261CF5AC83051718F33D833974F0`。源码增量与包内逐件相同，主机 B8190B8E82E7。原始 builder 产物未含全部运行依赖，不在通过范围。

复算以下五份清单所列 168 条摘要，全数相符。F、V、H 分别为桌面窗口反馈、服务、主机节点，Q 为测试，W 为装配。节点原始输出及其 SHA-256 均在相应清单。文内短摘要仅用于检索。

- [F](../../release-output/verifier-id-1221-check/F/manifest.json) F3B5BA1AF093，12 条。[V](../../release-output/verifier-id-1221-check/V/manifest.json) C9B86C1BFA33，10 条。[H](../../release-output/verifier-id-1221-check/H/manifest.json) AC585C06F476，16 条。
- [Q](../../release-output/verifier-id-1221-check/Q/manifest.json) 33A283EC9299，62 条。[W](../../release-output/verifier-id-1221-check/W/evidence-sha256.csv) A8BBA2BFF2E1，68 条。下表 Q2 指 [q2-package1.txt](../../release-output/verifier-id-1221-check/Q/q2-package1.txt) DB1974AA7725。

| ID | 标准与所需证据 | 候选、产出及实证 | 结果 | 判断 |
| --- | --- | --- | --- | --- |
| I1 | 三类工具反馈、纠正与真引用 | S [F 25 项](../../release-output/verifier-id-1221-check/F/07-file.log)，P Q2 | 目录确认交付后按可读条目提示，正文与回执分工具。Q2 获 5 条建议，纠正后提交有效项，重复或错误提交受拒。 | pass |
| I2 | 授权、未签收、跨尝试、名称和字节限制 | S F 07、[会话取证](../../app/desktop/direct-delivery-session-evidence.ts#L157)，P Q2 | 不以错误输入构造建议。未知与错用回执建议相同，未发号、上次携带页不发号。含空目录、撤权、无文件名、长名和大目录边界。最多 8 条，完整响应按 48 KiB 缩减，保留完整编号或退回目录指引。 | pass |
| I3 | 重放、计数、时限与停卡说明 | S F 07、[拒绝反馈](../../app/desktop/direct-delivery-session.ts#L137)，P Q2 | 建议仅进拒绝响应，原停卡反馈保留。重放不重复计数，重启不延长预算。纠正后清零，反例连续四拒绝停止。 | pass |
| M1 | 旧迁移、读取续验、尾四次与全部待验 | S [V 89 项](../../release-output/verifier-id-1221-check/V/06-acceptance.log)，P Q2 | 旧封印 3d96b7ea230b、ae60e858f6b9，50 页、5 拒绝。保留第 5 次回执错误已清零的轨迹，末四次搜索拒绝，核 4/4/3 分层计数。打乱、损坏、伪造、错误尾部或已有提交均拒绝。 | pass |
| M2 | 显式决定、读卡和提交前复核 | S V 06、[H 71 项](../../release-output/verifier-id-1221-check/H/07.log)、[Q 客户端](../../release-output/verifier-id-1221-check/Q/q2-session-native.txt)，P Q2 | 读卡与提交前核原链与冻结实物。错卡、旧摘要、撤权、冲突、在途、变更、超时、已结算等反例受拒。非 D 项目测试客户端拒连，未知回应仅读状态。产品资格无游戏特判。 | pass |
| M3 | 原子入队、保留历史及防重 | S V 06、H 07，P Q2 | 并发仅接受一次，入队后重启与领取后重启均保留归档，4→5，重新取目录。故意再次连续拒绝后 19 项待验，无再签机会。 | pass |
| P1 | 同包、隔离复演、报告和写回 | P [W 报告](../../release-output/verifier-id-1221-check/W/report.md) 7D4224DD7A03，Q2 | 两次隔离重启路径各 19 项通过、写回 2 件。报告 dfd5207582dc、37efe1e5c52b，回执 8527fb5ba71a、d5b173f347a9。均为受控模型与模拟审批。 | pass |
| L-D | 正式同包单次续验和自动送达 | P，待正式证据 | 隔离通过不能替代实绩。 | insufficient evidence |

## 结构、打包与回归范围

独立逐件核 [P 清单](../../release-output/verifier-id-1221-check/W/candidate.json)及冒烟后清单，17,407 文件大小、SHA-256 和 2,585 目录零差异。首次核验遇 Windows 长路径限制，改用扩展绝对路径完整复算。首次构建 DNS 失败后用本地 Electron 重试，按本机锁定版本补齐原包缺失依赖，357 包与上轮一致。W 记录实际加载 8 件变化，Q2 加载 397 件。只允许核对同一整包及实际加载路径后实测。

[回归汇总](../../release-output/verifier-id-1221-check/Q/summary.json) 6FDA5FD55F9D、[前后对照](../../release-output/verifier-id-1221-check/Q/comparison.json) 8051D1264C34。类型、渲染、差异、会话和 UI 检查通过。T3 1357 过 4 败 2 跳，适配器 643 过、Pi 软链接 2 败 2 跳，Electron 11 过 1 败。七项与旧对照同文件、位置及规范化错误，未计为通过，无本次新增失败。隔离重放首轮仅查入队，后续改核实际写回。沙箱硬链接、类型和日志问题保留在节点记录，取修正后同版输出。

[严格目录扫描](../../release-output/verifier-id-1221-check/Q/q2-layers2.txt)失败，首轮还遇 TypeScript API 不可用。[增量复核](../../release-output/verifier-id-1221-check/Q/q2-layers3.txt)通过。对照原包，同一路径原有 deriveExecutionContract 导入和两处调用，现新增一次相同契约摘要校验。该函数在旧、新版本均为既有契约派生辅助函数，未新增依赖边、独立服务调度或权限。保留跨目录既有风险，不据增量结果宣称严格扫描通过。

仅按 B1 对 D 原单重新核全量身份、封印、项目许可和实物，满足条件才发一次。响应不明只读查询，不代签、不补发，不操作其他项目。若候选或输入改变，重核受影响项。
