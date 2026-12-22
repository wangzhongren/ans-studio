# 反复补查与原卡续验 · 节点交接

[沟通授权](../communication/2026-12-22-review-ack.md)已核，[P1.2](../planning/2026-12-22-review-ack.md) 8F1DF9F5719E、[T1.1](2026-12-22-review-ack.md) 74739A724E10、[B1](../acceptance/2026-12-22-review-ack-b1.md) 67F656BDBB25。Windows Node v24.22.1，94a552ab 保留上轮源码与测试 52 件现状，旧包、旧证据及真实环境均不动。无已固定的 .ans/project.json，按[工程法案](../../角色卡/项目管理/docs/project-rules.md)第一节第 4 条独立上下文、逐角色核对预留，不创建配置或机器日志。证据根为 release-output/review-ack-1222-check。

M 只读技术复核。按 T1.1 分行排他，首批预留 R，桌面窗口待人事核验后预留 V 和 L。仅接单授权对应节点，最多两路，后续按依赖滚动交接。不得操作原工单、正式服务、旧包、客户凭据或发送决定。

22 角色第 1 节与 YAML 核对指派中 46 个源码及测试路径，覆盖一致且唯一。人事同步后三件用途归桌面窗口，边界 1013DAAD9A1A，YAML EE5C9BB5FFF9，角色卡 6093EE7233AE。M 只读复核建议沿用分组外层、Pipeline 透传和报告，签收规则须另加版本标志，未见需扩权的架构阻断。R、V/L 分别接手，V/L 同一上下文预留，桌面文档仅 H 写。

## 属主协议交接

- R → 各端。VerifierBoundSessionBinding 追加 ackRule?:1，外层 version:3、rule:3 不变。options.verifierReview.ackRule === 1 判新。适配器 review.reject(turnId,callId,name,code,args?:unknown) 仍返 boolean，新协议传真实原参，去掉私有字段。review.rejectionMessage?.(turnId,callId) ?? VERIFIER_REVIEW_REJECTION_MESSAGE 获取反馈。明确身份或回显错配调 review.conflict?.(turnId,callId?)，缺回显或断流不报明确冲突。原生收轮未到不得合成成功收轮。
- R → S。phase rejected 细分 waiting-delivery，带 waitingFor:{requestId,callId} 双号锁唯一已答待签只读查询，argumentDigest 为原工具名及原参规范 SHA256，消息 VERIFIER_REVIEW_WAIT_MESSAGE。仅此码且关联核实才保留在途。已拒同号同参重放只回原拒绝，不再发事件。delivery-conflict 明确错配停，missing-delivery 含 waitingFor，在清轮前发一次，不计费。须核实本轮无提交且旧会话隔离成功再作废。
- V/L → S。job、progress、组 binding 新规则 ackRule?:1。组 binding 跨会话不变，当前尝试 Turn 和 pack 必有 sessionId:string。每笔 Call.bytes:number 实际输入，waitingFor?:{requestId:string,callId:string} 与 argumentDigest 按 waiting-delivery 事件原样记。首笔查询 deliveredAfter?:number 须在签收时记 state.calls.length，无后笔可省。重放按序先记后笔拒绝再签收计进展。未签收作废须同时有 Call.voided:true 与 Turn.isolated:true，先落账后新会话重发。沿用按组独立封印。安全重试和原卡第二次均继承 packages、budgets，turns/calls 仅当次，原卡看 job.verifierReviewRetry?.ack。
- V/L → H。DirectDeliveryService.verifierAckCandidate(value,job):boolean 预检，DirectReviewOffer 新分支 {label,ack:{ackRule:1,seal:原聚合seal,authorizationDigest:同迁移授权摘要}}。仍用 retry，jointPublication=原聚合seal，decision.verifierReviewRetry.{jobId,seal,ackDigest}，job.verifierReviewRetry.{previous,approvalId,ack:{ackRule:1,seal,authorizationDigest}}。命中后同作业 job.ackRule=1，首次 aggregate/teams 原封存不改，第二次新签。新开自动绑定验收作业启用，旧在途缺省。
- V/L 补充。Turn 有 followup 时须存 followupBytes 为 copy.reviewNext 实际字节。Call.bytes 必填，空 blocked 允许 0。
- S/F → H。原签名 runReviewTeams、verifyReview、replayBindingConflict。原卡先 verifierAckCandidate 和 #check 原源两次，再 verifyReview(value,target,evidence,fingerprint) 重放目标首次，成功返回 undefined，seal 取 reviewOf(target)!.seal。认领后 verifyReview 跨次重放。runDirectRole 消费 missing-delivery，确认关闭后调 verifierReview.isolated?.()。自注入 runRole 须在实际隔离后显式调用。

## 开发证据

- R [自测](../../release-output/review-ack-1222-check/R/02-tests.txt) 39/39，节点类型及差异通过。[清单](../../release-output/review-ack-1222-check/R/04-candidate.sha256) 709C66FEE249。初次全仓型检遇 V 实施中的 3 处引用，组合后复测。
- V/L [定向](../../release-output/review-ack-1222-check/L/target-second.txt) 7BAD90CA54D1，3/3。新建自动绑定作业 UUIDv7 携 ackRule:1，原 UUIDv8 迁移作业仅凭 verifierReviewRetry.ack 进入第二次。核累计 34,904 字节、六次隔离作废和反例。[兼容对照](../../release-output/review-ack-1222-check/V/compatibility.txt) 99A1858C39A4，2 过 1 败。旧夹具为新作业构造旧组账被拒，已交沟通。保留断言和真实旧账验证。
- S/F 和 A3 按 T1.1 独立预留。后续 H 收口主机与文档，A1、A2 各核对应传输，P、Q、W 顺序由实际依赖及槽位决定。

## T1.1 增量 1 · 仅两件测试夹具

待确认，仅增两件测试写集。旧夹具为新建作业手造旧版分组记录，首件已复现拒绝，第二件静态核实同样构造。原有断言全部保留。仅新作业正例按作业标识补组账及绑定的 ackRule 和空 turns、calls 后封印，旧样本保留为新旧混版拒绝反例，真实旧版仍按旧规则测。

|节点|唯一测试路径|授权增量|
|---|---|---|
|V 桌面窗口|`test/桌面应用/acceptance-evidence.test.ts`|需追加用途。既有单文件用途限定 AcceptanceFact 等。仅增“查询失联后继续验收方案 P1.2 的分组签收证据自洽测试夹具与混版拒绝反例”。|
|P 编排|`test/编排/direct-delivery-midrun.test.ts`|仅增任务写集，原编排层契约测试及夹具权限已覆盖，无需改用途。|

不改生产代码和业务规则。客户确认并由人事同步首件用途后，分交原属主复测，保留首次失败证据。

## 增量确认后

11:33 沟通记录已确认上述增量，确认时文档 E6A9983CABD1。人事仅补首件用途，桌面窗口边界 BDEC2751F310、YAML 3DCE07830F0B、角色卡 860C6BFF2472。V、P 各自接手原件按增量复测。H 和 A2 已按 T1.1 独占各自行，H 统一桌面文档。

- A3 [适配器](../../release-output/review-ack-1222-check/A3/08-suite.txt) 4FA460ED929B，155/155，含随包 SDK、真实工具与桌面 reviewSession，材料和持久化受控。SDK 提示 allowedTools 跳过 canUseTool。已核 session.ts 第 886 行 PreToolUse 独立查原轮次、工具输入和 SDK 来源，第 775 行核一次性上下文，lifecycle.ts 核原文回显及下一次完整响应。错误内容、错号、中断、未收轮反测通过。节点清单 1ED4E878FA25。
- S/F [会话](../../release-output/review-ack-1222-check/S/tests.txt) 65/65、[材料](../../release-output/review-ack-1222-check/F/tests.txt) 31/31，清单 6C8A4FD7474F。新旧样本各三项结算，累计 249,076、292,037 字节，均超 96 KiB 后补查继续。合成首次为 42,931 字节，34,904 字节另见 V/L。六次补查有新进展继续，连续四次无进展停组。
- A2 [双传输定向](../../release-output/review-ack-1222-check/A2/04-ack.txt) 34/34。首次夹具漏登记 onTurnStarted，补齐后通过。RPC 与 Chat 各 10 个场景，走真实运行时工具与桌面会话，Chat 以缺少正文的结束答复模拟未确认，回执错配从核心注入。类型与差异检查通过，清单 4BF1C4204649。
- H [主机](../../release-output/review-ack-1222-check/H/03-full.txt) DD31088374F1，61/61，[定向](../../release-output/review-ack-1222-check/H/01-target.txt) 2/2，类型通过。临时旧目标仅在首次认领前还原 UUIDv8。三次历史、换授权、并发及重启写回走真实主机，样本 2,692→7,866 字节。清单 71A5BB337AB2。
- A1 与 Q 分别独占 T1.1 的 Pi 和测试行。Q 先准备独立临时项目，待测试增量及全部适配器定稿后取最终组合证据。
- A1 [七套](../../release-output/review-ack-1222-check/A1/03-suite.txt) 7FA4FF6768A0，92/92，Pi SDK 与核心工具及桌面会话，模型、材料和存储受控。严格类型与差异通过。清单 29F4008AD88E，源码 F8BADF99CEB0。
- V [增量复测](../../release-output/review-ack-1222-check/V/compatibility-increment1.txt) 6E6FC3E22597，3/3。P 保留[首次失败](../../release-output/review-ack-1222-check/P/01-baseline.txt)，[定向](../../release-output/review-ack-1222-check/P/02-target.txt)新旧 2/2，测试 A90ECC1EA236。两件均只补相同场景的绑定、空账和混版反例。

## 组合与装配交接

Q [产品 632 件](../../release-output/review-ack-1222-check/Q/product.sha256) CB3A59C0C3B0，双端类型和构建通过，隔离重建 4 件与现行渲染产物一致。W 仅在新路径装配，由沟通确认可只读复制 review-team-1222-win，按新清单更新并独立核验。禁止触碰正式运行目录。

Q [ack2](../../release-output/review-ack-1222-check/Q/ack2.txt) 的资格失败为夹具向 verifierBindingCandidate 传两次读取的对象，原校验要求 job 属于同一个 value.jobs。改为同份快照。保留旧版 UUIDv8，原首次 binding 无 ackRule，list 已签，search 有结果未签，决定入队后才切换规则。[ack3](../../release-output/review-ack-1222-check/Q/ack3.txt) 9D7E2ADA8F4D，客户与委托各 27/27，临时材料的旧源和新关联分别记账，关联作业 4,951→262,473 字节，六次作废，核两份文件读回。不等同正式实绩。

P 三套 32/32、定向类型通过，清单 38D47E0CEDB6。W 仅按既定 T1.1 行和 Q 产品清单装配。Q 组合前核对旧预检与新夹具差异，[最终输入](../../release-output/review-ack-1222-check/Q/combo-start.sha256) 04175AEB16E7。统筹逐件复算 src/app 632/632、变更与测试 56/56 相符。Q 首次三端出现旧 Claude echo-edited 受控 HTTP ECONNRESET，[复测](../../release-output/review-ack-1222-check/Q/adapters-repeat.txt) 356 过 1 跳 0 败。旧联合并行夹具顺序期望另见[预检](../../release-output/review-ack-1222-check/Q/pre-four.txt)。

## T3 交验材料

Q [更新后两套夹具](../../release-output/review-ack-1222-check/Q/pv.txt) 87/87，三个适配器和工具[终轮](../../release-output/review-ack-1222-check/Q/adapters-final.txt) 356 过 1 跳，[UI 及相关契约](../../release-output/review-ack-1222-check/Q/ui-final.txt) 639 过 11 跳。套件有重合，各自计数。[交接核对](../../release-output/review-ack-1222-check/Q/handoff.txt) 56 件及 4 件渲染产物无漂移，[分层](../../release-output/review-ack-1222-check/Q/layers.txt)、差异和两端类型通过。

W [新副本](../../release-output/review-ack-1222-win/win-unpacked/) 2.4.0，主机 730D39945A55。统筹复算[二十件装配输入](../../release-output/review-ack-1222-check/W/inputs.json)，源、清单与实包 20/20 匹配。完整[装配清单](../../release-output/review-ack-1222-check/W/candidate.json)和[隔离启动后](../../release-output/review-ack-1222-check/W/post-smoke.json)均为 A4D769CB8BACEF056079E960573DC79889029AEC88F9DCFC313482014E8EF9CF，17,412 件。隔离 GUI 检查 19/19。

- [Q 56 件候选](../../release-output/review-ack-1222-check/Q/candidate.sha256) 04175AEB16E7，与终轮开始完全一致。统筹再次核对 56/56 和产品 632/632。[完整树](../../release-output/review-ack-1222-check/Q/tree-final.txt) 243AC92E4D3C，1,480 件。[回归汇总](../../release-output/review-ack-1222-check/Q/summary.txt) 4E02E0E02651，含命令、步骤和前版对照，具体运行记录见同目录各套件 .cmd.txt、.txt 和 .exit。
- [Q 新增](../../release-output/review-ack-1222-check/Q/ack.txt) B07F4D6469E6，11/11。新作业 257,476 字节，两个原卡样本均已判 27 项，客户和委托各核一次。明确冲突停在第二次尝试，未写回，无第三次。[固定字节样本](../../release-output/review-ack-1222-check/Q/l.txt) 3/3。[原四套](../../release-output/review-ack-1222-check/Q/four.txt) F5344D8F7836，23/23。原并发负载下断言首个返回组为 entry 而实际为 chain，本次按测试文件顺序复测，原组内及组间并发和断言未变，真实并行区间见汇总。
- [桌面回归](../../release-output/review-ack-1222-check/Q/desk.txt) A82B63C19E77，1,393 项中 1,387 过、2 跳、4 败。创世授权、ShellGate、demo 停止、preload 的位置、标签、错误、actual 和 expected 与[上版](../../release-output/review-team-1222-check/Q/desk.txt)均相同，保留失败，跳过未计入通过。
- [W 报告](../../release-output/review-ack-1222-check/W/report.md) 39A5F6590B23。20/20 实包加载、签收和依赖探针通过，Codex 临时目录 PATH 别名告警，版本查询成功。旧副本 969F519E362F 前后未变。

以本节点、Q 候选和 W 装配清单交沟通转独立 B2，原单资格与正式送达待实机核实。开发、测试和装配均未切换正式环境或操作真实项目。
