# 直交模型恢复与原卡接管

依据[客户确认](../../../../docs/communication/2026-12-26-delegation-recovery.md)、[方案 P1.0](../../../../docs/planning/2026-12-26-delegation-recovery.md)、[分工 T1.0](../../../../docs/scheduling/2026-12-26-delegation-recovery.md)和[B1](../../../../docs/acceptance/2026-12-26-delegation-recovery-b1.md)。桌面窗口 H 负责主机、决定及审计，S 负责角色侧传递与终态。沿原 Pipeline 入口，上游授权和写回链保持原条件。

## 如何继续旧卡

旧卡持久化的选项不含 retry。主机重放原件、回执和历史，服务重核资格。正常驱动只在无在途、冲突、写入疑点及决定的旧 model-error 卡上重新征求一次决定。开始前把代次、来源和依据摘要写入 delegationAudit。明确重试使用同一核验结果预留，再次请规划判断。重启不自动消费遗留预留。

确认模型失败或格式纠正耗尽、无未决效果，才允许就核验后的推荐项与 MCP 白名单交集接管。状态查询只读，原件异步核验完成后再次查询才会显示 retry。摘要含许可代次、依赖、开关版本、失败代次及决定依据。提交时重算，事务内复核，沿原链封存首试和入队。手动选择权保留。服务不接受命令代批、缺证放行或验收代签。

## 如何查故障

modelFailures 只保留每项作业或卡最近一次失败的受限字段。故障记录、视图、MCP、诊断共用闭集枚举和受限数值。历史无具体原因时如实说明。存储故障提示核账，在途决定无确认时不得重放。回退先停派，保留决定和封存作业，隔离旧版不能识别的记录。

## 证据和范围

根据[B2 退回项](../../../../docs/acceptance/2026-12-26-delegation-recovery-b2.md)，H 三轮在清理前同步保存受限故障，复用同一个 callId。S 的 recoveryForTurn 三个分支均透传回调。关闭时只可更新已存且仍属本次的记录，核对项目、权限、委托代次或作业租约。撤权、非法字段或迟到响应不补写。取消记录不触发自动重放，未停稳不给接管依据。

Windows、Node 24.22.1，使用临时 SQLite、受控角色回调和本地 MCP 状态投影。[六项对照](../../../../release-output/delegation-recovery-1226-check/H/F1-observation-2.log)覆盖规划作业及代决策，分别触发关停、宿主期限及运行时期限。每例先从独立连接读到 busy、HTTP 500、一次请求、不可重发，重启后仍为原号、原时间和实际停因。注入已失效的项目选择、额外敏感字段及迟到 503 成功记录，确认未覆盖，决定数均为零。[合并定向](../../../../release-output/delegation-recovery-1226-check/H/F1-host-3.log)含上述六项，共 28 项通过。[类型检查](../../../../release-output/delegation-recovery-1226-check/H/F1-type-2.log)退出 0。[增量清单](../../../../release-output/delegation-recovery-1226-check/H/candidate-3-delta.sha256)仅列 H 本轮文件。未连接真实 MCP、模型或原单，跨端联测另交 Q。

合入 S 和 R 后，H 二轮[类型检查](../../../../release-output/delegation-recovery-1226-check/H/type5.log)通过，[定向 22 项](../../../../release-output/delegation-recovery-1226-check/H/handoff3.log)全部通过。专项分支截止在规划总期限前 200 秒，整合沿用总期限。部分模型输出禁止重发。使用隔离夹具对照有无停稳证明，确认带有同一调用结束证明时允许 MCP 明选续验，未提供、删除或者改换调用号时均阻断。二轮文件见[清单](../../../../release-output/delegation-recovery-1226-check/H/sources-2.sha256)。下列初轮结果仅供对照。

H 在 Windows、Node 24.22.1、临时 SQLite 和模拟角色上验证。用单组旧卡覆盖本人决定、自动恢复、显式重试和 MCP 四路，核 HTTP 429、7 次请求、旧摘要失效、双击、首试封存、同作业二试和重启读回。详见[主机回归](../../../../release-output/delegation-recovery-1226-check/H/direct2.log)和[接口定向](../../../../release-output/delegation-recovery-1226-check/H/interface2.log)。首次长临时路径创建角色卡硬链接报 EPERM，改用系统临时夹具。H 阶段[类型检查](../../../../release-output/delegation-recovery-1226-check/H/type4.log)尚缺 S 的两个声明。合并后重跑类型、三端与全量回归，由统筹核当前证据。原型两笔历史作业、三笔 missing、29 查 1 交由 Q 单独复现。H 未操作真实工单、打包或部署，未作独立验收。
