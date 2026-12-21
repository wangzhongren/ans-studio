# 编号纠正与 D 组续验节点交接

基线 1fe3ffa5。已核[沟通](../communication/2026-12-21-verifier-id.md)指派及实施指令、[P1.0](../planning/2026-12-21-verifier-id.md) 32886D4C0BC2、[指派](2026-12-21-verifier-id.md) 3AA18B3DD5A6、[B1](../acceptance/2026-12-21-verifier-id-b1.md) 7DC3D4FD9198。检查 role-card、boundary.md、boundary.yaml 摘要及第 1 节。桌面窗口 06E1C8B44086、37B6535EEB0B、F0B44A5B2AA3，治理日志 61860BDE204C，仅补三项用途。测试 452CEE435B7F、9A2EBA3FC842、3C8F7E0E34D4。装配 DA6B1365F533、9FDD595795A1、932965E88FFB。task_ops preflight-role 只读实查 .ans/project.json 缺失，沿用本项目既有人工核卡，不虚构任务或授权。

按指派表分节点排他预留和验收，工作集初始无重叠变更。V 先提供服务交接给 H、Q，F 自测编号反馈。H 独占桌面角色文档。Q 仅 D 单只读与隔离测试，W 独立输出。各节点以本轮 release-output/verifier-id-1221-check/ 下对应字母存脱敏证据，保留所有失败记录。未独立验收前禁止切换、正式决定及写入原项目。

## V 与 H、Q 接口

V 交接 DirectDeliveryService.verifierIdRetry(value, job) 判断资格，原 mcpChoices 与 decide(..., jointPublication=progressOf(job)!.seal) 走原渠道。job.verifierIdRetry 可选，DirectVerifierIdRetry 与 DirectVerifierReadRetry 同形，version 1，previous 为刚失败完整进度，deadline 由 H 在 claim 赋值，旧 verifierReadRetry 及 deadline 不变。decision.verifierIdRetry 绑定 jobId、seal。DirectDeliveryService.verifierIdHistory(value, job) 核已记账历史链，供 H 在排队、启动、重放校验。两旧记录与对应决定必须全部保留。实际以 V 交付后源码和 B1 为准。

V 补充 job.verifierIdRetry 含 historyDigest，由 Service 生成，覆盖签发任务、旧失败、迁移、读取续验、决定、封存与 turnId，不含新 deadline。verifierIdHistory 可在 claim 前后使用，未起动 attempt 同旧且无新期限，起动后增加 1 且有新期限。H 用 replayReadAttempt 核旧 exchange.content 与实物 message 的 entries、hits、text 非空性，服务核 exchange、call、page 匹配、封印和计数。

## F 编号建议

[证据清单](../../release-output/verifier-id-1221-check/F/manifest.json) F3B5BA1AF093。四个实物已比对，session-evidence.ts 685E5265CBED、session.ts 69662ACC9FBE、session.json 9F5F79B3E4FE、acceptance-dispatch.test.ts A36E1B27312E。原拒绝原因、停卡与重放保留，最多 8 个条目，文件名最多 48 Unicode 码点，回执最多展示 8 个关联项。大目录实测 1447 字节，临界回退 49152 字节。首次硬链接 EPERM，换隔离环境后通过。首次类型测试 TS2322，补编号断言后通过。自测 25/25、类型及差异检查通过。H 接力。

## V 资格与报告

[证据清单](../../release-output/verifier-id-1221-check/V/manifest.json) C9B86C1BFA33。四份已比对，模型 3786494725CD、服务 F38F8C4437DB、报告 F3D163F9F514、acceptance-evidence.test.ts B19E0D18561A。服务对旧编号错误、资格、封印、决定前缀及错误链做反例，原字段和本次恢复分开保留。首次沙箱临时硬链接 EPERM 导致 51 项未过，原命令沙箱外复测 89/89。类型、差异检查均过。Q 已接力。

## 生产源码冻结

上次实机 D 原工单唯一行和候选、副本、回执、基线、绑定均已由 Q 核实，[Q0](../../release-output/verifier-id-1221-check/Q/q0-readonly.json) DB9C147635B7。八文件以 1fe3ffa5 为基线，按正斜线相对路径 Ordinal 升序，每行大写 SHA-256、两空格、路径、LF，UTF-8 聚合摘要 66CEF7D11CC8DCABC05CBCC971FF418B79736F9AD8A65DBABD3D149673D694E1 。

~~~~
685E5265CBED92B60BBBB8198023663A8076A16A992EFF101569266DFA63EE66  app/desktop/direct-delivery-session-evidence.ts
60DFB66DFE82B281D8DBEDDB83B0176EDAA078BA3ABD16F786F132C200BCC3A7  app/desktop/direct-delivery-session-recovery.ts
9F5F79B3E4FEDB592D9595EB7B5C9B43ABBD62787C4D87F1F72A3C087DAC9874  app/desktop/direct-delivery-session.json
69662ACC9FBE9189D9899912C6B85CC22CDBE44D9877F50874C9980DC1D245FC  app/desktop/direct-delivery-session.ts
B8190B8E82E7065CD52F0D46AE8F8915F8343C34B467F094676EB8E4CB3160A0  app/desktop/direct-delivery.ts
3786494725CD025FC8208B4144F2028834276E167330D2438B7DA028EDDC12D8  src/model/direct-delivery.ts
F3D163F9F514574EA02D7925FA45DAFDD9403B71B5D66191A0DA2F2616078EFC  src/service/direct-delivery/job-state.ts
F38F8C4437DBA6F700A86ABE2A3FDBD9DA339123A1A787AE20F7C052F7FFF361  src/service/direct-delivery/public.ts
~~~~

## H 主机与重启

[证据清单](../../release-output/verifier-id-1221-check/H/manifest.json) AC585C06F476。主机与恢复源码见冻结表，direct-delivery.test.ts 223FDE0DEACE。临时两项样本覆盖入队、启动及保存进度重启，并发、拒绝、模拟决定和发布前校验。初测受沙盒限制，诊断类型修正，首份联测日志脱敏失败仅留退出码，重新执行保存日志。主机和重启两套 71/71，主类型、差异检查通过。未用正式模型，未在本节点写回游戏。

## Q 源码重放

[隔离重放](../../release-output/verifier-id-1221-check/Q/q1-source2.txt)在核原单封印后仅映射临时隔离副本。入队重启及领取后重启均 4→5，19 项、模拟审批、回执和两文件符合预期。另模拟连续 4 次编号错误停卡，19 项待验，未见再次重试入口。首测误把入队当完成，已修正为核实实际送达。原项目、MCP 和正式审批未参与。

## Q 回归

[基线对照](../../release-output/verifier-id-1221-check/Q/comparison.json) 8051D1264C34，824 件中产品 8 份、测试 6 份变化。Q 测试客户端 636FFE58D030、重放 DB918A874DB2、测试 32CA887CB15E 已核。双端类型和差异检查通过。T3 1357 过、4 败、2 跳，三端 643 过、Pi 软链接 EPERM 2 败、2 跳，Electron 11 过、workbench-read 1 败。7 个失败与旧基线文件、行号、标题、规范化错误一致。会话 58 过、2 跳，UI 457 过、8 跳。见[套件记录](../../release-output/verifier-id-1221-check/Q/summary.json)。

首次分层检查的 TypeScript API 不可用。额外严格目录扫描命中 direct-delivery/public.ts 既有同层契约辅助函数导入 ../durable-workflow/execution-contract.ts，原两处资格核验已用，本次同契约再复用一次。未新引入依赖，保留[严格检查](../../release-output/verifier-id-1221-check/Q/q2-layers2.txt)失败记录，[层级与增量复核](../../release-output/verifier-id-1221-check/Q/q2-layers3.txt)通过，不声称全仓全绿。

## W1 打包和 Q2 同包复演

[装配报告](../../release-output/verifier-id-1221-check/W/report.md) 7D4224DD7A03，[清单](../../release-output/verifier-id-1221-check/W/evidence-sha256.csv) A8BBA2BFF2E1 共 68 项逐件核对。首次构建 DNS 失败，宿主原配置本地 Electron 重新构建。原始包仍漏依赖，按同一锁定版本本机补齐。357 个依赖包与上轮相同。工作树清单 E490A31DF109，2.4.0 Windows 解包版 release-output/verifier-id-1221-win/win-unpacked 清单 D3CE8B47BB60，直交主机 B8190B8E82E7。相对 1955AA4BD80D 仅上述 8 件不同，8 件均确认实际加载。隔离 GUI 19 项、三端合成、脱离父级依赖、离线 npm 等通过，冒烟后清单一致。未经此补齐的原始包不得交接。

[测试清单](../../release-output/verifier-id-1221-check/Q/manifest.json) 33A283EC9299，[汇总](../../release-output/verifier-id-1221-check/Q/summary.json) 6FDA5FD55F9D，[包内复演](../../release-output/verifier-id-1221-check/Q/q2-package1.txt) DB1974AA7725。核同包 17407 文件、2585 目录，Node 24.21.0 载入 397 个文件。Q 以控制模型和模拟批准验证 D 原证据与隔离副本，排队重启、领取重启两组均尝试 4→5、仅一次接受并发决定、19 项通过、有报告审批和写回回执，两文件一致。第三组连续 4 错后 19 项待验，不再允许续验。此阶段未操作正式实例，交独立复核，待沟通放行。
