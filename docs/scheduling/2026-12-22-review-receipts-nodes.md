# 回执复用与进展验收 · 节点交接

已核[客户授权](../communication/2026-12-22-review-receipts.md)、[方案 P1.1](../planning/2026-12-22-review-receipts.md) 32BA394FFD2E、[指派 T1.0](2026-12-22-review-receipts.md) 546CE61CDB36 和 [B1](../acceptance/2026-12-22-review-receipts-b1.md) EA386436702C。Windows Node v24.22.1，基线 94a552ab 保留上次 56 件工作树改动及历史。核 22 角色 Markdown 与 YAML，92 条源码测试路径唯一。项目无已固定 .ans/project.json，按[工程法案](../../角色卡/项目管理/docs/project-rules.md)第一节第 4 条独立上下文和逐角色核对预留，不伪造配置或机器记录。

M 只读复核。首批预留 R，人事核验后 V/L/B 承接桌面模型和服务，跨节点按已核协议交接。仅接单才授权 T1.0 同节点行及证据目录 `release-output/review-receipts-1222-check/<节点>/`。桌面文档仅 H 主笔。最多两路工作。W 允许只读复制前次 review-ack-1222-win，其他节点不触旧包。全程不触实机、原任务、真实 MCP 或凭据。

M 建议沿用 rule:3、ackRule:1，独立增加 receiptRule:1，由作业身份、组账、聚合和运行时核对。仅新标志解除固定总时限，独立组进展以落账为准。旧迁移链保持唯一，原卡按通用决定另关联新作业。未见架构阻断，属主分别核对。

## F、B、Q 交接原型

沟通只读反馈用于构造不同业务的隔离样本，不复制原单、不编码特例。对应[旧版实测](../acceptance/2026-12-22-review-ack-b2.md)和[等长原件对照](../communication/2026-12-22-review-receipts.md)。原 test/selftest.py:604 默认 full，147–160 登记 RULES_ASSERTIONS 和 entries 下 ("RulesAssertions","Frostlight.Tests.RulesAssertions")，212–213 循环生成 C# Main 中 int runN = type_name.Run()，478–492 写 SelfTestEntry.cs、compile_together 调 csc 合编，507 启进程。test/rules-owner/RulesAssertions.cs:26 Run → RunAc1DashDirection()，45–64 TestRunner.Case 传 id、source、输入、预期和 lambda，IVoyage v=NewBattle(11)，v.SubmitInput(DashCmd())，v.Step(0.05f)，比较并返回实值。1589 NewBattle → ServiceFactory.CreateVoyage(seed)。src/services/impl/RunRules.cs:132 Step、242–243 case Dash → this.TryStartDash()，765–790 实现。test/harness/TestHarness.cs:125–127 Case 调 Probe(expected,actual)，97 起 ordinal 比较。stdout [12] 通过 PASS，id=rules-ac1-dash-default-up，source=test/rules-owner/RulesAssertions.cs:44，input，expected 和 actual 各为 dxZero=True;dyNegative=True，testSha，sourceSha=b4f1c64b…，另核 13–15。调用行可与声明行不同。逐段真值反测，不以入口输出或文件列表代替证据。

H、V/L、S、Q 另见[原停单采样](../communication/2026-12-22-review-ack.md)。旧迁移源两次，关联作业首次单组缺签后，第二次承接 ackRule:1。已判三笔 missing 均签收收轮，第四包已签且仅只读未收轮，无未决调用，四项连续数均为零。期限到达后 47 毫秒记录 timeout。新旧材料集合不同须按作业重放。

沟通补充的原件结构用于 F 与 Q 分别验证。Python 的 src_files、test_files、entries 从 config 读，generate_entry_source 接收带 index、label、type_name 的列表。Main 的 lines.append("            int run" + str(index) + " = " + type_name + ".Run();")、非零置 rc=1、TestRunner.Finish()、return rc。write_text_file 写生成文件，source_paths 由 src_files 追加 test_files，compile_together 经 build_csc_arguments 传 /main:、entry_path、source_paths，run_process 经 subprocess.run，启动 run_process([exe_path], env=env)。ServiceFactory.CreateVoyage 返回 new CombatService(seed)，CombatService 构造 new RunRules(seed)，Step 与 SubmitInput 转发给 this.rules。

Case(string id,string source,string input,string expected,Func<string> actual) 调 Probe(expected,actual)，后者执行 string value=actual()，outcome.Passed=string.Equals(expectedText,outcome.ActualText,StringComparison.Ordinal)。StringBuilder 拼接后 Console.WriteLine，原文无引号，含 `[12] 通过 PASS | id=… | source=文件:行号 | input=… | expected=… | actual=… | testSha=… | sourceSha=…`。sourceSha 为断言源文件 SHA256，testSha 来自 ANS_TEST_SHA256，按 test_files 顺序对相对路径 UTF8、NUL、原字节、NUL 的拼接流计算 SHA256。可用 python 与系统 Microsoft.NET/Framework64/v4.0.30319/csc.exe 作真实隔离编译。

原件 test_files=list(config["tests"])，full 的 tests 由 list(HARNESS_FILES) 加四个断言文件组成，顺序为 TestHarness.cs、HarnessSelfCheck.cs、RULES_ASSERTIONS、RENDER_ASSERTIONS、PIPELINE_ASSERTIONS、WINDOW_ASSERTIONS，不含入口 py。两摘要小写 64 位。Probe 将 expected 与 actual() 所得 value 的 null 转 string.Empty 后比较。引用须含实际实现、Case 内真实实例调用、Case 的有效断言和同次结果行。

## 属主接口

人事七件用途同步后核桌面窗口角色卡 ACF8A5C31044／边界 545E86CA3C70、编排 3494D4DED529／3EA2B1DF1994。编排既有 init.ts、pm-reviewer.ts 双来源差异均在本轮范围外，未更改。R 和 V/B/L 同时接手。

- R → 三端和 S。VerifierBoundSessionBinding 增 receiptRule?:1。仅完整 version:3 + rule:3 + ackRule:1 + receiptRule:1 生效，沿用原事件与工具。三端核 verifierSession===true、verifierReview.rule===3、ackRule===1 和 receiptRule===1，只有此时解除整轮固定兜底。保留真实请求检测与 abort。600 秒连续无进展计时统一由 S 按落账进展执行。
- V → S/H/P。job、组、聚合、binding 均 receiptRule?:1，新作业身份另锚定。新版 job.reviewDeadline 和 state.deadline 使用 0 表示无总期限，须按 receiptRule 分支。每组 startedAt 和 progressAt 初始为 Date.now()，重启不重置。Call.progressAt?:number 仅签收有新覆盖或采纳判断时填写，组 progressAt 同步递增或同毫秒持平，S 重放按实际进展复核。每组独立 Date.now() >= progressAt + 600_000，聚合不计时。
- L → H。DirectDeliveryService.verifierReceiptCandidate(value,job) 预检。DirectReviewOffer 新分支 {label,receipt:{receiptRule:1,seal:旧聚合seal,authorizationDigest:string,basisDigest:string}}，jointPublication=旧聚合seal。basisDigest 取新版 evidence.fingerprint，snapshot.fingerprint 含 job.id 不跨作业使用。decision.verifierReceiptRetry={...receipt,jobId,replacementId,historyDigest}，旧作业封存 status done、receiptReplacementId，新作业 receiptSourceId，旧 reviewSourceId 等不变。按原版重放旧作业及上游并核授权。
- B → F/P/H。candidateProofs(value,candidate,checked,mode,jointChecks,version,receiptRule?:1) 第 7 参明传，缺省原材料。DirectCriterionProof.receiptRule?:1，proof.execution 增 itemId?:string、roleId?:string、inputPaths?:string[]、status?:'passed'|'failed'|'superseded'。原 entry/jobId/turnId/toolCallId/receiptDigest 与两通道摘要保持。有效 proof 进入 check.proofs，失败及被替代观察在 check.observations?:DirectExecutionEvidence[]，活动失败 check.missing 阻止通过。check.paths 仅被验项与依赖，F 按 execution.inputPaths 定位断言及调用文件并核 readable。check.retestPaths 仅本项获权入口。
- B 补充，module-inspection 同样附 execution，F 按 behavioral(rule) 核回执是否必需及是否有活动失败。新作业 id 使用 receipt- 加 UUID，旧 UUIDv7 和 UUIDv8 各守原协议。
- S → H。sessionEvidence(value,inputs,files,bundle,active,currentProofs=true,receiptRule?:1)，新作业 #sessionSnapshot 明传 job.receiptRule，原卡先重放旧版再用第 7 参 1 核新版 evidence.fingerprint。runReviewTeams 的 run(session,onStart,teamSignal:AbortSignal)，H 将 teamSignal 合入 AbortSignal.any，receiptRule:1 不挂 job 总截止，guard 保留授权、材料及租约等检查。S 按组独立复核进展和中止，旧版仍走原限。verifyReview、stopReviewTeams 原签名。

## 开发交证

R [终轮](../../release-output/review-receipts-1222-check/R/04-tests.txt) 32/32，三种受控工厂各 4,193 秒七页签收，旧版兜底与请求、取消保护通过。首次 TS7022 补足测试类型后定向类型和差异通过，清单 A4847FA3DEBE。S/F 同属原桌面会话上下文，按 T1.0 两行独占接手。

V/B/L [定向](../../release-output/review-receipts-1222-check/V/all.txt) E6BFE7A9BFC1，10/10，覆盖通用无迁移史超时卡、重启和并发，过期回执、冲突与混版。清单 10420633DF2A。末次类型只剩 H 未落的 offer 分支。H 按 T1.0 主机及文档接手，补齐后首轮类型通过，[原链路定向](../../release-output/review-receipts-1222-check/H/02-target.txt) 10/10。

Q 交接。H 建议仅在隔离库旧迁移目标首次入队时重建 UUIDv8（移除 receipt- 前缀、receiptRule 和 ackRule，再核 bindingHistoryDigest），第二次按 ackRule:1，第三笔 missing 已提交签收收轮后第四包签收，保留已签只读页，时间推进至旧截止加 47 毫秒。另测旧 UUIDv7 的普通超时卡。F 同构测试编译输入应按实际选择配置。原型 GROUPS 的 full 配置 src 为 list(ALL_SRC)，10 个源文件常量名组成的列表，常量各自一行声明路径。tests 为 list(HARNESS_FILES) 加四个断言文件，entries 是 (标签,命名空间.类名) 元组列表。参数 --group 默认 full，执行函数以 GROUPS[args.group] 传 config，src_files=list(config["src"])，test_files=list(config["tests"])，生成返回 CRLF 拼接的入口内容。

- H [历史重放](../../release-output/review-receipts-1222-check/H/03-receipt.txt) 真实主机、临时项目。先后尝试 1、2、1、2、1，并发原卡只续一次，重启审批及两件读回。修正测试消息可空类型后[定向](../../release-output/review-receipts-1222-check/H/07-final.txt) EFF5486F9A54，14/14，类型通过，清单 10431ABD243C。
- S [终轮](../../release-output/review-receipts-1222-check/S/final.txt) 68/68。可控时钟 4,729,999 毫秒，进展组完成两项，静默组超时，旧事件迟到不写，四次无进展及重启保持原始计时。清单 AF92E983927F。
- F [首版](../../release-output/review-receipts-1222-check/F/final.txt) 36/36，清单 CA543DA28ACB。隔离合成 17 件等长回执与动态入口、跨文件断言及反例。未运行客户代码。Q 按 T1.0 独占测试行，负责实际编译同构和独立组合。沟通另行衔接原件只读抽验。

## 首次交接发现

- 真实回执按独立复核反馈属于 AC-19 本地联合。原普通项对称排除了联合回执，AC-1 无可用执行。B 纠正为已验证联合执行按覆盖用于普通项，反向仍要求正式联合证明。[B 复测](../../release-output/review-receipts-1222-check/B/joint-1.txt) 778D763294E0，4/4，含损印、漏输入及旧版，清单 48AB46492C6D。
- F 跟踪原件发现 NewBattle 返回局部变量，CreateVoyage 有两个重载，CombatService 构造器还可委派另一个构造器。旧匹配未沿该路径得到真实实现。F 按实际参数个数、局部值流和构造转发修正，交独立验收再次只读核对。
- Q 最初历史夹具须按已生成的新 ID 还原旧 UUIDv7、v8 及旧期限。随后[两条超时卡](../../release-output/review-receipts-1222-check/Q/r2.txt)各项验完，写回与[既有组合](../../release-output/review-receipts-1222-check/Q/old-after.txt)同样冲突。assertRequiredArtifacts 仍按旧入口编号校验新增的执行证据编号。F 负责版本分支和重放校验，H 接正式写回入口，Q 保留初证重测。
- F [返工](../../release-output/review-receipts-1222-check/F/recheck-manifest.txt) AF9857BDF661，38/38，simple plan 1/1。补发前须按原版封印核身份，重开时校验实际重放的所有证明，已过期联合回执不可供普通项使用。独立组另反馈冻结原件 17/17，27 项均仅投影 4D023017FC53，旧入口不同的 846B32F95EC6 被排除。RulesAssertions.cs:42–150 与 [12] 至 [15] 四条分别验证，含、不含 argv 均可核对，错误行拒绝。这只验证可引用性，其他判断与实际交付待验。
- H 交接后[八项组合](../../release-output/review-receipts-1222-check/H/08-replay.txt) 6/8，含两种原卡、简单单与主机三例。两项旧测试均已抵达交付审批，先返回组和复用所需会话数与原夹具不同，交 Q 排查。[主机产物](../../release-output/review-receipts-1222-check/H/10-artifacts.txt) 4/4。
- H [写回清单](../../release-output/review-receipts-1222-check/H/candidate-replay.sha256) BF23ED386682，MCP、桌面及委托审批、普通和联合写回均传递重放证明。Q [两例原卡](../../release-output/review-receipts-1222-check/Q/r3.txt) F3A635571D11，2/2。各自保留前三笔 missing，第四笔只读已签未收轮。原决定并发一次成功，重启从 AC-1 到 AC-27 全部重验，撤权拒绝，审批后各两文件读回。旧测试的入口检查项在返工后获得不同重测回执，依 P1.1 指纹须变化，Q 补稳定材料复用和变更重验两种对照。

## 适配器与编排

R 接口稳定后逐端预留 T1.0 对应角色。使用适配器和运行时真实入口配合可控传输、证据和时钟，无真实模型请求。A3 [单轮](../../release-output/review-receipts-1222-check/A3/03-receipts.txt) 480747D3E2A3，10/10，实际桌面 reviewSession 和 SDK 注册路径，受控 query 一次 4,193 秒、七次签收。原 3,600 秒、首字节 90 秒、空闲 300 秒、取消、断流和回显错配均保留。[重试](../../release-output/review-receipts-1222-check/A3/05-retry.txt) 24/24。

A3 清单 AFDA9E9E60EC。A2 [动态工具与 Chat](../../release-output/review-receipts-1222-check/A2/03-tests.txt) 196FC1F4A7CD，62/62，清单 91CBBE541F2B。两个通道均在 4,193 秒单轮内每 599 秒新签一页，核七笔进展及提交收轮，旧版仍有限、主动取消保留。两端定向类型和差异通过，A1 接手。

A1 [Pi 五套](../../release-output/review-receipts-1222-check/A1/03-suite.txt) F806A5E78827，77/77，清单 D1367154D006。真实 Pi 入口及 SDK 同样单轮 4,193 秒、七页和一次提交，老版本 3,600 秒中止。定向类型通过，跨模块类型当时剩 F 的 launch 可空、H 未接第七参，联调后已消除。P 预留原编排测试及传递路径。

## Q 联测与联合回执

- [旧测试重放](../../release-output/review-receipts-1222-check/Q/old-recheck.txt) 33/34，返工重验次数与前述差异相符。[分组补证](../../release-output/review-receipts-1222-check/Q/team2.txt) 4D43DDFBE2E7，9/9。保持旧版 3 次会话、新版受影响项 4 次会话及新版独立静态组 0 新会话复用，先完成顺序由两组实际并行后的屏障控制。
- [同构编译](../../release-output/review-receipts-1222-check/Q/e6.txt) F6CDF42F503A，早期夹具的入口、编译、合并导入及授权反测经核对调整，初始记录 e1 至 e5 保留。两次 Python 动态生成 C# 入口并实际编译运行，输出均长 66,870 字符，摘要同为 2BFFBB7EBF1B。D3CF6FE2D9FE 仅 test/selftest.py 不符，58F33525D342 全部 17 件相符。四项 C# 实测、Python 双模块联合、独立正文及 17 件写回读回通过。样本均为临时项目。
- 沟通只读核查原件 AC-19 为全本地十模块 C# 声明。入口清单、SHA 与汇总均不足以证明调用。F 和 H 按 T1.0 E5 补核同次编译执行的联合调用链，只有已签收且可重放的实现、调用、断言和同次结果方能逐模块使用。F 生成重放上下文并提供 replayCompiledJoint，H 在 checkJointReport 接手，原授权、版本及来源检查保留。Q 以独立全 C# 模块样本联测，未证项仍须报缺。
- F [编译联合](../../release-output/review-receipts-1222-check/F/compiled-joint-manifest.txt) 4D3561E090AC，定向 10/10，派发 41/41。H [首次](../../release-output/review-receipts-1222-check/H/12-compiled.txt) 临时文件硬链 EPERM，[复测](../../release-output/review-receipts-1222-check/H/14-compiled.txt) 9/9，清单 0AF867020B94。两者类型检查均通过。F/H 为合成样本，联测使用同一条实际命中路径关联工厂、接口、转发和状态，缺失调用链或实值关联仍拒绝。

P [清单](../../release-output/review-receipts-1222-check/P/05-manifest.txt) B623614BC312。公开服务及绑定透传不需改生产。仅调 midrun 正例，旧组账、缺 receiptRule、重封印的绑定错配均拒，新旧两例与四套 80/80，严格类型通过。

## T3 回归与装配

Q [产品 633 件](../../release-output/review-receipts-1222-check/Q/product.sha256) 584A90212EAE，双端类型、构建和 24 项 i18n 通过，重建渲染物 4/4 一致。统筹对比上一产品清单，增 1 改 25。P 确认生产稳定后 W 按 T1.0 接手独立装配。

- Q [首批](../../release-output/review-receipts-1222-check/Q/receipts.txt) 0A51AB7EEF4F，历史两案与混合调用 3 过，四模块 C# 1 败。按 [cs1](../../release-output/review-receipts-1222-check/Q/cs1.txt) 重现，重复读取包内已签内容后再故意少报一模块达到连续四次无进展，触发正常停办。未动产品。保留反例，查新命中位置后再读页。[cs2](../../release-output/review-receipts-1222-check/Q/cs2.txt) 38E21FD1AFAA，真实编译四模块联合、四项普通调用、独立正文、少一模块拒绝与全部 17 件写回验证通过。两次输出仍等长，摘要均 17742814F902。C9B84E0B5513 仅入口不符，FE283121A2F0 冻结 17 件均符。

- 统筹核对起跑清单。runs-start 08CB318A7BCB 到 combo-start FE36315E1B55 仅 P 的 midrun 改动，继而至 cs-start、final-start 仅 Q 的 review-receipts-replay.mjs 取证顺序及权限反测。产品无漂移。[终轮开始](../../release-output/review-receipts-1222-check/Q/final-start.sha256)与[交接候选](../../release-output/review-receipts-1222-check/Q/candidate.sha256)均 295661BAA535，64 件中上轮沿用 21 件，本轮 43 件变更。[完整树](../../release-output/review-receipts-1222-check/Q/tree-final.txt) C1308624A82C，1,483 件。[交接](../../release-output/review-receipts-1222-check/Q/handoff.txt) 867927DD6FAC。
- Q [旧四套](../../release-output/review-receipts-1222-check/Q/four.txt) B7B421868A44，25/25，[签收](../../release-output/review-receipts-1222-check/Q/ack.txt) 73FCD2A1A90E，11/11。[工具及超时](../../release-output/review-receipts-1222-check/Q/tools.txt) 120/120，[三端](../../release-output/review-receipts-1222-check/Q/adapters-final.txt) 408 过 1 跳，[界面及共享契约](../../release-output/review-receipts-1222-check/Q/ui-final.txt) 695 过 11 跳。套件可能重合，独立计数。
- [历史重放](../../release-output/review-receipts-1222-check/Q/history.txt) 5B7CB8C944BC，两种原卡各 27/27。[全 C# 四模块](../../release-output/review-receipts-1222-check/Q/cs3.txt) B1EDC16FAC10 和[混合双模块](../../release-output/review-receipts-1222-check/Q/e7.txt) 945E7EE51B56 各 6/6，均核 17 份文件、正文未授权拒绝读取搜索及重放、普通回执不能支持联合验收。全 C# 样本 51082E505326 仅入口不符，BCF0348BC86F 完整，stdout 摘要 17742814F902，写回摘要 186C0A52121B。
- [桌面](../../release-output/review-receipts-1222-check/Q/desk.txt) 3BDC290ABF2A，共 1,410 项，1,404 过 2 跳 4 败。创世授权、ShellGate、demo 停止、preload 的位置、断言、实值和预期与[前版](../../release-output/review-ack-1222-check/Q/desk.txt)一致。保留全部失败和跳过。分层、类型、构建、差异及各命令、退出码和基线比对见[测试记录](../../角色卡/测试/docs/change/2026-12-22-review-receipts.md)和[汇总](../../release-output/review-receipts-1222-check/Q/summary.txt) BCABD65874B0。
- W [新包](../../release-output/review-receipts-1222-win/win-unpacked/) 主机 02ACE368D3CD。统筹复核[26 件清单](../../release-output/review-receipts-1222-check/W/inputs.json) F44D6592A203，源码与新包 26/26 摘要一致。[装配](../../release-output/review-receipts-1222-check/W/candidate.json)及[隔离启动后](../../release-output/review-receipts-1222-check/W/post-smoke.json)均 B0C343F75CD980798A23699C502B3EF739D5D0B99F5A71FD5CC980FE52FE609C，17,413 件。旧包 A4D769CB8BAC 未变。[核包](../../release-output/review-receipts-1222-check/W/report.md) E0C859011A26，隔离启动 19/19、装配加载 26/26，依赖及签收探针通过，Codex 临时目录别名警告下版本查询成功。

统筹逐件复算 633/633 产品与 64/64 候选，交沟通转独立 B2。这里记录隔离开发和测验。客户十模块的完整调用关联、原单 27 项判断、正式切换和交付仍由沟通按独立验收及实机授权另核。
