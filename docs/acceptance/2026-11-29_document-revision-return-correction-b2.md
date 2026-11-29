# 正式修订退回并附纠正 · B2 独立验收

2026-11-29。ANS 独立验收。最终生产候选 `3bb2cc49931a643ab670bf241def3dbbac43ee1d`，树 `d2371e94cc8109f0095294f182099b003cd55a05`，基线 `29eebd1b1114072980253ed119fd78158f670879`。测试提交 `30478ad9e36237c9642396977d90641690497928`，树 `13f910aaba46f1577385a4635cd0dcf6c009994d`，只变原生夹具文件。 独立核对写集及 `git diff --check`。[B1](2026-11-29_document-revision-return-correction-b1.md) [客户确认](../communication/2026-11-29_document-revision-return-correction.md) [调度](../scheduling/2026-11-29_document-revision-return-correction-task-plan.md)

## 结论

待批修订退回、原质检单次纠正和原审批复用通过独立验收，代码具备合并条件。原肉鸽的 V4 已被正式批准并签发，待批退回不适用。原项目仍在 A11，要恢复第 36 条条件需另行授权正式 V5。尚未到 A12b、Git 合并或送达。

| 检查 | 结果 |
| --- | --- |
| C1 待批卡退回及旧审批失效 | 真实桌面应用入口在隔离环境退回第 6 条 AC-15，旧决定不能批准。 独立复跑核书面原因、决定摘要、已签标准、行序/编号、候选和原任务绑定，拒非现行主窗口、委托退回、错行与错候选。退回与停用旧批准地址在同一持久事务，旧候选及证据仍可查。 |
| C2 原角色只送一次 | 原待批稿只能退给原质检修订工单，模型调度使用独立稳定键，显式核旧回合结束与当前候选。原生在退回后和新候选后两轮重启 Dapr，进程 10736→30696→26992，仍只有一次同原工单 ACK。 正式提交拒绝迟到旧回合，纠正回合工具按真实能力拒命令、后台、Git 写入、写项目与派工。 |
| C3 从签发原件精确改一条 | 定向确认应用从已签发原件生成候选，只接受当前序号一个 `behaviorEdits` 和授权条款，保留其余字段、文档正文及范围，正常推进文档版本。核拒以退回整稿覆写、改其他行、换文件引用和错条款。最终提示已与实际标点校验一致。原行若需压缩，正式批准前仍需核自然语言语义，校验会保护条件、数值、引用及原授权的准确条款。 |
| C4 新审批及原回执 | 隔离纠正候选以现行正式审批批准并实际落盘，物理文件摘要为 `a746b07d49d18be56a16f593771d4ef04b16d2f6cc5f4979aa87570339eec5f1`。旧待批稿及审批卡历史可查，新旧候选摘要与卡地址不同。 原项目四条事实 126–129 身份与前置快照相同，执行事实总数仍为四。原项目从本次观察起的角色日志没有 `run_shell` 或 `start_background_task`。V4 签发后旧流程另有常规取证文件写入和派工，这些不属于纠正回合。 |
| C5 原项目状态 | 原肉鸽 `dw-addb9d624d5ac97dabb8e7fadde594322f7d` 的 V4 在 05:15:11.326 UTC 已有 `customer` 来源的 `approve`，事实 175–178，V4 文件及持久 SHA-256 均为 `0bb5d7309292a4769d3680eb564c4ed89346b50892111ec8d4b1b1900a4c89a5`。已签版本不符合「待批退回」资格，原件和审批历史照常保留。独立比对已签 V3/V4 的 41 项，V4 改了 19 项 `behavior` 和正文。正文提到取得回执后引用并补核，第 36 条结构化行为仍缺条件，并新增可通过替代核对的表述。此次未发起 V5。原实例仍在 A11 `implement` entry 14、attempt 2，最近取证阻塞事实 187。业务候选 `6cdb926e0a89031901d747c7db58dd067d0731c0`、主干 `9baa9f53dedf8d8a531be16a67840f9953c4ad93` 不变，A12b 未开始，合并及送达事实为零。 |

## 证据

- 独立定向 8/8，覆盖编排持久和既有委托复核、桌面授权回执及文本输入。随后生产只修正文案中的标点说明。最终版本整合复测 191/191，0 失败、0 跳过，双类型检查通过。较早 `c151` 的结构等整合复测 161/161。[编排](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/编排/durable-workflow/workflow-owned-dispatch.test.ts>) [桌面](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/桌面应用/durable-path-a.test.ts>) [审批交互](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/test/桌面UI/decision-dialog.test.ts>)
- 最终 Windows Electron/Dapr/SQLite/Git 隔离原生 1/1，0 失败、0 跳过。真实桌面应用决定入口和持久化作用均执行，模型使用受控夹具，未进行真实 BrowserWindow 点击。17 个受核生产、YAML 与夹具文件运行前后哈希一致，15 个生产与定义文件匹配 `3bb2cc49`，其余两份夹具匹配同分支测试提交 `30478ad9` 的冻结字节，主夹具 SHA-256 `42d209763c0d12dfa6769d62cd7534a8a46722b7b69574be9fa534e7a4005f3a`。第 1682–1687 行验证危险工具没有执行，第 1693 行核精确候选，第 1703 行核旧批准地址退役、唯一新 ACK、重开及新审批。TAP SHA-256 `6cc979ddf6ab5dedd64ef1a46bda777859ffa95762bc4d8b49e74ed5dd6c5756`，元数据 SHA-256 `527cf07a9239441296e0c1026e3a7e0e96a7a92affe1dcc29a1802a1a53ac999`。[最终原生日志](<C:/Users/51054/AppData/Local/Temp/ans-drc-t-lNb5FJ/native-drc-return-correction.tap>) [运行元数据](<C:/Users/51054/AppData/Local/Temp/ans-drc-t-lNb5FJ/native-drc-return-correction.json>)
- 原项目 05:15:39 UTC 只读快照 SHA-256 `4c1faaed4ce290a171c76968425a6db3016c8b3bbda813f79a2ed4c80c4df2d3`。独立只读复算 V4 物理文件、候选库及原批准来源，05:31:20.261 UTC 的最后一次只读核对仍以事实 187 为末条，四份原回执保持一致，送达单和应用 ACK 均为 0。 [原项目快照](<C:/Users/51054/.codex/worktrees/a6-multiple-questions/ans-studio-durable/release-output/collector-handback/document-revision-return-before.json>) [先前候选范围](2026-11-29_a11-formal-report-recovery-b2.md)
