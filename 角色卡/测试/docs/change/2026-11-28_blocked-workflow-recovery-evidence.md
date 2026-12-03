# 原取证卡点恢复原生测试

2026-11-28 · BWR-T。基线补交终态由 `0045b667f3389cfef1b3300e9c79c76e12f9103e` 在空白隔离项目实际形成。生产候选 `3fa7f2c829d354e9a45152cc91000c1a6448b2db`，树 `599b3eb11c027dc12781b7d8a237c74266a36df2`。运行使用 Windows Electron、真实 Git、Dapr 和隔离 SQLite。既有实盘项目及 profile 由原运行现场保管。

## 隔离验证

测试入口为 `workflow-owned-v11-blocked-workflow-recovery`。旧应用实际受控执行四次 `node --test src/core/threshold.test.mjs`，保存四条独立成功回执。首份报告混入裸路径。原补交手写应用负责的 AC-14 候选提交证据，旧流程实际产生格式失败事实与 Dapr `blocked` 终态。历史 Dapr 原始行按 SHA-256 对比，业务事实按原键和值对比。

候选从同一测试项目的原业务实例选择正式恢复。测试实际拒绝陈旧阻塞地址、非当前主窗口来源、错项目和标准内容漂移。并发恢复返回同一个新 Dapr 执行地址，核对唯一 SQLite 恢复事实、原工单、候选和四条执行回执。正式补交前重启应用与 sidecar。取证角色收到原失败条目及四条原回执，在同一真实回合改正并重投，命令和业务文件写入均受约束。

## 冻结候选结果

完整原生用例 1/1 通过，`npm run typecheck` 通过。原生 TAP 的 SHA-256 为 `f59e13092a48ff25bb5f1fb267adf8b10de30215cc80627f560f854949f87cb1`。运行中追加了归档提交，生产和测试输入的前后摘要保持一致。24 个生产文件的摘要与冻结提交的 Windows 检出字节逐一核对。[完整 TAP](2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f-full.tap) · [运行输入与结果](2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f-full.json) · [生产文件复算](2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f-full.production-source.json)

| TAP 行 | 实际结果 |
| --- | --- |
| 1672 | 业务 ID `dw-2f5d0a03853c72a14995fda1873d00901e45` 的原 Dapr 执行在 entry 12 完成 `blocked`，原历史 561 行在恢复前后逐行 SHA-256 相同。|
| 1675 | 陈旧地址、非主窗口、错项目及篡改签发标准四次请求均拒绝。恢复前原事实与原历史保持一致。|
| 1678 | 并发请求登记一次，同业务 ID 获得唯一新 Dapr ID `dw-recovery-246974d7f6972b249affb81ae3c8c62cb5e09e9f`。同一 A11 尝试从 entry 13 继续。应用与 sidecar 重开后 Dapr PID 从 `26856` 变为 `11416`。|
| 1685、1711 | 原取证角色的真实补交回合 `dc10aa3c-1f15-4c78-8838-cabe31ff6c41` 两次拒绝格式错误，保留同回合唯一正确回交。A12b 工单 `dw-c10b0f1481b64c79eaf1cc28c5f2e49a` 正式接受，读取原四份成功回执及应用按实际 Git 候选生成的 AC-14 `781ddbf5f991e8813f8ec4bcf7589ed73c3b3c18`。|
| 1722 | 同实例完成实际合并 `19dc4fe34fb77e3b1deae1a0d586581461a958aa`，并确认送达 `delivery:162a176874b7c7f7c9019dce9c79851309b4fe0394c4bdfe89ea02cdf01bd78a`。隔离 SQLite 持久回执时间为 `2026-11-28T06:30:36.736Z`。|

隔离数据库只读复算得到四条原成功执行、一个恢复 Dapr ID 和一条持久送达回执。[SQLite 复算](2026-11-28_blocked-workflow-recovery-evidence/native-bwr-frozen-467f-full.receipts.json)
