# 专项规划与分组验收联调

根据[已确认范围](../../../../docs/scheduling/2026-12-22-review-team.md) Q 行和[B1](../../../../docs/acceptance/2026-12-22-review-team-b1.md)开展 T3 变更验证，提案先行，隔离复测见下文。

用户从[桌面直交](../../../桌面窗口/docs/feature/direct-role-capabilities.md)发起需求、重订契约或处理验收问题卡。过去只进一个验收会话。现需核对复杂规划能并行征求意见并定一份契约，冻结后独立审查各组，返工保留有效结论。旧单仍按原协议，特定两次停卡经明确决定方可关联一次新作业。

- [旧回放](../../../../test/测试/evidence-review-replay.mjs)和[进展样本](../../../../test/测试/review-progress-replay.mjs)在隔离账本固定旧单身份，保留原工具、签收、预算、撤权与实物断言。
- [专项和分组](../../../../test/测试/review-team.test.ts)从 [DesktopDirectDelivery](../../../../app/desktop/direct-delivery.ts) 进入，检查规划失败和迟到、跨模块调用证据、分组乱序与混合返工、复用、报告顺序和交付门。
- [原卡续验](../../../../test/测试/review-binding.test.ts)构造 27 项旧单并重放两次停因，核并发决定、授权变化、重新签收、唯一作业及写回。

仅用临时项目和受控角色，不改产品、他组测试、审批链及原单。记录命令、环境、摘要、失败及复测至 [Q 证据](../../../../release-output/review-team-1222-check/Q/)。真实模型人数、实包及正式送达另验。

## 第一阶段记录

Windows NT 10.0.26300.0，Node v24.22.1，94a552ab 上的开发中工作树，[阶段清单](../../../../release-output/review-team-1222-check/Q/phase1.sha256) D30BF22CFDA9 为本阶段结束时快照。日志同目录同名 .cmd.txt 和 .exit 为命令和退出码。全部使用模拟模型，真实临时目录、账本、Worker 命令与文件。受影响项须待修复后复测。

- [旧样本](../../../../release-output/review-team-1222-check/Q/legacy2.txt) 15/15。legacy1 两项失败，预置旧单还需从原入口预留两项目共享契约。补预留后通过。
- [专项](../../../../release-output/review-team-1222-check/Q/plans1.txt) 5/5。只加速专项截止信号，保留主规划期限。撤权、端口失效及关闭主机后，迟到建议均未写回。简单规划和问答各一轮，重订两专项后只出一份提案，保留原约时恢复原审批。
- [返工](../../../../release-output/review-team-1222-check/Q/mixed2.txt) 双专项和双验收组各计划 2、到场 2、峰值 2。team1 的 AC-4 描述被识别为行为测试，改为明确检查入口引用。命令首败后两项缺证、一项缺陷，返工和补证后重验一组，另一组复用 AC-4 原结论和证据，零新会话。核对审批前文件不存在、审批后回执与文件一致。
- [续验](../../../../release-output/review-team-1222-check/Q/binding3.txt) 先前 binding1、binding2 分别误将一次会话轮换计为多一人、漏计先前回复字节。改为核对同作业同一组内 27 轮与两个会话、首会话达到 96 KiB 时换会话。双停卡 0/27，模拟首项累计 5352、9954 字节，保留原值。并发两次仅一次成功，旧引用、篡改、在途、撤权被拒，重启换授权禁写。原授权恢复后核 27/27 和实物。计划 1、到场 1、峰值 1。68,410 字节另见 L 定值测试，原单仍待实测。
- [联合失败](../../../../release-output/review-team-1222-check/Q/team1.txt) 消费项目的两组同时复核来源，主机 verifySource 的全局重入保护误拒并发读取，已交 H。[桌面回归](../../../../release-output/review-team-1222-check/Q/desktop.txt) 1365 过、15 败、2 跳过。11 项编排旧夹具未适配分组，已交 P。4 项与[前版](../../../../release-output/review-progress-1221-check/Q/t3.txt)同名同行。[分层差异](../../../../release-output/review-team-1222-check/Q/layers1.txt) 未发现新增违反规则的静态导入。

## 组合复测

同平台与基线。已使用 H 修订后的主机 A1EF60BF15FF、P 新旧两版夹具、A1 至 A3 和 U 当前源码。[候选](../../../../release-output/review-team-1222-check/Q/candidate.sha256) D936A45B9920 与组合开始同为 52 件，含前轮修改与未跟踪文件。[全树](../../../../release-output/review-team-1222-check/Q/tree-final.txt) 44EC442AA374 单列 Git 管理和未忽略的 src、app、test 共 1478 件，与组合运行期间的第一次全树采样一致。[交接核对](../../../../release-output/review-team-1222-check/Q/handoff.txt) 已核三端，S 先前清单中 3 件依赖与最终版本不同，已按 V 和 P 当前文件重跑相关用例。U [构建](../../../../release-output/review-team-1222-check/U/build.txt)成功，保留分块警告，[dist](../../../../release-output/review-team-1222-check/U/dist.sha256) A8976F632891 单列 4 件均匹配。

以下证据由 Q 在独立配置、临时目录和临时账本采集。模型响应由夹具、回环 HTTP 或受控传输提供。使用实际 Worker 流程、临时脚本执行、主机审批和文件读回。[汇总](../../../../release-output/review-team-1222-check/Q/summary.txt) DEBE93D9ACF5 包含命令与原始日志摘要、失败对照、人员时段和模拟交付回执摘要。各套有重复覆盖，分开计数。

|组合检查|结果|
|---|---|
|[四套 Q](../../../../release-output/review-team-1222-check/Q/four.txt) DB11E8C4CED3|23/23 通过，联合项目并发回归已过|
|[桌面及编排直交、运行时](../../../../release-output/review-team-1222-check/Q/desk.txt) 4CD61251B377|1377 通过，4 失败，2 项在线安装跳过，退出 1。编排原 11 项均已通过|
|[UI、共享契约、运行时和跨端会话](../../../../release-output/review-team-1222-check/Q/ui.txt) 4F99950753AE|590 通过，0 失败，8 项构建版界面自动化和 3 项未提供私有卡片数据的测试跳过|
|[三端适配器](../../../../release-output/review-team-1222-check/Q/adapters.txt) 9C6EF7CBED0B|312 通过，0 失败，Windows 跳过 1 项 POSIX 进程组清理。含 Pi 六套、Codex 三套和 Claude 全目录|
|[双语守卫](../../../../release-output/review-team-1222-check/Q/guard.txt)|24/24 通过，扫描 273，违规 0|
|[主工程](../../../../release-output/review-team-1222-check/Q/types.txt)、[渲染](../../../../release-output/review-team-1222-check/Q/renderer.txt)、[静态导入差异](../../../../release-output/review-team-1222-check/Q/layers.txt)、[差异格式](../../../../release-output/review-team-1222-check/Q/diff.txt)|均退出 0。列出既有导入偏差和换行符提示，未见新增越层|

四项桌面失败仍存在。与前版对比，位置、名称、错误及断言值一致。genesis-bootstrap:151 缺少运行时预备接口，operator-channel:299 无法开启预期会话，p0-halt-and-images:144 停止场景断言失败，shell-escalation:486 预加载桥断言失败。由独立验收判断影响。

### 对照 B1

|项目|受控实测与证据位置|
|---|---|
|P1、P2|four 第 39–57 行和 desk 第 665–670 行。专项输入同源、乱序整合、撤权与迟到、重启缺口、重订和问答。联合消费项目专项计划 2、到场 2、峰值 2，执行重叠 24 毫秒。超时用缩短的专项信号，未等满生产时限。|
|C1、C2|ui 第 601、995–997 行，desk 的 T1.0 B 和编排两版夹具。核 1–4 组、自测归属、重复漏项、首次补全、重订必填、中英文展示及保留六字段旧摘要。|
|G1、G2、G3|four 第 39–46 行，desk 第 1154–1177 行。联合消费项目验收计划 2、到场 2、峰值 2，重叠 2366 毫秒，核授权来源、实际模块调用、断言、输出和交付。普通返工两组重叠 294 毫秒，复验只到场一组。覆盖跨组材料和同号、签收、单组停办、安全重试、共用截止时间及 40/48/96 KiB 边界。旧 V3 的四次空转和新版分组停办分开测试。|
|A1、A2|adapters 的 Claude v3 native review transport、rule 3 chat 和 responses、Pi rule 3，以及 ui 第 496–510 行。核五工具、四种判断、签收、同批预交、上轮未见的无引用调用和组隔离。旧 V2、未分组 V3 仍各用原有协议。|
|D1|four 第 29–46 行，desk 第 1266–1292 行。受控委托与审批开关、修复建议、未批禁写、批准读回。原单开关状态未检查。|
|R1、R2|four 第 25–28 行及 desk 第 1301 行。模拟重放两版 V3，续验计划 1、到场 1、峰值 1，25 轮后切换会话再验 2 项，核原始封印、一次关联、授权漂移和回执。独立样本第二停点 9954 字节，另有 L 的 68410 字节服务夹具，无法以此证明真实原单字节或送达。|
|L1–L3|Q 未实测。装配与加载、在线模型、原卡身份和两次冻结材料、真实审批与正式交付均需另证。|
