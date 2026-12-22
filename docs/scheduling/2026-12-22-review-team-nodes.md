# 专项规划与分组验收 · 节点交接

[沟通](../communication/2026-12-22-review-team.md)已记录三道闸门、开发打包和原单实测授权。复核 [P1.1](../planning/2026-12-22-review-team.md) 4D90F82EFE51、[绑定 P1.0](../planning/2026-12-21-review-binding.md) B3780F584676、[T1.0](2026-12-22-review-team.md) 8B7E9A9365F4、[B1](../acceptance/2026-12-22-review-team-b1.md) 35AF7B3E1975。基线 94a552ab，保留旧工作树中 8 件源码、4 件已改测试及 2 件未跟踪进展回放和测试，原主机 E7009A8F9E55。Windows，Node v24.22.1。只读 preflight-role 缺少客户固定的 .ans/project.json，沿用[工程法案](../../角色卡/项目管理/docs/project-rules.md)第一节第 4 条独立上下文、逐角色人工核验，不创建配置或机器日志。

按 T1.0 各行逐项排他，单独启动指令才授权对应节点和同名隔离证据目录。第一批预留 C 与 R 各自契约及自测、文档（C 与 P 同人顺序写编排文档）。其后按契约就绪情况滚动安排，最多两路。无工作角色获准操作原单、实机、旧包或真实凭据。B2 由沟通另交独立验收。

M 只读技术复核建议实施。共享解析默认维持原六字段，首次直交归一先于摘要。三端核请求源轮次，迟到时禁借当前轮。旧卡关联新作业保持旧契约。各组增量须核上次组摘要，先存后答并等交付收轮。

指派实卡与边界摘要（SHA-256 前 12 位）M 094ADDEB9CF4／A826205B587B，R 0DE109A0A6A1／082BEDE491D5，Pi DEA1347D8E8A／79AEED3E352A，Codex E20BB01E02D4／5FD7562B3645，Claude F2217F0AD1D7／1D9B9668D57E，G 33527ED1A230／E1B2F739EA38，U 89704083A2CC／99578261917E，Q 452CEE435B7F／9A2EBA3FC842，W DA6B1365F533／9FDD595795A1。

人事同步后核编排 75ABFFF24BA4／D60C064609B1、桌面窗口 83DF2BCD0A16／72B6811C123B。三补五扩已由人事核唯一归属，编排既有 init.ts 与 pm-reviewer.ts 的 MD/YAML 差异在本次范围外。两文件均不动。

## 接口交接

以下按属主反馈记录，作为调用方对齐依据，未作测试结论。

- **C → B、V、H、N、U** 共有 DurableExecutionContract.reviewTeams?: readonly DurableExecutionContractReviewTeam[]，每组 {id:string,duty:string,criterionIds:readonly string[]}。parseExecutionContract(input, { ...context, mode: 'direct-delivery' }) 启用并强制检查，缺省保持原六字段。B 在新且未签的首次简单规划解析前补固定单组，显式错值、重订、已存不补。组号按 Worker 的 2–64 位格式且排除保留和实施 ID，职责沿用 1024 上限。验收按契约原项序。
- **R → S、V、F** VerifierBoundSessionBinding 在旧七字段 version:3 上增加 rule:3、teamId:string、contractDigest:string。VerifierBoundReviewToolArgs 四查去 items、提交去顶层 id。VerifierReviewEvent 含 VerifierBoundReviewEvent 和 VerifierLegacyReviewEvent。新事件所有 phase 的 sourceTurnId 必须等于外层 SessionEvent.turnId，旧事件无此字段。S 核版本、绑定、轮次及签收后再补内部项号。
- **R → A1、A2、A3** options.verifierReview?.rule === 3 判新。ToolExecutionCall 顶层 verifierSourceTurnId?:string 只传已在可信请求或响应归属确认时保存的原始核心 turnId，禁止从模型参数或处理时的当前轮取值。confirmPrompt、reject 传真实来源轮次。confirmVerifierDelivery 保持私有 replyId 关联。异轮和无来源不得给当前组记拒绝或空转。按 B1 的 A1、A2 特测迟到调用。

## 开发交接

- C [契约](../../release-output/review-team-1222-check/C/contract.txt) 8922DD7C5EB9，9/9，[定向严格类型](../../release-output/review-team-1222-check/C/tsc-direct.txt) exit 0。P 现有会话保留完整绑定，规划只读。首次沙箱硬链接 EPERM，[隔离复跑](../../release-output/review-team-1222-check/P/isolated.txt) 02873F7973A5，79/79。组合后按影响重测。编排不改现有透传，新增交接需要 P 时续接。
- R 初轮类型检查暴露七处下游调用点，见[初检](../../release-output/review-team-1222-check/R/01-initial-tsc.txt)，由 S、A1、A2 各自适配。按 T1.0 预留 V/B/L 的模型、四件服务、三件自测，S/F 的会话及证据和自测，桌面文档仅 H 主笔。

## V/B/L 提供给桌面主机的接口

- 新单 value.reviewRule===3，所有新作业 job.reviewRule===3。迁移旧单保持原 value.reviewRule 缺省，新验收作业 job.reviewRule===3 且 job.reviewSourceId=原 job.id。DirectDeliveryService.reviewTeams(value,job) 返回 readonly {id,duty,criterionIds}[]，无分组迁移固定 review-all。job.exploration 沿原 cast，DirectReviewProgress.rule?:2|3，新增 teams?:DirectReviewProgress[] 仅聚合，组原始记录 rule:3，binding 为 VerifierBoundSessionBinding。
- S 在 modify 回调内调用 DirectDeliveryService.mergeReviewTeam(current,job,state,previousSeal?:string) 初始 undefined，增量上次组印章，自动生成 job.exploration 聚合和封印。聚合 binding 取首组，fingerprint 为各组 [teamId,fingerprint] 数组 receiptDigest，pending/rows/submissions 契约序，首次未存组保留 pending，重试时完成组保留原 attempt/deadline。
- H 旧卡用 DirectDeliveryService.verifierBindingCandidate(value,job):boolean，加 DirectReviewOffer 联合分支 {binding:{rule:3,seal:string,previousSeal:string},label:string}，仍 retry 传 jointPublication=第二次 seal。N/H readPlan 第 5 参 'initial'|'revised'|undefined，初次普通新单 initial，专项及重订 revised，旧单 undefined。readChangeReview 第 5 参 'revised'|undefined。U planning.contract.reviewTeams? 同契约。首次省略固定 {id:'review-all',duty:'独立核验全部验收项',criterionIds:...}。
- N/H 规划约定 job.planningRound?:DirectPlanningRound={inputDigest:string,deadline:number,branches:DirectPlanningBranch[],seal:string}。DirectPlanningBranch={id:string,question:string,status:'queued'|'active'|'done'|'failed',startedAt?:number,endedAt?:number,turnId?:string,response?:string,detail?:string}。在原 modify 回调内 DirectDeliveryService.savePlanningRound(current,job,round:Omit<DirectPlanningRound,'seal'>,previousSeal?:string):DirectPlanningRound 自动核上一次 seal 返回新记录。只允许 active planning job、未存 job.response，首次可含 queued 或 active。终态不可改，允许 queued/active→failed 资源不足等。N 自行按输入计算 inputDigest 及检查重启。

- V 补充。聚合 stop 取契约组序首个不安全停因，否则首个 runtime。只有未完成组均安全 runtime 且非迁移才 safeToRetry。旧单源作业 status='done'，reviewReplacementId 指向新作业，保留 stop 与原始证据，新作业 reviewSourceId 指源，决定 verifierBindingRetry 绑定。返工后续新验收作业 job.reviewRule===3，单组按同一决策延续。

## S/F 提供给 H 的接口

H 引入 direct-delivery-review-teams.ts 的 runReviewTeams({value,job,evidence:snapshot.evidence,fingerprint,sameArtifacts,guard,save,refresh,run}) 返回 Promise<DirectReviewProgress> 聚合。job.reviewRule===3 独立分支。
- guard:()=>void 复用原 guard，deadline 用 job.reviewDeadline。save:(update:(current:DirectDelivery,row:DirectJob)=>void)=>DirectDelivery 在 #modify 内核 expected 更新 expected。
- refresh:()=>Promise<SessionEvidence> 同原，组内频繁刷新可不调 verifyReview，S 组内自核，最后仍 refresh 且 verifyReview。run:(session:ReturnType<typeof reviewSession>,onStart:(turnId:string)=>void)=>Promise<unknown> 封装现有 watchJoint #runRole，onStart 传 turnId 即可，lease 整个 runReviewTeams 期间管理。
- 成功 #done 内分组不再 storeReview，保留已落盘聚合。报告直接用 verifyReview(value, latestJob, snapshot.evidence, fingerprint) 重放，取最新 task/job。R1、R2 调 direct-delivery-session-review.ts 导出 replayBindingConflict(value,oldJob,evidence,fingerprint) 返回 {rule:3,seal,previousSeal}，按旧 job 调 snapshot，V 服务另核候选。在 #verify 及 #replayReport 引用原有 verifyReview 自动支持新分组。

## R 运行时证据

R [三套隔离测试](../../release-output/review-team-1222-check/R/05-tests.txt) 34/34，[定向类型](../../release-output/review-team-1222-check/R/06-r-tsc.txt)通过。统筹核对[候选清单](../../release-output/review-team-1222-check/R/08-candidate.sha256) 5E7B4A297947 的 10 件相符。三端调用须另核。
S 补充 H 的 catch 交接。#modify 对分组不得用 stopReview 或 storeReview 直接改聚合。state?.attempt===job.attempt 且 reviewProgressValid(value,job) 时调用 direct-delivery-review-teams.ts 的 stopReviewTeams(value,job,reason,error)，再读 reviewOf(job)。S 接受全局 snapshot.fingerprint，内部算聚合。
H/N 注意。仅首次未签且简单的规划可 readPlan(..., initial)。专项清单整合后的复杂规划、正式重订和既有分组版再次规划均严格用 revised，不得缺组。旧在途按旧版。H 旧卡 retry 传 stamp.binding?.seal ?? stamp.recount!.seal。用同源并发样本核乱序输出最终只存一份契约。

## 后续预留

[V/B/L 首轮](../../release-output/review-team-1222-check/V/target-2.txt) 6B7BE083A262，5/5。[类型复查](../../release-output/review-team-1222-check/V/types-second.txt) 剩 H、A1、A2 各一处。S/F 已有分组会话和主机交接端口。按 T1.0 预留 H/N 的桌面主机、专项规划、桌面文档及相应自测。三适配器 A1、A2、A3 按表独占各自文件、同名证据目录和本角色文档。四槽按就绪分批，未收到单独指令不开工。

## H/N 给 Q 的专项样本约定

- 主规划提示 [planning:lead]，简单直接契约，复杂仅 {"specialists":[{"id":"ui","question":"..."},{"id":"api","question":"..."}]}，2–4 人。专项提示 [planning:specialist] 与单行 JSON {"id":"ui","question":"..."}，只回 {"advice":"...","basis":"...","openQuestions":"..."} 三个非空字符串。整合 [planning:integrate] 与有序分支，正式契约必须含 reviewTeams。重订沿原 kind=change 封装，初问 answer/clarify 不展开。三种提示标记只在相应轮次出现。
- V/B/L [定向自测](../../release-output/review-team-1222-check/V/target-final.txt) A535C4AE62B3，6/6，覆盖分组契约、原单两次旧账、唯一决定、新作业、乱序合并和规划分支持久化。H 联调需取最新 job 的 verifyReview 返回值，正式 session.teams 标记复用，原卡先判 verifierBindingCandidate 再 replayBindingConflict。首次准入与迁移后的历史校验分开。

- S/F [隔离复测](../../release-output/review-team-1222-check/S/review.txt) B3018F5EA93B，88/88。核[清单](../../release-output/review-team-1222-check/S/manifest.txt) 0179B09277A7 的 6 件自有文件相符。受控模型使用冻结片段与模拟回执，计划 2、实际 2、峰值 2，覆盖同调用号、跨组拒绝、旧轮未见的无引用请求、整组复用、安全重试与 R1 旧两次封存记录。
- H 确认原卡续验决定还需在重新认领时比较授权。V 同范围续接，将 authorizationDigest 绑定至原单续验决定及历史封印，H 在预览、决定、认领、重放和写回核项目与来源授权。V 的[定向复测](../../release-output/review-team-1222-check/V/authorization.txt) 0FAAA2CFFA84，6/6，统筹复核[清单](../../release-output/review-team-1222-check/V/hashes-authorization.txt) 0EBE039A0711 全部 9 件相符。组合需重测新依赖，实机仍未测。

## 联调分配

T1.0 H/N 自测同源、双专项乱序、缺口降级、重启、双组并发提交送达、旧卡首项两次暂停及并发决定。Q 独立测试预留本角色 T1.0 四对套件及本角色文档和 Q 证据。优先专项撤权、重订及超时、模块集成、混合返工与复用、27 项旧卡及授权变动，再按 B1 逐条核交接与补组合回归。旧测试用原版身份留作兼容对照，不能降低断言。A1–A3 核实际适配器证据，按受控调用与在线模型分列。桌面 UI 和 shared-code 另按 T1.0 各自预留，先定中英文所需字段再按需更新守卫和渲染构建。

## 运行时适配器

- A1 Pi 首轮发现 SDK 出站丢掉顶层额外字段限制，已仅对新规则恢复，并按已核原生响应保存调用归属。首轮脱敏采集异常，保留记录后复跑。最终[六套隔离测试](../../release-output/review-team-1222-check/A1/08-suite.txt) 34F4B12611E6，75/75，[定向类型](../../release-output/review-team-1222-check/A1/09-type.txt) 397BFBDAC908 通过，[清单](../../release-output/review-team-1222-check/A1/10-candidate.sha256) CE99B6C6EA06。验证真实 SDK 序列化，响应受控。

## H/N 主机与首轮联调

- H/N [主机两套](../../release-output/review-team-1222-check/H/10-full.txt) F12F4BF4F573，155/155。首次完整测试 7 败，已修订显式分组样本、原生授权判断与初始超时。补充分支中止及授权切换后[定向](../../release-output/review-team-1222-check/H/16-final.txt) AF31CA70DA5B，4/4，[清单](../../release-output/review-team-1222-check/H/candidate.sha256) 06029BDC3093。受控专项与验收各自实际 2 人、峰值 2，原卡合成迁移后只写隔离目录。旧记录未存原始授权戳时从首次有效预核开始固定，决定时持久化。
- Q [首轮](../../release-output/review-team-1222-check/Q/team1.txt) 暴露跨组联合证据并发误判递归，交 H 在原范围返工。另一场景 AC-4 夹具行为描述与证明不符，保留断言改正样本，[复测](../../release-output/review-team-1222-check/Q/mixed2.txt) 校验双组乱序、返工和补证各一次、整组复用零会话。
- [桌面与编排首轮](../../release-output/review-team-1222-check/Q/desktop.txt) 1382 项，1365 过、2 跳、15 败。四项桌面旧失败另核对。其余 11 项编排样本用旧契约创建新记录，交 P 在原范围调整，禁止放宽生产校验。重测按最终候选交接。

- A2 Codex 动态工具和 Chat 在调用回交时携带原始轮次，缺少核心源轮次拒开。受控[三套](../../release-output/review-team-1222-check/A2/04-isolated.txt) 中 65 项通过，另 1 项 Windows 链接受限[单独重跑](../../release-output/review-team-1222-check/A2/05-symlink.txt)通过。合计 66/66，[主工程类型](../../release-output/review-team-1222-check/A2/03-typecheck.txt)通过，[候选](../../release-output/review-team-1222-check/A2/06-candidate.sha256) C79273A6C454。
- Q [第一轮证据](../../角色卡/测试/docs/change/2026-12-22-review-team.md)旧样本 15/15、专项 5/5。模拟 27 项旧卡累计 5352/9954 字节，1 人轮换 2 会话，核并发决定仅一次和临时目录两份实物。与真实 68410 字节及实机送达分列。

## 返工证据

H 在联合来源以当前异步调用链的祖先记录判断递归，保留每次授权核对。并发兄弟可独立重放。重测 [Q 组合](../../release-output/review-team-1222-check/H/18-q.txt) 7/7、[主机](../../release-output/review-team-1222-check/H/19-desktop.txt) 13/13、[类型](../../release-output/review-team-1222-check/H/20-types.txt)通过。未单列新循环依赖实测。复核[更新候选](../../release-output/review-team-1222-check/H/candidate.sha256) A465AAEC6A57 的 14 件、A1 的 13 件和 A2 的 7 件相符。

P 两个编排夹具显式提交新组、预置独立旧 V3 账本，未动生产校验。重测[两套](../../release-output/review-team-1222-check/P/grouped-final.txt) 75A21EF92148，27/27，[严格类型](../../release-output/review-team-1222-check/P/grouped-types-final.txt) 3EB2C0F34B28 通过。Q 后续按新组合复跑。

## 三端收口和渲染

A3 Claude 由已核 PreToolUse 保留原轮，复核 MCP 参数和签收。沙箱联接受限后[隔离复跑](../../release-output/review-team-1222-check/A3/07-suite.txt) D517CBB6C89D，146/146。[定向类型](../../release-output/review-team-1222-check/A3/06-types.txt)通过，[候选](../../release-output/review-team-1222-check/A3/09-candidate.sha256) C0DE0B9C3049。随包 SDK 和 CLI 在本地受控 HTTP、模拟凭据下执行，不代表在线模型。

U [双语组件与本地化](../../release-output/review-team-1222-check/U/test-final.txt) 30/30，渲染类型与构建通过。Vite 保留主脚本大小和决策中心模块分包提示。[候选](../../release-output/review-team-1222-check/U/candidate.sha256) DE2288C58426 的 8 件及[新渲染产物](../../release-output/review-team-1222-check/U/dist.sha256) A8976F632891 的 4 件已核，脚本 index-BbQDTLM9.js，0DC65094C394。复用已有本地化键，Q [守卫及双语检查](../../release-output/review-team-1222-check/Q/guard.txt) 24/24，无 G 写入。

W 按 T1.0 排他预留新包及证据目录，先只读清点旧包与新渲染输入。明确收到组合候选及统筹指令后才制包和隔离启动。

## 组合候选

统筹从 Git 枚举 app、src、test 已修改和未跟踪文件，对照[起始清单](../../release-output/review-team-1222-check/Q/combo-start.sha256) D936A45B992096A6CA53608CA9CFA75952D6FEA68A79BD391074734622EAD1B4 共 52/52 一致，分别为 15、16、21 件。Q [交接比对](../../release-output/review-team-1222-check/Q/handoff.txt)另核 U 的 4 件 dist。S 早期使用的 3 件服务和模型依赖已变，以本轮结果为准。命令及退出码见同目录同名 .cmd.txt 与 .exit。

- [直交四套](../../release-output/review-team-1222-check/Q/four.txt) DB11E8C4CED3，23/23。含修复后的联合并发、专项、混合返工与复用、旧卡独立 27 项样本。
- [界面、契约和会话](../../release-output/review-team-1222-check/Q/ui.txt) 4F99950753AE，590 过、11 跳、0 败。[三端追加](../../release-output/review-team-1222-check/Q/adapters.txt) 312 过、1 跳、0 败。不同批次覆盖可能重叠，不叠加。主工程、渲染类型、差异检查及[分层](../../release-output/review-team-1222-check/Q/layers.txt)通过。分层沿用直交对共有执行契约解析助手的复用口径。

- [桌面回归](../../release-output/review-team-1222-check/Q/desk.txt) 4CD61251B377，1383 项，1377 过、4 败、2 跳。编排 11 项已过。对照[前版](../../release-output/review-progress-1221-check/Q/t3.txt)与[本次汇总](../../release-output/review-team-1222-check/Q/summary.txt) DEBE93D9ACF5，创世授权、ShellGate、demo 停止、preload 四项的路径、测试名、报错及期望实值均相同，保留失败。跳过项不计通过。
- 联合消费样本专项 2 人、峰值 2、执行交叠 24 毫秒。验收 2 人、峰值 2、交叠 2366 毫秒。整组复用样本 entry 无新增会话。模拟 27 项两次留卡后经原授权决定关联一次，单人 25+2 轮，换授权拒绝。受控样本不代表原单运行结果。
- [最终 52 件](../../release-output/review-team-1222-check/Q/candidate.sha256)与起始完全一致，[检查前](../../release-output/review-team-1222-check/Q/tree-start.txt)和[检查后](../../release-output/review-team-1222-check/Q/tree-final.txt)枚举的 1478 件 app、src、test 清单同为 44EC442AA374。W 已收到同候选装配指令。独立验收按 [B1](../acceptance/2026-12-22-review-team-b1.md) 及上述 T3 证据另判，未放行正式实例或真实工单。

## W 独立包及交接

[Windows 新副本](../../release-output/review-team-1222-win/win-unpacked/)仍为 2.4.0。统筹逐件复核 31 件变更源码和 4 件渲染产物，35/35 与冻结清单一致。[全包清单](../../release-output/review-team-1222-check/W/candidate.json)和[隔离启动后清单](../../release-output/review-team-1222-check/W/post-smoke.json)均为 969F519E362F5503829568638F223EB1455A14E3D56E7B200C8C715FBF027B18，共 17412 件。主机 A1EF60BF15FF，渲染脚本 0DC65094C394。首次预计清单 35 条仅 JSON 键序不同，字段排序一致后深比较相符。[旧包复算](../../release-output/review-team-1222-check/W/old-after.json) AC61C81592CE 未变。

[装配报告](../../release-output/review-team-1222-check/W/report.md) 4E22425FC685，[证据索引](../../release-output/review-team-1222-check/W/evidence-sha256.csv) ECC502FA3E0E。隔离界面 19/19，加载 23 件并显式导入 5 件适配器，28 件路径与摘要相符。357 份依赖清单、16701 件依赖及构建输入相符。Codex 临时目录无法创建 PATH 别名，版本查询正常。

各工作节点已停止写入。以同版 P1.1、T1.0、B1、Q 清单及[逐项对照](../../角色卡/测试/docs/change/2026-12-22-review-team.md) 7E2B7F1C6C42、W 清单和报告交沟通转独立验收。未操作正式实例、真实工单、真实凭据或发布。正式加载、原卡资格、实际人数、返工和送达以实机另证为准。
