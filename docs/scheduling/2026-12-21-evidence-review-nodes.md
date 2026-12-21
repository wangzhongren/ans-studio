# 逐项审证 v3 节点交接

[沟通](../communication/2026-12-21-evidence-review.md)记录已确认实施。[P1.1](../planning/2026-12-21-evidence-review.md) 407A523EF459、[指派 E1.0](2026-12-21-evidence-review.md) 6064730F6D1B、[B1](../acceptance/2026-12-21-evidence-review-b1.md) 97D960A8FECE 实查一致。T3。基线 1fe3ffa5 含 D 组未提交改动。只读 preflight-role 缺 .ans/project.json，沿项目法案核实卡，不补造配置或机器记录。仅隔离，本轮无真实项目、旧单、决定或发布授权。

## 预留与顺序

写集逐项严格取 E1.0 表中对应行，职责间排他。M 只读集中审核，R 与 V 先对齐契约，A1 至 A3 各自消费 R，P 对接 R 与 V，F、S、H 分别取证、会话与主机，H 独写桌面文档，Q 独立组合实测，G 按需。每个节点仅本人可写自身证据目录，交给其他节点只读。同写者返工串行。以本轮启动指令为个人授权，其余写集不随之下发。

实卡摘要（role-card.md／boundary.md 各前 12 位）M 094ADDEB9CF4／A826205B587B，R 0DE109A0A6A1／082BEDE491D5，A1 DEA1347D8E8A／79AEED3E352A，A2 E20BB01E02D4／5FD7562B3645，A3 F2217F0AD1D7／1D9B9668D57E，Q 452CEE435B7F／9A2EBA3FC842，G 33527ED1A230／E1B2F739EA38。

人事同步后按 role-card.md、boundary.md、boundary.yaml、changelog.md 顺序，编排 CFBFE2B5FB2F／4052D5DD6FDD／3FC5925FEA54／4715C4EA788C，桌面窗口 35654C5C14FA／F17174E122E9／6B4D49A82CA6／16B060E8AE69。preflight-role 同上。M 对照三份确认文档与现有接口建议按计划实施。新增交接经 Service 公开入口，适配器逐次证明真实传输，冻结摘录只在签收后生效。各方案以确认版为准，经作者反馈核对接口。

原工作树已有改动 SHA-256 前缀。桌面 direct-delivery 及其 session-evidence、session-recovery、session.json、session 依次 B8190B8E82E7、685E5265CBED、60DFB66DFE82、9F5F79B3E4FE、69662ACC9FBE。直交 Model、job-state、public 为 3786494725CD、F3D163F9F514、F38F8C4437DB。桌面应用 acceptance-dispatch、acceptance-evidence、direct-delivery 测试为 A36E1B27312E、B19E0D18561A、223FDE0DEACE。测试 verifier-session-mcp、verifier-session-replay、verifier-session.test 为 636FFE58D030、DB918A874DB2、32CA887CB15E。

## R 与 V 接口提案交接

R 交 A1–A3、S、P。VerifierSessionBinding 七字段，version 2 或 3。v3 单独 SessionEvent.verifierReview，外层 turnId。prompt 事件有 binding 和完整实发本轮用户消息 SHA-256 promptDigest，经主机与本轮原包比对。rejected 给 binding、callId、category（lookup、submit、other）及错误码。request 和 delivered 沿原字段及回复方式。VERIFIER_REVIEW_TOOL_NAMES 仅 list、search、read、receipt、submit 原专用工具，VerifierReviewToolArgs 提交增加 blocked，detail 写冲突、依据和待决事项，refs 必填。适配器 RuntimeProviderOptions.verifierReview 的 confirmPrompt(turnId, actualText) 每轮拿到实际接收后的模型响应时且处理工具前调用，reject(turnId, callId, toolName, code) 传本地拒绝。后续工具结果在新响应到达后才 confirmVerifierDelivery。禁止同批预交。以实际 Model 和交付为准。

V 交 P、F、S、H、Q。新单与作业 verificationVersion=3，verificationFormat 增 v3，报告 session.version=3。P 经 Service public 提供 workerEvidence(text,value,job)，H 在有效 workerReport(text) 基础上保存 job.evidence。格式每项 {id,detail,files:[{use:'implementation'|'assertion'|'call'|'evidence',path,line,end,module?}],runs:[{entry,channel:'stdout'|'stderr',text}],gaps?:string[]}。candidateProofs 兼容 2 和 3。v3 DirectCriterionProof.hints 仅放已核线索，runs 的 proofId 对应执行证明，F 再核冻结字节与范围。sessionVerificationReport 保持原签名，v3 自动汇总。blocked 不进报告。job.exploration 兼容旧字段，v3 另记预算与受限重试。以实际 Model 和交付为准。

V 交 S/H/P。DirectReviewProgress 存 job.exploration，含 version:3, attempt, deadline, fingerprint, binding, seal（同 v2）, pending:string[], submissions, rows, summary?, packages:DirectReviewPackage[] 每项包 {id,digest,bytes,attempt,delivered:boolean,turnId?,requestId?,callId?}（已签收必有 turnId），budgets:Record<string,{bytes,lookups,calls,stalled}>，stop?:'runtime'|'timeout'|'budget'|'input'|'tools'|'delivery'|'canceled'|'revoked'|'stale'|'blocked'，safeToRetry?:true 仅已证实安全且无在途，blocked?:{id,detail}。S 扩展 calls/delivered 等私有细节。Service.modify 首次或重试认领事务设置 job.reviewDeadline=Date.now()+600000，H 复用。显式 retry 经 DirectDeliveryService.verifierReviewRetry(value,job) 检卡后重放实物，decide 原末参传 progress.seal，存 job.verifierReviewRetry:{approvalId,previous:DirectReviewProgress}，重试认领前保留旧 exploration，新尝试 attempt=2 复制原预算和已判项，旧待验引用禁用。P 转发 Service public 的 reviewProgressValid(value,job):boolean 供 S/H 重放核验，卡沿用原 recovery 编号。

已核 R 与 V 的 Model。R 导出 VERIFIER_REVIEW_REJECTION_MESSAGE 为固定拒绝反馈，供 S 计字节、A 统一回复。V 进度 reused?:string[] 仅标同契约同证明且重放通过的普通复用项，免新包。重试已判项复制 packages 和 budgets。每项每次尝试最多一个包，digest 为 64 位小写 SHA-256，bytes 实发，签收必有 turnId，工具包另带 requestId 和 callId。v3 sessionVerificationReport 第四参仍传字符串，使用服务自动汇总的返回 summary。所有真实 start 新单均须标 v3，旧单夹具需要时预置隔离测试账本旧记录，保留原版断言。

P 已核 Service public 导出，经原 Pipeline 暴露 workerReport、workerEvidence、reviewProgressValid 等。V 新单 direct-UUID 的 UUIDv8 位用于防删标降级。服务认领时设 reviewDeadline，H 不手动设。v3 认领后首次进度前重启按原期限同 attempt 恢复，不明在途停卡。仅首次认领显式重试且 job.verifierReviewRetry 已存、原 attempt=1 时递增到 2。重试要求原 recovery 卡、首次 failures 一条且发生在期限内、清除 job.sent，无租约、原包全签收、核实物传 progress.seal。技术停卡只可在原权限内 retry、revise、cancel。

V 补充，reviewProgressValid 可核 queued 及 attempt=2 首发前旧 exploration 封存窗口。所有已收行除 reused 外至少一个已签收包且 budget.calls>=1，summary 只在 pending 为空时取 Service 返回值，故障保留已判项与全部原 budgets/packages。

F 对 S、H、Q。evidence.packageFor(id,binding,saved) 返回 {packet,pages}，packet 是 JSON，包含 id、criterion、progress、excerpts、refs、gaps 等。签收后才将 pages 加入 delivered。prepare 补查限本项，S 核当前项。submit、report、reuse、replay 沿原路径，blocked(args,pages) 核待决引用。重试删除未决项 pages，保留已判项。材料齐备时可提交 packet.refs。

S 交 H/Q。direct-delivery-session-review.ts 提供 reviewOf(job)、beginReview(value,job,evidence,fingerprint,sameArtifacts)、storeReview(job,state,sent=false)、verifyReview(value,job,evidence,fingerprint) 审批、恢复、刷新前重放得到报告或 undefined、stopReview(state,reason,safe=false)、reviewSession(state,evidence,refresh,save) 返回 {prompt,verifierReview,rotate}。H 复用 v2 guard/save/refresh，先 beginReview 和 save，未齐未停时每次 reviewSession 后 save(true)，再 #runRole 传 prompt、verifierReview、onStart 等，仅 rotate() 时在原期限内继续。停卡清 sent，H 用最后持久态 stopReview 和 storeReview。明确安全运行时失败 safe=true 仅限无在途等原条件。Q 模型输入 DirectRoleInput.verifierReview 有 binding、exchange(event,turnId)、settled()，每轮 prompt 事件先匹配真实完整消息 SHA-256。首问末行 JSON {packet}，后续 {accepted:id,packet}，项间换会话 {accepted:id,rotate:true}，齐项 {accepted:id,complete:true}。签收只靠适配器。重启在途不明停卡。

S 补充。reviewSession 另返回 started(turnId)。H 在 onStart 内先 started(turnId)，再 save(true,turnId)，首问前安全失败不记包。Q 先调 onStart。取消、撤权、超时用 stopReview(state,reason)，其他用 S 的 reviewFailure(state,error) 在持久态判停因和是否安全，随后 storeReview(job,state) 清 sent。仅有 replaySafe 明确依据的临时模型请求故障且无在途、有余额才允许重试。

## 节点证据

路径相对 `release-output/evidence-review-1221-check/`，摘要为 SHA-256 前 12 位。Windows、Node v24.22.1，属主测试与独立验收分列，组合时以最新依赖重测。

- R `R/06-hashes.txt` 46532037FFFA。核心受控工厂 43 项通过，主类型、范围差异通过。原生调用号缺失分配独立号，无法据此识别跨轮重放，三端须以实际传输核对。
- P `P/manifest.txt` 34F5E161DF19。四套 79 项通过，主类型、范围差异通过。受控审批与会话，Python 进程及审计实测。
- V `V/manifest.txt` 5B606427F01A。首次沙箱硬链接 EPERM，授权隔离复跑 68 项通过，含 4 项 v3。主类型、范围差异通过。
- F `F/candidate.json` 05B6D12DE611、`F/checks.txt`。硬链接受限后隔离重测 29/29，含无定位、跨项、篡改、联合实物，主类型通过。
- S `S/candidate.json` 3310CB049ECC、`S/checks.txt`。47/47 含 7 个 v3 受控取证端口用例。早期本节点和 H 在途类型失败保留，最终当时类型及差异通过。
- Q 首轮 `Q/q5.txt` 5D6737971EAF，受控模型和模拟审批，真实文件与命令、审批写回链。19 项 3061ms、一次启动、19 次提交、零补查。双模块与撤权通过。`Q/t3.txt` 493AECBD27D2 首轮 1378 项、1322 过、54 败、2 跳。H 旧夹具及混版保护需修正，待全组合复测，此处不判通过。
- H `H/manifest.txt` 28DF3C6C28BA、`H/14-candidate.txt` 5E9899A39422。旧夹具改为预置隔离账本，混版只读停卡，禁止动作，不改原账。保留 04 首次失败和 10 中断记录，13 定向终测 6 项通过，主类型、范围差异通过。Q 重测三套。协议中文原句未更改，G 未触发。
- A2 `A2/manifest.txt` F5D301B96E04。Codex CLI 0.162.1 与回环受控 Responses、Chat，沙箱内首轮超时及 EBUSY 已记录。隔离复测 163 过，1 个既有 POSIX 跳过，新增 23 个全过。HTTP 503、断流均不再自动重发。主类型、范围差异通过。
- A1 `A1/manifest.txt` 0C31CBE09A33。Pi SDK 1.1.0 受控 fetch 和 SSE，6 套 85 项通过，主类型、范围差异通过。断流 SDK 初测 4 次请求，关闭 v3 自动重试和压缩重放后为 1 次。换会话由夹具触发。
- A3 `A3/manifest.txt` 432F655CE5D7。Claude SDK 0.3.299、随包 CLI 及 MCP 接本地受控 HTTP，含首包、45,057 字节后包、补查、混合拒绝、同批预交、换会话、删改、中断、取消及 503 单次。沙箱 junction EPERM 后隔离复测 144/144，主类型、范围差异通过。
- Q 反例 `Q/q7.txt`、`Q/q8.txt` 发现混合返工补证时，已撤回的旧报告被当成当前审证，误投只读卡。H 复现，按有效返工决定和在途批次收窄历史判断，桌面与 MCP 同步，保留无授权变化和混版拒绝。见 `H/21-repair.txt` 3CF254680330、`H/20-candidate.txt` 495A933FB9E4，定向 13/13、主类型及差异通过。Q 去除诊断等待复验 `Q/q9.txt` A8F384C49A4D，8/8 含 19 项、联合、撤权、混合、待决、预算、中断、重试。19 项该轮 3315ms，一次启动，零补查。

## 交 B2 的组合候选

T3，按本文开头的 P1.1 与 B1 交独立验收。冻结[原始清单](../../release-output/evidence-review-1221-check/Q/final-candidate.sha256) `EBFB85C0E958DE6977A066190908E80282499E2C7E79548510C4ED6C10642704`。Q 统计脚本的[清单](../../release-output/evidence-review-1221-check/Q/candidate.sha256) `9DE4D6AB40CA93648FAEF1D78133ECDB6121CA4881229DDE840E234F81124480` 排序和换行不同。两份记录逐项集合相同，统筹复算当前源码、测试和未跟踪文件 47/47 均相符。清单含原有 D 组文件，前述原摘要未变者不算本轮写入。对照 E1.0 排他表及人事清单无新增写集。

- [Q 终版汇总](../../release-output/evidence-review-1221-check/Q/summary.json) 695B70B5A28D 按日志列源文件、测试签名和统计。[终版 11 场景](../../release-output/evidence-review-1221-check/Q/q12.txt) 17A95C6E8836 全过。19 项样本认领到结算 3465ms，1 次启动、19 次提交、零另取包、零目录、零搜索、零补读，73 引用，新增输入 51645 字节，最大单次 3776。启动 4.66ms，签收 1403.31ms，受控判断 1.67ms，重核及保存 1661.53ms，结算及轮询 139ms。实际执行 node exercise.cjs，退出 0，写回 exercise.cjs 与 rate.cjs，回执摘要前缀 1ecda81bd085。另测 19 项两会话切换、双模块真实联合和撤权。受控模型、模拟审批，未测在线模型速度或正式项目，未构建、发布或替换客户端。
- M 复核接口和相关属主反馈，建议保持连续四次无进展停止规则。[q10](../../release-output/evidence-review-1221-check/Q/q10.txt) 9/10 中纠正样本先错项、搜索、拿命中伪交，再读首包已有原文，第四次无新证据即停。Q 将首包未给出的第 1 行用于[有效补读](../../release-output/evidence-review-1221-check/Q/q11.txt)，10/10，随后将重复原文单列为触限反例并在 q12 同验，未改产品计数。
- [桌面等回归](../../release-output/evidence-review-1221-check/Q/t3c.txt) 1384 项，1376 过、6 败、2 跳。4 个失败与[上轮对照](../../release-output/verifier-id-1221-check/Q/summary.json)同测试、位置及错误，包括创世授权、ShellGate、demo 停止和 preload。另 W10 回环 HTTP 出现一次 ECONNRESET，父子合计两败。前轮 t3b 同项过，定向复测 5/5，[整文件复测](../../release-output/evidence-review-1221-check/Q/chief.txt) 62C8EF5F3CD9 为 66/66。保留失败，不能称原轮全绿。[H 最终测试文件](../../release-output/evidence-review-1221-check/Q/h-final.txt) 0E7EAAE8BE61 为 53/53，覆盖混版拒绝与原始账本不变。较第三次清单仅 H 该测试及 Q 两个用例文件变动，均已复跑。
- Pi 和 Codex 合集 548 过、2 败、2 跳，两个 Pi 链接权限失败与旧对照相同。Claude 144/144。Electron 11 过、1 个同基线失败。UI 457 过、8 跳，会话 110 过、3 跳。[分层差异](../../release-output/evidence-review-1221-check/Q/layers2.txt) C5EC4B473876 无新增违规，仅说明增量。主工程与渲染类型、差异检查通过。既有失败和跳过均未计通过，合并候选交独立验收判断。
