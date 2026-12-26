# 两常驻角色与按需独立复核交接

[客户授权](../communication/2026-12-26-two-roles.md)、[P1.1](../planning/2026-12-26-two-roles.md) D7E2844F26A2、[复核](../planning/2026-12-26_review_two-roles.md) A29F64CA240E、[T1.0](2026-12-26-two-roles.md) AC1425D73204、[B1](../acceptance/2026-12-26-two-roles-b1.md) 5D66E656A2B9。上案 A3 二轮已留存，按本次启动前 app、src、test 原字节独立比对，dist 另列。证据限 [本轮目录](../../release-output/two-roles-1226-check/) 按节点分存。

## M 项目管理只读评审交接

M 同意 C/V 先行，建议两入口在服务创建处固定流程标识，使用不与旧单 ID 重叠的形状防删。保留 verificationVersion 3 对应的 Worker 和凭证版本。执行核验另核独有标记，不伪造独立会话。C 将四项风险布尔、依据入摘要，联合由真实声明强制独立。普通不填 reviewTeams，独立沿用完整归组。B 仅为旧单保留初版补组和缺编号自动补齐规则。V 要核 consistentVersions、enqueue、重放、写前复算，历史作业按对应契约核。H 核角色路由和 v3 读回，普通执行只用 convener，免卡、补充和重订均核。B/N 沿用原候选、正式回执及引用核查，复算跨项授权、同次输出与冲突。以各属主交接和 P1.1 为准。

Q 将 [A3 二轮](2026-12-26-delegation-recovery-nodes.md) 的真实运行时、受控 HTTP 500 清理时序、取消和到期与上层一同纳入 T3，不改前案。所有旧账重放仅用隔离数据。

M 补充，历史夹具可只在旧场景预置 v8 旧单及原规划作业，复用 test/测试/evidence-review-replay.mjs 和 T/direct-delivery.test.ts 的历史入口。新流程测试不得预置。观测实际 roleId、verifier、verifierReview、会话与工具调用，敏感分支作正对照。V 注意 job-state.ts 的旧摘要及自动分组逻辑，保留 direct-UUID 的外形。N 应按正式跨项回执规则取证，不借用独立会话签收。

M 完成后先派 Q0 核基准和上轮 A3 受控收尾，不改人事待补用途的十件。

Q0 [隔离基准和兼容建议](../../release-output/two-roles-1226-check/Q/q0.md) 915B7D674DD5，基准 F84767CFB56B 前后 47 件一致。新增 `test/测试/two-roles.test.ts` E38149582AFD，初次自定义工厂无法证明清理，改用默认工厂仅替换 SDK query。[组合复测](../../release-output/two-roles-1226-check/Q/q0-integrated.txt) B42F5909B5F3 124/124，类型通过。500 后 1001ms 确认流结束、2001ms 同轮重发成功。清理中取消或到期均不重发、不接管，未产生新的上层失败回调。未测真实进程，不代替 P1.1 最终组合。

## 既有目录内的任务预留补充

U 只读核确认，直交模式实际入口位于 WorkspaceRail，当前 UI 的 delegation 组件集成故障角色。U 在已授权的 app/renderer/ 内补任务路径 `app/renderer/src/shell/WorkspaceRail.tsx`、`app/renderer/src/chat/DelegationNotice.tsx`、`app/renderer/src/i18n/delegation.json`。H 在原授权 app/desktop/ 内补 `app/desktop/direct-delivery-delegation.ts`，仅用于新单执行判断的故障角色。沿用本职，十件追加用途清单不变。H 等前案 F1 的同文件返工结束后独占。Q0 复现已交上一案按原授权返工，Q 依据真实修正更新预期，保留首次结果。

U 提出创建时显式版本标记及当前联合状态，分流方式和原因在初版、待批和已批准卡共用，当前进度展示判断人、阶段、已判数、阻塞原因、临时到场。按各版本实际判断人展示历史结果，不用当前角色覆盖历史。

## 按十件用途开始实施

沟通 12:14 记录客户授权。人事同步后统筹分别核 3 条与 7 条 Markdown 及 YAML 路径、用途后缀一致，卡、边界、YAML、日志依次为编排 279202EAB603、DCA7CA5DA53C、55C273D8E1DC、A2073CADDCB1，桌面窗口 A4393A61031E、AF8FA55E382C、B26F0881CFE4、631085A6B912。C 先行。上案 F1 在独立范围顺序返工，最后组合按分案增量核。

### C 给 V、B、H、U、Q

C 提交新契约，`parseExecutionContract` 按创建版选择 `mode:'direct-two-roles'`，旧 `'direct-delivery'` 仍须组，未传为非直交或早期单。后两者拒绝新字段。schemaVersion 仍 1，新报文和解析结果顶层均必填 `reviewRisk:{payment:boolean,access:boolean,migration:boolean,requested:boolean,basis:string}`（非空单行，最多 2048）和 `reviewMode:'execution'|'independent'`，对应 DurableExecutionContractReviewRisk 和 DurableExecutionContractReviewMode。objectives 以 joint/ 开头的声明优先，或任一位 true 强制 independent，反之必为 execution。不符拒绝。独立必填 reviewTeams 1–4 组含全部自测，执行禁填并核编号唯一。H 沿旧规则核联合声明和授权，B 仅旧单补组，V 重放须按固定版本传 mode。

C 确定 B 在 readPlan 与 readChangeReview 的 planning 参数增加 'two-roles'，新版初版和正式修订通用，禁止补组。V 从 public.ts 转出此二方法，C 后续同步 Pipeline 包装。执行核验由 H/N 给 openDirectDeliveryGovernanceSession 的 convener 传 executionReview: true。V 通过 DirectDeliveryService 交接业务能力，先给出共享类型和入口形状。

C 首轮交 [candidate.txt](../../release-output/two-roles-1226-check/C/candidate.txt) EDF0FDFD1F1E，含尚未改的 direct-delivery.ts。tests.txt 941805ED5415 45/45，types.txt A48342551EBA 退出 0。C 待 V/B 衔接后补 Pipeline 和复测。

### V 给 B、N、H、U、Q

模型与视图新建标记 `flowVersion?:'two-roles'`，新单定为 direct-UUIDv7，保留 verificationVersion=3、reviewRule=3。旧单 v4、v8 不变。视图顶层 `joint?:boolean` 与 `review?:{mode:'execution'|'independent',risk:DurableExecutionContractReviewRisk,judge:'convener'|'verifier',judged:number,total:number,active:boolean,blocked?:string}`，planning.contract、change 各补 reviewRisk?、reviewMode?，verification/chatVerification 各补 judge?。enqueue 将执行核验作业 role 置执行，job.executionRule=1，id 为 execution-UUIDv4，保留 job.reviewRule=3、verificationVersion=3，不含 receiptRule、ackRule、feedbackRule、reviewDeadline、exploration、session。独立仍为验收，两分支 verificationFormat 仍为 v3。H 以 job.executionRule 区分，执行不走 verifier、迁移、独立续验入口，重试保留已核进度。Q 另核 MCP、重启、联合与新旧标识。

V 第二段如下，最终以模型为准。

- `DirectJob.executionProgress?: DirectExecutionProgress` 为 `{version:1,seal:string,batches:DirectExecutionBatch[],rows:DirectVerification['rows'],fingerprints:Record<string,string>}`。
- `DirectExecutionBatch` 为 `{turnId:string,promptDigest:string,responseDigest:string,items:string[],ranges:DirectExecutionRange[],notes:DirectExecutionNote[]}`。
- `DirectExecutionRange` 为 `{id:string,criterionId:string,use:'implementation'|'assertion'|'call'|'evidence'|'result',path:string,line:number,end:number,sha256:string,proofId?:string,channel?:'stdout'|'stderr'}`。回交 `DirectExecutionNote` 为 `{id:string,detail:string,refs:string[]}`，id 指 criterionId，refs 指已发 range id。
- `DirectVerification.execution?:{version:1,judge:'convener',jobId:string,contractDigest:string,revisionId:string|null,seal:string}`，verificationEvidence.execution 同，禁 session。独立保留原报告与签收摘要。
- V 实现 `DirectDeliveryService.saveExecutionProgress(value,job,next:Omit<DirectExecutionProgress,'seal'>,previousSeal?:string):DirectExecutionProgress`，仅运行中按批追加。N 在事务内保存送出并核实的批次与校验后 rows 和 fingerprints。H 经 `DirectDeliveryService.executionReport(value,job):DirectVerification` 接完整进度生成有封印绑定的报告后按原结算，将 execution 一并附到 verificationEvidence。B 与 N 交接批次、重算方法名后 V 通过 DirectDeliveryService 挂同名静态属性。
- V 用 job.executionSeal 绑定工单、契约、修订、候选、作业、完整批次、逐项结论和指纹。N 重启与写回前按原件逐项重验。

V 明确 executionSeal 由服务维护，调用上一封条取 job.executionProgress?.seal。turnId 每批不同，notes.refs 仅同项已发范围，fingerprints 包括已判各项，64 位十六进制，首批可传全部 criterionFingerprints。H 通过 DirectDeliveryService.consistentVersions(value) 核损坏进度。执行分支不写 receiptRule，正式回执核 candidateProofs 版本 3、规则 1，注意 #role 的 retest、verificationQuestion 的 manualTestWrite、repair/replay 的 .session 检查。B 衔接新版修订审批、completeChangeApply 旧证据及 changeView 的方式和风险。

上案 F1 [定向复测](../../release-output/two-roles-1226-check/Q/f1.md) 1302A4D26AAA 已交，保留该增量。Q 将同组纳入最终 T3，核当时的合并组合。V 已启用新版创建，B 进入实施。

### B 给 V、N、H、Q

V 经 DirectDeliveryService 转出 B 的 `executionRows(value:DirectDelivery,job:DirectJob,checks:readonly DirectCriterionProof[],batches:readonly DirectExecutionBatch[],rows:DirectVerification['rows']):DirectVerification['rows']`。N 核回交候选、按原件及 receipt-chain 检验调用链、断言等后传 v3 receiptRule=1 checks、全部累计实发批次及累计 rows。最后一条同项 note.refs 绑定本项最终引用，可指本项已发 range，note.detail 同 row.detail。file 实现 range 必带对应 proofId，result 必带对应 proofId 和 channel，其他 range 可省 proofId。B 核引用、范围、跨项回执等，pass 仅补明确引用对应的 proofId。N 重放比对返回 rows。H 走 V 的 executionReport(value,job)，写入 `verificationEvidence={contractDigest,execution:report.execution,rows:report.rows,fingerprints:job.executionProgress.fingerprints}`。

N 另查 assertRequiredArtifacts 的原 receiptRule 分支，执行核验须对重放后实际引用子集重新核验同次构建与实物。range.sha256 由 N 复算具体区间。B 以 result.proofId 绑定原件，file implementation.proofId 用 receiptDigest([candidate.id, criterionId, path, file.sha256])。

V 首段 [candidate.sha256](../../release-output/two-roles-1226-check/V/candidate.sha256) BCAA16CCDABD 4 件已核。真实 start、startExternal、SQLite 和模拟批次。06-type.txt 通过，07-target.txt 22/22，保留先前 05 临时硬链接失败。B 已交 executionRows 入口，V 需后续接静态并联测。

### N 给 H、Q

N 从 direct-delivery-execution.ts 同步导出三方法，各用 `#sessionSnapshot(...,1).evidence` 取实物，不启动会话或领包。H 每批核 current、fingerprint、作业并发守卫。传 executionReview:true。H 确保真实 turnId，按批保存。最终以接口源码为准。

- `executionPrompt(value:DirectDelivery,job:DirectJob,evidence:SessionEvidence):string|undefined`，首次和重启校验已存进度，无剩余返回 undefined。
- `recordExecutionBatch(value,job,evidence,turnId:string,prompt:string,response:string):DirectExecutionProgress`，在 H 的 #modify 事务中传最新 current、row、新核 evidence、真实 turnId 和原提示、回文，内部调 V 入口。回交校验失败由 H 沿现有纠正次数限制纠正，候选、授权或作业不符须停止。
- `replayExecution(value,job,evidence):void`，完整进度重核，失败 throw。H 随后比对 V.executionReport。

提示末行 JSON 为 `{candidate,batch,items:[{id,behavior,missing,final,previous:[{id,detail,refs}]}],ranges:[{id,criterionId,use,path,line,end,sha256,proofId?,channel?,text}]}`。按 `{"candidate":"原候选","rows":[{"id":"AC1","status":"pass","detail":"函数返回符合断言","refs":["r1","r2","r3"]}]}` 回交。refs 用实发范围 id 或明确位置 `{path,line,end,use,channel?,proofId?}`，结果须 channel，多义补 proofId。evidence 省略按明确引用绑定。缺证 missing 可空 refs，返工 defect 需说明、引用和 repairPaths。final 为 false 时用 continue 和已发引用，final 为 true 回交最终结论和全部所用引用。实现、断言和输出分别用 implementation、assertion、result。

N 与 H 约定传给 recordExecutionBatch 的 prompt 和批次原文一致，纠正只允许前加固定 `Correct the rejected batch.\n` 或原样重发。注意宿主 #role 自动附加说明、反馈及读缓存行为，不得串批。

N 提醒 H 在 #verificationInputs 对 executionRule 把正式测试 inputs 的文件路径加到 relevant，覆盖跨项分文件断言。在获权域内按 receiptRule 与 citationPaths 缩小到可发范围。B [首段清单](../../release-output/two-roles-1226-check/B/candidate.sha256) 1176EED9F0F7 三件已核。parse-revision.txt 4/4，pre-static.txt 沙箱 EPERM，pre-static-short.txt 47/48，待 V 挂静态。types-pre-static.txt 另待 N 的 checkExecutionOutputs。

V [第二段清单](../../release-output/two-roles-1226-check/V/candidate-2.sha256) 31FDE6B7E6F1 已核 4 件。public.ts 866E67AC5549 已挂 executionRows，08-dispatch.txt 48/48，09-target.txt 22/22，10-type.txt 退出 0。H 已接宿主。

### H 给 Q、U

真实 start、startExternal 即新单，首份与正式修订走 C 契约。host.runRole 的执行核验调用特征为 `roleId==='convener' && executionReview===true`，应调用 `onStart({runtime,roleId,turnId:randomUUID()})`，提示末行同 N，不传 verifier、verifierReview、worker。MCP 状态和结果补 flowVersion、joint 和 review，旧字段保留。旧历史 v8 预置时 UUID 第三段首位为 8。

N [候选](../../release-output/two-roles-1226-check/N/candidate.sha256) CE6978444509 七件已核。target-2.txt E380B22225D0 4/4，types-4.txt 8CB86C3E77CD 退出 0，regression-2.txt D667FD4542A3 87/87。模拟原件及文件端口，覆盖实发范围、位置、长行和重放、只打印、缺证和缺陷、同次构建及实物更换。普通夹具参考 test/桌面应用/multi-runtime.test.ts 的 ordinaryExecution、drawEntry。Q/H 另核跨项与真实宿主。

C [第二段](../../release-output/two-roles-1226-check/C/candidate-2.sha256) 12F485897A37 十一件已核。Pipeline 以 public.ts 入口处理初版和修订，重开 v7、旧 v8 及升级。沙箱硬链接报错保留，隔离目录复测 tests-2-system.txt C06937C36026 94/94，types-2-system.txt 0FE19AEF4097 退出 0。

H [候选](../../release-output/two-roles-1226-check/H/candidate.sha256) 7951D258F6F5 十六件含合写文档，已核。10-final.log 41/41，11-final-types.log 退出 0。隔离宿主及模拟端口，两端普通交付核写回与读回，升级、免卡、转联合修订、授权变化、重启和缺证停办。MCP joint 保留联合详情对象，普通为 false。旧联合场景使用隔离 v4 预置，不升级历史版本。Q 实测 Pi 返工时发现问题卡提示仍为独立，H 已修执行分支，成品错误路径交 N 复查。

N [第二段](../../release-output/two-roles-1226-check/N/candidate-2.sha256) F06407E8D311，成品异常按实际判断者提示，执行也核 v3，独立保留。target-3.txt BAE99E96B02B 4/4，types-5.txt EAD658B338EA 退出 0。C/V/B/H/N 本轮 41 件（含文档）均已逐项核摘要。U 开始渲染工作，Q 先核后端，再核同组合。

## T3 组合候选和预核

P1.1 D7E2844F26A2。上案 F1 同期返工，只以该返工后的对应文件替代启动前比较基准。统筹对 app、src、test 逐件比较，排除依赖和生成件。Q [源码](../../release-output/two-roles-1226-check/Q/sources.sha256) E98ED52C3E82 43 件，[预核清单](../../release-output/two-roles-1226-check/Q/candidate-pre.sha256) E159D9DDD5B9 55 件含 12 测。U [源码](../../release-output/two-roles-1226-check/U/sources.sha256) BF854F6F12A7 19 件已计入，另列 [渲染](../../release-output/two-roles-1226-check/U/dist.sha256) 9285082B4916 四件，02-build.txt、03-type.txt 通过。以上均核原字节。UI 定向和全量待补。

Q [核心索引](../../release-output/two-roles-1226-check/Q/core.md) FBDFA95132EE、[第一组](../../release-output/two-roles-1226-check/Q/core.sha256) 5AD20B2AF4F7 36 件，core.txt 8C26BC22AA39 17/17。实际临时文件、获批命令和交付读回，模型回复为受控脚本，MCP 使用宿主内端口。单模块、多模块、跨项共用、返工补证、本人缺证例外、拒批、长项、篡改、风险及点名，另核上案清理时序。首次新建联合和复用补测另列，不将受控测试作为原程序送达证明。

## T3 交独立验收

P1.1、T1.0、B1 引用同页首。Q [候选清单](../../release-output/two-roles-1226-check/Q/candidate.sha256) B0C7ABFBD8DC 56 件含 13 测，替代预核清单。Q [源码](../../release-output/two-roles-1226-check/Q/sources.sha256) E98ED52C3E82 43 件，[渲染](../../release-output/two-roles-1226-check/Q/dist.sha256) 9285082B4916 4 件，逐行与当前原字节及变动路径比对一致。核心另补新联合、撤权和三类复用，[new-sixth.txt](../../release-output/two-roles-1226-check/Q/new-sixth.txt) F5EEADDEF363 3/3。

U [交接](../../release-output/two-roles-1226-check/U/README.md) D3223EA51E3E、[清单](../../release-output/two-roles-1226-check/U/candidate.sha256) 4A572CF95156 20 件。04-tests.txt CA0024667F74 32/32，中英 React 静态渲染、入口和历史选择、执行及独立、转联合和故障角色。国际化守卫 10/10。临时复核仅按总体活动、已判数和报告显示。旧单和联合单保留原导航。构建有主脚本大小和决策中心导入告警。未核真实桌面点击。

### 适用回归未绿项与基线

- [桌面全量](../../release-output/two-roles-1226-check/Q/reg-desktop-iso.txt) 27DA1F50CDB6，1382 项中 1376 通过、2 跳过、4 失败。与[上案](../../release-output/delegation-recovery-1226-check/Q/desktop-iso.txt) 270CBBD78ED6 核对，四项位置、错误与断言方向相同。依次为 genesis-bootstrap.test.ts 第 151 行 runtime-creation-prepared-api-unavailable、operator-channel.test.ts 第 299 行会话开启 false、p0-halt-and-images.test.ts 第 144 行 demo 停止支持断言得到 false、shell-escalation.test.ts 第 486 行 preload 限制断言得到 true。均不在本案变动路径。保留失败，未把历史问题计为通过。
- [适配器](../../release-output/two-roles-1226-check/Q/reg-adapters-bounded.txt) 67848C2E6BC1，973 项中 969 通过、2 跳过、2 失败。与[上案](../../release-output/delegation-recovery-1226-check/Q/adapters-bounded.txt) 1CD9885D7C4A 同两例，Windows 创建临时 Pi 目录与文件符号链接时报 EPERM，未到预期保护断言。本案无 Pi 存储或夹具变动，不宣称已验证该两项。
- [分层原件](../../release-output/two-roles-1226-check/Q/layers3.txt) 260EEF74D468 严格检查退出 1，唯一命中 run-role.ts 第 133 行引用 trunk-store.ts。内存去掉本案第 1310–1311 行说明与字段，恢复第 1317–1321 行为原 duty 赋值，逐字节还原 [C/pre.txt](../../release-output/two-roles-1226-check/C/pre.txt) 原摘要 571E52F808CF，第 133 行同样存在。另九处非 public.ts 命名的 Service 引用，run-role.ts 五处同样可核，direct-delivery.ts 四处还原第 2 行和第 8–13 行包装及原两方法转出后为 7369CC95915F，四处原有。此次 readPlan、readChangeReview 改走 public.ts。未授权重构其余旧入口。

### 最终联测

Q [组合报告](../../release-output/two-roles-1226-check/Q/core-3.md) 40B7D4CD7B6C，[原始清单](../../release-output/two-roles-1226-check/Q/evidence.sha256) 3299B1227407 共 120 件已核。core-3.txt CAED092A2570 19/19，f1-combined.txt 56C437AE2C0E 20/20。桌面、显式、MCP 三路旧 27 各 1/1，短套 25/25、11/11、4/4、4/4。UI 739 过 11 跳，两端类型退出 0，各组有交集。后端长测初始差两件仅由新套件加载的 Q 测试，UI 开始差一件 Q 回放，核心套件按定稿复测。[对照原件](../../release-output/two-roles-1226-check/Q/baseline.txt) B37AE8B6D7DD 和 [层检查](../../release-output/two-roles-1226-check/Q/layers4.txt) 754E79D3AC8C 核清单与基线，既有失败和环境限制保留。未连实际模型或运行目录，未实测原单。交沟通转独立验收。

C 文档收尾仅移除 api-spec.md 尾部多余空行。[单件更新](../../release-output/two-roles-1226-check/C/docs-3.sha256) 2A6242C38CA1 以 263DACCE9CCD 替代 C 第二段该文档摘要。其余十件及 Q 候选不变。
