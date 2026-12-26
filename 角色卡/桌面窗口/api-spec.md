# 桌面窗口 API 规格

## 普通直交由执行验收（P1.1）

桌面与 MCP 新单固定 flowVersion 为 two-roles。首份及正式修订契约的 reviewRisk 含 payment、access、migration、requested 四个布尔值和单行依据 basis。任一为真或有联合声明，reviewMode 为 independent，整单分组。其他单为 execution，不传 reviewTeams。

状态与结果的 review 给出 mode、risk、judge、judged、total、active，阻塞时带 blocked。MCP 的 scope 列契约摘要、验收项编号和工作项属主。普通单 joint 为 false，已生效联合单保留联合详情。决定摘要继续绑定批准对象和许可代次。报告 judge 为 convener 或 verifier。历史单保留原接口。

executionRule=1 时以 executionReview=true 调用只读 convener。每批记录实际 turnId、提示和回交摘要、已发送的行段、引用及结论。执行报告使用 execution 绑定作业、版本、修订、契约及封条，不生成独立会话收据。审批、补证、返工及送达前按原件复算。

## 直交恢复与原卡接管（P1.0）

直交宿主接收同步 `onObservation(fact)`。运行时在清理前给出已核的失败，主机按当前授权和作业租约或卡片代次保存，先记不可重发。清理期间中止，仅核实仍属本次调用的记录，补停因为 cancelled 或 deadline。迟到回调不能把它改为成功，观察记录也不能证明已停稳。其余终态和重发前的确认仍走 `onFailure`。

见[实施记录](docs/change/2026-12-26-delegation-recovery.md)。主机向各次直交角色调用传入 `modelRecovery`。规划主轮共用初始总期限，专项分支使用原提前截止时间。代决策接口的同名参数为工厂，每次纠正另分配 callId，共用原十分钟总限。每次恢复等待前和终态以运行时闭集事实落账，保存失败抛错。接口返回 `onPending(notice, unsafe?, stopped?)`，副作用未明时传 true，不得转交 MCP。部分文本导致不可重发时，只有运行时确认纯模型已停、角色会话已隔离且故障与原记录一致，才传 stopped 并在结束审计绑定 stoppedCallId。未绑定或错号不得接管。

工单视图和 MCP 状态的 `modelFailure` 含故障事实及 callId、runtime、role、stage、next。next 取 waiting、recovered、decision、manual、storage、inspect。旧卡没有具体原因时不推断。卡片 `delegation.retryable` 明确为 false 时不开放重试。查询可需再次读取以等待原件核验。只在本次 options 含 retry 时以相同客户端和授权、最新摘要明选。重试代决策依旧用 retry-delegation，不直接产生决定。

## 引用纠错与按组静默（V3，reviewRule=3，ackRule=1，receiptRule=1，feedbackRule=1）

[实施记录](docs/change/2026-12-22-review-feedback.md) · [证据](../../app/desktop/direct-delivery-session-evidence.ts) · [主机](../../app/desktop/direct-delivery.ts)。本节适用于新作业和获准续验的第二次尝试。旧组、旧消息、原材料和封印按原规则重放。

- sessionEvidence 第八参为 feedbackRule。真正可纠正的提交错误通过 Error.issue 回交 kind、field、reason、action。field 使用原数组的零基下标。行从 1 计且含末行，偏移从 0 计，长度和偏移均按 UTF-16 代码单元计。未知、未签、过期和越权引用给出同一种提示。授权、实物及账本失效仍会拦截。
- 同一轮内同号同参只返回已存反馈。结构拒绝保留参数摘要和实际反馈，证据拒绝保留反馈原文、摘要和字节数。改正后用新号提交，采纳后先存后答，签收收轮才能换项。连续数大于等于四仍记账，静默满 600 秒才按无进展停本组。
- verifierFeedbackCandidate 在旧首次尝试按停办时间预筛。主机重放历次关联和当前尝试，核对授权与冻结实物。原卡决定绑定首次 seal、authorizationDigest 和 evidence.fingerprint，封存 verifierReviewRetry.feedback，新决定保留 feedbackDigest。认领、恢复、结算、审批和写回时复核。第二次尝试继承计数和已签位置，仍待核验的项重领包。

## 回执和进展（V3，reviewRule=3，ackRule=1，receiptRule=1）

[实施记录](docs/change/2026-12-22-review-receipts.md) · [主机](../../app/desktop/direct-delivery.ts) · [分组执行](../../app/desktop/direct-delivery-review-teams.ts)。本节覆盖新版作业的材料、计时与原卡决定。旧作业沿用对应版本。

- candidateProofs 与 sessionEvidence 第七参按作业传 receiptRule。执行记录保留出具工作项、角色、真实执行标识、输入和两通道摘要。仅合格证据进 proofs，失败及替代历史留 observations。获权读取的材料和可重测入口分别核准。
- checkJointReport 第七参为可选的 ReadonlyMap<string, CompiledJointReview>。按验收项查找本次从已签收引用还原的命令、证明编号和原文位置。存在上下文时只用 replayCompiledJoint 验证，失配保留缺证。无上下文按原有联合引用规则核验。授权时效和来源送达状态仍独立核对。上下文不持久化，不能由模型提供。
- reviewDeadline、聚合 deadline 取 0，各组 startedAt、progressAt 为毫秒时间。签收新增覆盖或采纳判断时保存进展事件，按最近进展独立计算 600 秒。主机合并取消、失权和组中止信号。桌面列最近进展，授权查询 review.teams 即使只有一组也列 progressAt 和停因。
- verifierReceiptCandidate 先筛选旧期限卡。主机按原版重放迁移来源及超时作业，核新版材料。retry 绑定旧聚合 seal、授权摘要和新版 evidence.fingerprint。verifierReceiptRetry 记录原作业、唯一新作业和历史摘要，双向关联 receiptReplacementId、receiptSourceId。认领、恢复、结算、审批与写回复核，不补签、不改旧费用。

## 查询签收（V3，reviewRule=3，ackRule=1）

[实施记录](docs/change/2026-12-22-review-ack.md) · [主机](../../app/desktop/direct-delivery.ts) · [签收和重放](../../app/desktop/direct-delivery-session-review.ts)。沿用现有四项查询和提交工具。新开的自动绑定作业及下述续验第二次尝试采用本节。无此规则的历史尝试继续使用原提示、限额和回放规则。

- 同轮等待查询签收时，另一个调用号收到 waiting-delivery，保留首笔请求关联。重放同号同参只返回原结果，不重复记账。核对实际回显后才可引用。提交须先存后答、确认签收且收轮。
- 仅当包已签收、唯一失联的是有结果的只读查询、未执行提交且原会话已隔离时，才将 missing-delivery 对应查询作废。持久化后在本组本项换会话重领包。新会话重新签收才有引用权限。重启不补签。
- 包限 40 KiB，单条限 48 KiB，可分页取材。累计输入照实保存，96 KiB 仅用于项间轮换。每次独立拒绝、作废或无新覆盖的查询均计无进展。新覆盖或有效提交清零。连续四次无进展停组。换会话保留计数、位置及本次认领起 600 秒期限。
- 对旧迁移目标首次在首项因只读查询缺签收停办的原卡，verifierAckCandidate 先筛选。主机用 replayBindingConflict 核迁移前两次，用 verifyReview 核首次组账和实物。沿用审批入口，只有只读预核通过才推荐 retry。决定时复核授权摘要、双向关联、原印章，在同一事务封存首次尝试并入队。关联作业第二次认领重新计时，继承本作业输入、调用和位置。不得第三次认领新尝试。结算和写回复核版本、授权、材料和正式报告。

## 专项规划与分组验收（V3，reviewRule=3）

[变更记录](docs/change/2026-12-22-review-team.md) · [规划](../../app/desktop/direct-delivery-planning.ts) · [验收](../../app/desktop/direct-delivery-review-teams.ts)。沿用桌面原入口、项目授权和 MCP 决定接口。以下为内部会话与账本协议。

- 主规划可交最终契约或一次性 `{specialists:[{id,question}]}`，2–4 项。只读专项回交三个非空字符串 advice、basis、openQuestions。应用在 planningRound 以输入摘要、绝对时限和分支列表封存，记录实际 turnId、起止与缺口。重启只采纳可复核的已完成建议，未明在途标记中断。留末三分之一时限给整合。作业 response 仅存主规划的最终回交。
- 新契约 reviewTeams 每组含 id、duty、criterionIds。仅首次未签简单规划缺省时归一为 review-all。专项整合与正式重订强制显式分组。1–4 组覆盖全部验收项，每项只归一组。组不进实施名册。
- 验收作业 rule=3 的会话绑定增加契约摘要、组号，所有事件校验来源轮次。四查询省 items，提交省顶层 id，保留材料 id 和 refs 中的 id。签收后由应用绑定本组当前项。先保存、确认交付并收轮，再交下一项。并发会话共用 600 秒，未启用 ackRule 的旧尝试每项 96 KiB，每条 48 KiB，连续四次无进展停本组。
- 以各组上次印章串行合并。MCP 的 review 保留总数和当前项，多组时另列 teams。重放最新作业的全部组后才生成正式报告，session.teams 列组号、原始印章、验收项和复用项。整组复用无需开会话。按原审批重放报告与实物后写回。
- 旧版第二次首笔 verify_list 的 index 加空 items 冲突，且首项零判断、四拒停办时，按两次原规则核验失败记录与实物。原卡仅在核验通过时推荐 retry。决定原子登记 verifierBindingRetry、原作业 reviewReplacementId、新作业 reviewSourceId，封存授权摘要。认领与写回复核授权、历史关联和原件，新作业仅一次独立单组尝试。

## 旧普通与联合直交单 v3

[实施记录](docs/change/2026-12-21-evidence-review.md) · [主机](../../app/desktop/direct-delivery.ts) · [会话和重放](../../app/desktop/direct-delivery-session-review.ts)

- 沿用工单和作业，版本均为 3。Worker 回交保留 summary，按验收编号给出 evidence。每项含 id、detail、files、runs。文件给 use、path、line、end，联合调用另标 module。运行给 entry、channel、text。线索缺失或无效时按原件取证，定位本身没有读取权限。
- 仅绑定当前项的验收会话能使用 verify_submit、verify_list、verify_read、verify_search 和 verify_receipt。首问交第一包，通过传输签收激活引用。先存已判项，再随工具结果交下一包。通过、缺陷、缺证齐项后由服务汇总，blocked 只在原卡待决。验收员无需再交总结。
- [逐项进展](docs/change/2026-12-21-review-progress.md)用 rule=2 标记。按当前项签收记录核对新增目录项、命中位置、非空原文和回执覆盖。有效提交清零。保留调用账，取消补查和调用次数上限，连续 4 次无进展停下。包上限 40 KiB，单次消息 48 KiB，每项总计 96 KiB。会话累计至少 96 KiB 后在项间换会话。每次认领起 600 秒，重启不延长。
- 无 rule 的 v3 记录按旧提示和旧计数重放。仅首次旧预算误停且满足资格的原卡可在核验后显示 retry，查询不改写卡片。决定、旧记录和重算预算绑定并原子入队。第二次认领再核，继承已判项、累计用量和重算后的连续数。旧未决材料只判重，首包重新签收，不能沿用旧引用。保留原安全运行时重试路径，两条路径均无第三次尝试。
- 桌面原卡展示进度和停因。MCP 状态增加 review，列 saved、remaining、current 和 stop，隐藏材料正文及路径。已授权的决定查询可在异步复核后刷新查看可用重试项。提交时重核权限、开关、推荐、卡和实物。混版进度仅提示问题，不改历史账本。原版工单仍按下文执行。

## 直交连续验收 v2

[主机](../../app/desktop/direct-delivery.ts)按项目、工单、修订、候选、作业、尝试绑定内存治理会话。只有 verifier 的已绑定 snapshot 获得七个工具。[会话处理](../../app/desktop/direct-delivery-session.ts)首包在末行给出候选、待办、已存状态、各项缺口与索引。提示和单次响应各限 UTF-8 48 KiB。自然语言回复只能触发同会话补问。工具不可用、撤权和不明在途均停原单。

- 先用 `verify_list` 取得可读编号，再按需 `verify_search`、`verify_read`、`verify_receipt`。回执按 stdout、stderr 分取。实际交付后激活引用号。行号从 1 计且含末行，行内偏移从 0 按 UTF-16 计，续页沿用返回的 next。仅 `verify_read` 对合法起点和不小于起点的安全整数 end 容许超尾，截至实际末行。空页不能作证。
- `verify_progress` 返回已存项和待办，`verify_submit` 逐项提交编号、状态、理由、引用和适用的修复范围。齐项后由 `verify_finish` 提交非空总结。主机先保存再应答，相同绑定、工具、调用号及参数的重复调用在复核后返原答。
- [私有进度](../../app/desktop/direct-delivery-session-recovery.ts)使用 `exploration.version=2`，同尝试恢复沿用十分钟绝对期限和已存计数。交付和重放前重查权限及冻结实物。审批、联合来源、写回重放报告和逐项证明，缺损即拒。客户端不接收私有取证正文和调用历史。
- 连续第 4 次未推进停卡。确认交付有内容且本次未见过的页、采纳新项或总结即清连续数、纠错数和过期反馈。取页准备不计，确认或收尾未交付各请求只计一次。原请求重放和重复、迟到确认不重计。新请求重复取旧页、空页、仅查进度、拒绝均不推进。运行时拦截的非法格式不进入桌面，整轮无请求计一次空转。
- 旧版耗尽的原卡可在核实轨迹、原实物与授权后续验一次。项目 MCP 仍使用同步状态查询。首次查询异步复核，未核实或过期时不列迁移选项，刷新后查看。提交使用最新决定摘要并独立重查。无推荐时规划不代选。详见[变更记录](docs/change/2026-12-16-verifier-session.md)。
- 已完成旧迁移、首次 v2 因累计 4 次读取拒绝停卡且连续数未超限的未决原卡，按[补充记录](docs/change/2026-12-17-verifier-read.md)复核资格与实物。仅经授权 MCP 显式 retry 原子保存一次性记录、决定和入队。首次领取增加一次尝试并确定新期限。旧失败仅核元数据，原进度与迁移保留，仅重放通过的结论可带入，待验项重新取证。
- [编号纠正](docs/change/2026-12-21-verifier-id.md)在搜索、读取或取回执的编号拒绝消息中提供本次已签收可读目录的编号建议，超出预算时提示重新取目录。若上述读取续验紧接着因连续四次旧版搜索编号错误停止，全部待验且符合历史、授权和实物核验条件的原卡可再经授权 MCP 显式 retry 一次。保留旧记录，另存 verifierIdRetry，按原作业重新取号。再次失败停止。

## 直交验收按需取证 v1 历史协议

以下协议仅用于重核旧记录。新增验收已启用 v2。

[桌面主机](../../app/desktop/direct-delivery.ts) 在普通和联合验收中使用[私有回合协议](../../app/desktop/direct-delivery-explore-host.ts)。不新增 IPC、公开模型字段、工具或审批。每次调用 `runDirectRole` 都重新打开 verifier 的 snapshot 会话。UTF-8 序列化提示上限 48 KiB，每批至多 24 个取件请求，同一尝试的所有回合和重启共用十分钟截止时间。

- 应用在末行 JSON 发送 `candidate`、`pending`、`saved`、`criteria`、`data` 等。目录只为可读内容分配编号。后续带相关编号、证据片段、已核引文、查找线索及纠错反馈。只缺总结时提供 `findings` 和可追溯编号。
- 验收回复 JSON 对象。必填当前 `candidate`。可同时给 `requests`、按验收项分组的 `quotes` 与 `notes`、本批 `rows` 和最终 `summary`。请求用 `op`、`id`、关联项 `items`。目录 `list` 用 `index` 和从零开始的 `offset`，`search` 用字面 `query`，`read` 和 `receipt` 支持从一起算的行号及从零起算的行内偏移。续取用返回的 `next`。
- 普通项引文为对象编号和原文摘录。普通行为项须引用业务实现、入口断言和同次执行的输出，确实无输出时须引用完整回执。仅引用命令头不能替代已存在的输出。联合项沿用下节的 `detail`。应用绑定实际证明，逐项调用原报告校验。独立验收须核对行为证据，模型笔记仅用于查找。
- 私有 `exploration.version=1` 保存证据指纹、截止时间、已发范围、引文定位、部分行、待处理答复和下一轮请求。未完成时 `job.response` 不设置，`verificationDraft.rows` 为空，`basis` 沿用原超时资格口径。正式报告与写回预检均重读冻结证据。回退、恢复和限制见[变更记录](docs/change/2026-12-16-verifier-explore.md)。

## 直交联合项

沿用原提交、修订、状态、结果及批准入口，见[实施说明](docs/change/2026-12-16-city-joint.md)。执行契约 v1 的 objectives 每个联合项单列一个字符串。例如 `joint/v1 {"criterionId":"AC-1","workItemId":"exercise","entry":"exercise.py","modules":[{"path":"rate.py"}]}`。外部模块另列获批的 `projectId` 和原 `taskId`，无路径映射。客户输入中独占一行的声明只约束规划，实际读取以获批契约和当前授权为准。联合项不能仅凭复用角色跳过初始审批。

临时输入经原 Shell 审批，凭据的 `cwd` 绑定工作区，实际进程使用该工作区经逐文件核对的临时执行副本。测试原始 `inputs` 保留外部模块，`joint` 记录本工作项的完整来源、命中的条目和绑定摘要。独立验收对联合项给出 pass 时，在 `detail` 中提供 JSON 数组字符串。每个模块各有一项，包含 path、implementation、call、assertion、output，对应路径、实现、调用、下游断言、含原路径和实测值的输出摘录。应用核对引文，语义和是否真实调用仍须独立验收判断。

状态与结果中的 `joint` 展示联合项和来源版本，来源状态为 candidate 或 delivered。当前授权或版本失效时，未关闭任务的过期联合通过不再可用于批准或写回。外部依赖不会加入交付文件，整批缺证豁免只在所有联合项有效通过后才可用于其余普通缺项。

实现契约 **ANS-RUNTIME-V2 revision 1 / D1 + D1R + D1R2**。主进程 `app/main.ts`、受限桥 `app/preload.cjs`、纯逻辑 `app/desktop/`。当前行为见[功能说明](docs/feature/multi-runtime-desktop.md)，证据见[实施记录](docs/change/2026-10-14_change_multi-runtime-window.md)。窗口不调用 SDK；生产创建与历史经编排公开入口，工具与存储归核心。Model 类型入口为 `src/model/runtime.ts`。

## 桌面工单恢复与候选核验

[W1–W4 验收基线](../../docs/acceptance/2026-12-14-work-order-recovery-b1.md)沿用原工单、原处置卡和现有项目权限。恢复数据经直交服务存入原任务。本次未增加公开 IPC、MCP 工具或命令许可。

### 验收请求恢复

仅处理已发送、有轮次标识、无响应、无执行租约的验收失败。新记录须有可重放的首字节超时事实。旧记录只识别中英文历史四行终态，包括请求重试耗尽、三次请求和首字节阶段。中止、空闲超时、普通断连和明确不可重放的请求不形成自动重试建议。

验收失败记录的私有字段 `timeout` 保存原因、请求次数、业务失败次数、候选内容摘要、尝试标识及最早重试时间。按失败时间退避一秒，重启沿用同一时间。处置前重新核对项目身份、任务、契约、修订、已批准角色、候选文件和证据摘要。外部工单还需存在可核对的当前授权，已绑定共享契约的工单同时核对发布方。仅为识别旧卡可重新计算旧证据摘要，重新验收使用当下完整证据。

| 场景 | 原卡允许的处理 |
| --- | --- |
| 首次超时 | 开启代决策且授权有效时，规划可选 `retry`，仅重试本轮验收。客户仍可自行处理。 |
| 第二次超时 | 停止自动重试。规划仅可用 `repair-investigate` 核对候选与证据并给出具体检查建议。保留原契约和候选。 |
| 已给出建议，或客户再次尝试后仍超时 | 客户填写服务恢复依据后方可选择原卡的 `retry`。不再自动重试或再次委托诊断。客户可自行决定修订或结束交付。 |
| 转交、关闭代决策、撤权、证据变化或竞争决定 | 人工接管与原审批记录继续生效。自动流程不越过权限检查，不替换已经写入的决定。 |

### 修订、清单与交付包

文件端口的 `rebase` 分别返回兼容工作项的完成快照和实际修订起点。沿用仍在获批范围内的文件不授予完成状态。应用修订时清理旧验收依据，在变更消息中列出已撤权路径。符合原属主、继承来源和模块验收要求的工作项可只重测，必须取得当前命令证据。

独立验收可以逐页核对冻结候选的完整路径、字节数和 SHA-256 清单。获准正文按编号分段读取。原请求限额导致的省略须在应用内完整核对字节并重算证明。候选清单与命令导出分开核对，已过期的命令记录不替代有效回执。客户接受缺证和写回预检均检查必需交付包。实物预检校验同一候选、回执来源和实际文件，不能仅凭客户接受缺证放行必需包。

旧版曾把明确排除打包产物的文件检查标为缺少 `outputs`。当未通过的条目均符合旧诊断与旧指纹、当前核验完整且其余通过项可沿用时，原处置卡可增加一次 `reverify-baseline`。已形成诊断的卡还要核对原验收工单、报告摘要及已落账的调查决定。复验工单在 `verificationRecovery.correctedOutputBasis` 记录本次纠正依据，仅独立复核受影响的条目。已用过该依据、候选变化、证据不符或权限失效时不得重复执行。

首字节超时恢复和上述旧版误判纠正收到模型回交后，再次检查权限与当前执行租约，读回候选、相关基线和回执实物并比对证据摘要。任何不一致均停止本次恢复，不生成交付批准卡。

纠正卡只展示已核对的当前事实。规划看到获批契约、锁定的只读共享契约、待续验条目、已通过项、有效命令回执的证据编号及冻结清单。交付前项目目录为空不能证明候选缺失。原卡摘要和说明保存在原验收工单的 `originalScopeCard`，历史决定、原报告和原始工单说明继续留档。纠正卡的代决策输入不附带旧诊断、旧建议或历史任务指令。已转交客户的卡保留人工状态，客户仍可通过原卡选择“用基线证据续验”。

### 连续失败处置

每个完成的验收工单只更新一次 `verificationFailures`。按任务、修订、契约、排序后的文件内容、验收项、失败类别和获批路径范围判定。路径换序、文案和回执编号变化不重置计数。重叠范围延续同因计数，明确互斥的范围单独计数。已试过的同类操作不能通过交替缺证与缺陷报告反复触发。

第二次同因未解决时移除原补证或返工动作。若出现经核实的新依赖安装凭据，可独立复验一次。若原动作只读自测，规划提出不同做法后，可由原属主在原范围内纠正测试入口。其他情况记录诊断并交客户选择修订或结束。验收、命令审批、缺证处置和写回均保留各自的校验。

## 普通启动、单体与 MCP 后台

[S1–S5 验收基线](../../docs/acceptance/2026-12-14-startup-modes-b1.md)覆盖打包的 Windows 和 macOS 桌面应用。普通启动从 `<userData>/ans/startup-mode.json` 读取 `{version:1,mode}`，首次、版本未知、格式错误或无法读取均回退到 `ask`。语言、审批偏好、引擎配置及项目授权继续独立保存。开发入口和专用打包冒烟直接加载工作台。

| 偏好 | 下次普通启动行为 |
| --- | --- |
| `ask` | 打开独立沙箱选择窗。只在勾选“记住我的选择”时保存。关闭或按 Esc 退出。 |
| `standalone` | 直接打开聊天，MCP 不运行。关闭最后一个工作窗口退出。可在托盘手动开启后台服务。 |
| `background` | 只驻留系统托盘或菜单栏。若上次明确停止服务，仍保持停止，须手动开启。 |

选择窗中的“后台”是本次手动开启指令。托盘提供打开工作台、导入项目、设置、查看与打开授权项目、开停服务、运行中复制 MCP 配置和退出。项目阶段按打开菜单时的授权与原账本状态显示。服务运行时关闭工作窗口只隐藏，后续仍可接单。停止会中断授权询问及连接，既有项目授权保留。托盘不可用时普通后台启动回退到工作台，外部启动拒绝并退出。

签名有效、未过期且未消费的 MCP 冷启动请求可绕过选择窗，不改变启动偏好，不自动聚焦工作台。项目需有当前授权；新项目独立弹窗确认。已停止的服务不能由外部请求重启。单体运行中转发的外部请求也不能把应用改成后台。

工作台受限桥提供以下方法。

| 方法 | 语义 |
| --- | --- |
| `getStartupMode(): Promise<'ask' \| 'standalone' \| 'background'>` | 读取普通启动偏好。 |
| `setStartupMode(mode): Promise<boolean>` | 验证取值并串行原子写入，仅影响下次普通启动。失败返回 `false`，内存维持原值。 |
| `onTrayAction(callback): () => void` | 工作台接收 `import`，保留对旧版 `settings` 动作的兼容。新版托盘设置直接打开独立窗口。 |

## 直交代决策恢复

[D1–D4 验收基线](../../docs/acceptance/2026-12-14-delegation-recovery-b1.md)及[H1–H4 转交说明](../../docs/acceptance/2026-12-14-delegation-handoff-b1.md)适用于普通交付、修订及原有可代决策的卡。主进程仅向规划提供本卡允许的选项。规划只审同一张卡，不重新制定契约。无权选项立即停止，命令审批规则不变。

规划可返回 `{id,detail}` 或 `{handoff:{reason,evidence,authority}}`。转交须说明具体原因、缺少哪项证据（已齐则如实说明）及为何不能自行决定。三项各用一句短文本，去首尾空白后最多 200 个 UTF-16 码元。拒绝空白、常见占位词、重复说明、额外字段及可识别的敏感内容。仅保留经校验的三项说明，诊断和 MCP 不返回这些内容。

格式错误时，在原卡、原契约和原授权下反馈 `field` 及 `expected`。普通格式与转交说明各有一次纠正机会，一轮最多调用三次。空对象 `{}` 视为缺少转交说明。因此首轮非 JSON、第二轮空对象时，仍可再补齐三项说明或给出有权决定。

原卡的只读投影可含 `approval.delegation`。聊天和任务卡只按下表展示原因，操作以当前 `approval.options` 为准。

| reason | 含义 | 可请求规划重试 |
| --- | --- | --- |
| `manual` 且有 `handoff` | 规划交给客户，展示三项说明 | 否 |
| 旧版 `manual` 无 `handoff` | 旧记录没有说明，仍由客户处理 | 仅限显式请求 |
| `not-allowed` | 所选操作不在代决策权限内 | 否 |
| `invalid-format` | 纠正耗尽，`field` 指明 `json`、`shape`、`id`、`detail`、`handoff`、`handoff.reason`、`handoff.evidence` 或 `handoff.authority` | 是 |
| `model-error` | 调用异常或超时 | 是 |
| `write-failed` | 保存失败，或重启时发现上次尝试未完成落账 | 是 |

通过原 `directDeliveryDecide({projectRoot,deliveryId,approvalId,option:"retry-delegation"})` 请求重试。仅在打开“替我决策”、当前项目与卡匹配且仍可代决策时接受，说明须为空。成功回执中的原卡不再带失败原因，后续失败会重新显示原因。这次操作不写入客户决定，不重跑工单，不改变其他卡。重复读取、切换窗口、开关重置及重启均不会自动重试已保留原因的卡。

尝试编号和失败状态由原账本保存。决定成功写入才算处理。模型返回时重新核对授权、卡、选项、修订、契约和候选，客户已先决定或上下文失效的返回作废。诊断事件使用 `reasonCode` 和格式字段 `errorCode`，不写模型原文或共享契约。

## MCP 项目决策

按[项目内直接决策方案 v1.1](../../docs/planning/2026-12-16-mcp-direct-decisions.md)，仅 Windows 和 macOS 后台服务的正式统一客户端可在自己已获准的项目内决策。升级前的有效项目许可同样适用。单体模式、旧单项目配置、邀请和窗口临时连接都不能读取决策摘要或代为决定。

| 工具 | 参数与结果 |
| --- | --- |
| `ans_request_project_access` | 首次请求 `directory` 可指定 `runtime`。统一客户端只弹一次项目许可，显示真实目录、引擎、契约、修订、异常处置与独立验收通过后的送达写回、命令另批及撤销办法。允许后返回 `{ok:true,value:{approved:true,projectId}}`。旧邀请只询问原有访问。已有项目通过 `ans_list_projects` 获取项目号。 |
| `ans_request_decision_access` | 可省略的兼容查询，仅收 `projectId`。当前许可有效时返回 `{ok:true,value:{approved:true,projectId}}`。不弹窗、不授予许可、不选择选项。 |
| `ans_get_task_status` | 保留 `id` 和 `idType`。持权客户端显式传入 `projectId` 才能读取 `decision.approvalId`、`decision.decisionDigest`、`decision.basis` 和 `options[].optionId`。各项的 `requiresDetail` 标明是否需要说明。核对证据仍用 `ans_get_task_result`。 |
| `ans_decide_task` | 必传 `projectId`、`taskId`、`approvalId`、`decisionDigest`、`optionId`。摘要为 64 位小写十六进制。可选 `detail` 需非空，最多 6000 个 UTF-16 码元。成功返回工单编号、请求编号和状态。实际交付以 `delivered` 为准。 |

申请、查询和决定拒绝额外参数。项目弹窗最长 45 秒，同一时间只开一个，冲突返回 `busy`。拒绝、关闭、超时或断连均不授权。断连终止在途请求。暂停、切出后台或退出使原连接和摘要失效。外部请求不能唤醒暂停的服务。恢复或正常冷启动后，有效许可可直接重新读卡决定。撤销项目后须本人重新允许并重读卡片。撤销或替换来源许可也会使依赖它的共享契约或联合工单的旧摘要失效。命令仍须单独审批，外部 AI 不能代批命令、接受缺证、取消或授予权限。

桌面沿用 `POST /v1/task`。主进程在 `launchWindowConnections` 中绑定已核验的客户端和项目。同步任务仍走 `externalAiTask`。异步 `externalAiDecide` 接收剔除项目编号的 `ExternalAiDecisionCall`、当前选择和引擎。仅主进程传递 `decisionAccess`，临时编号绑定服务代次、客户端和签名项目许可。`active()` 复核当前请求连接、服务代次、所选目录与授权，`currentScope()` 按该许可重新读取同客户端的项目范围及许可摘要，供提交前复核实际依赖。决策由原工单服务结算并记录 MCP 来源。

参数无效返回 `invalid-arguments`。缺少决策权返回 `decision-access-required`，连接或许可失效返回 `access-revoked`。卡片过期、选项不可用或工单校验失败分别返回 `decision-stale`、`decision-not-allowed`、`delivery-decision-rejected`。刷新项目和卡片后再决定。

## MCP 共享契约

使用系统托盘复制的多项目客户端配置。先通过 `ans_request_project_access` 逐个取得本机用户授权，再用 `ans_list_projects` 查当前编号。同一客户端先发布一次，再逐项目绑定。发布项目如要采用这份契约，也需要绑定。单窗口和旧邀请配置保持原工具清单。

四个工具都要求 `projectId` 和 `contractId`，表中只列其余字段。拒绝额外参数，不能指定路径代读写。标识符与版本均匹配 `^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$`。成功返回 `{ok:true,value}`，失败返回 `{ok:false,code,message}`。MCP 的 `structuredContent` 和文本 JSON 表示同一结果。

| 工具 | 其余参数 | 成功时的 value |
| --- | --- | --- |
| `ans_publish_contract` | 必填 `version`、非空字符串 `body`。可选对象 `schema`、数组 `examples` 和 `cases` | `{contractId,version,digest}` |
| `ans_bind_contract` | 必填 `version` 和发布回执中的 `digest` | `{contractId,version,digest}` |
| `ans_request_change` | 必填当前绑定的 `version`、唯一 `requestId` 和非空 `reason`，原因最多 32,000 个 UTF-16 码元 | `{contractId,version,requestId,reason}` |
| `ans_get_contract_status` | 无 | 以下 `ContractStatus` |

```ts
type Version = { version: string; digest: string };
type ContractStatus = {
  contractId: string;
  binding: Version | null;
  latest: Version;
  updateAvailable: boolean;
  requests: { projectId: string; version: string; requestId: string; reason: string }[];
  tasks: (Version & { taskId: string; status: string; accepted: boolean })[];
  accepted: boolean;
};
```

- 同一客户端内首发项目持有发布权。相同版本和内容可重放，异文拒绝。版本按首次发布顺序比较。发布及请求变更都不切换绑定。申请编号在同客户端同契约内去重，同号异文、不同项目或版本冲突。发布方可见仍授权的申请，其他项目只见自身。
- 摘要只包含实际提交的 `body`、`cases`、`examples`、`schema`。保留原文空白和数组顺序，递归以 JS 默认顺序排序对象键后用 `Object.fromEntries` 重建对象，再用 `JSON.stringify` 无缩进序列化。对 UTF-8 字节计算 SHA-256，返回 64 位小写十六进制。拒绝非有限数、深度大于 32（内容对象深度为 0）和序列化后超过 64 KiB 的内容。整个工具请求仍受 256 KiB 上限约束。
- 每个目标项目只有一个生效绑定。状态中 `binding` 仅表示查询契约在本项目的绑定。工单列表保留本项目采用过的各版本。单项 `accepted` 要求已送达、存在正式回执、候选与验收一致、无缺证豁免、验收证据绑定执行契约且每条已通过并有证据。顶层 `accepted` 表示当前绑定版本及摘要至少有一单满足上述条件。未绑定或仅旧版通过时为假。
- `ans_submit_task`、`ans_revise_task`、`ans_get_task_status`、`ans_get_task_result` 对绑定工单增加 `value.sharedContract={contractId,version,digest,updateAvailable}`。新版提示只说明该契约已发布更新。同单修订、重试、重放和重启继续使用受理时的版本。未绑定工单不补绑，不改变原回执。执行契约的 `contractDigest` 仍单独校验。

### 授权、持久化和失败处理

MCP 桥 `external-ai-mcp.mjs` 通过既有受限回环端点 `POST /v1/task` 调用桌面。主进程 `launchWindowConnections` 复核当前窗口和目标授权，`external-ai-launch-access.ts` 每次重新检验同客户端的授权证明与目录身份。短期编号只定位项目。持久身份使用规范目录、设备号、文件号和创建时间生成的摘要。任一端撤销、替换目录或客户端不匹配时，原编号不授予跨项目读取或修改权限。本地已受理工单的恢复仍核对原项目身份。

`shared-contract-store.ts` 将版本、绑定、申请和工单关联保存在应用配置目录内的 `ans/direct-delivery/shared-contracts.sqlite`。项目文件夹和其父目录不存放共享副本。桌面先按目标身份和原请求编号持久预留，再调用既有直交服务创建工单、写入独立版本标识并关联工单编号。未受理时释放预留。若中途退出，恢复按原请求匹配工单，完成已有预留，只有确认没有原工单才可重新取当前绑定。

`direct-delivery.ts` 在各工单运行及角色调用前校验关联和正文摘要。规划、修订、派工、实施、补测及这些阶段的重试收到只读原文及结构数据。独立验收及其重试通过锁定版本的编号按需读取。代决策只向调用副本附加数据。含兼容用例的计划须保留 `module-shell` 自测。测试由属主编写，命令仍经原 Shell 审批。验收依据实际候选、断言及回执，缺证或冲突按原工单处置。上传内容不直接执行。

| 错误码 | 处理 |
| --- | --- |
| `invalid-arguments`、`contract-invalid`、`contract-too-large` | 检查参数、嵌套深度与 UTF-8 字节数 |
| `access-revoked`、`project-changed`、`project-not-authorized`、`contract-unavailable` | 核实当前客户端对两端的授权、项目编号、发布者与版本 |
| `contract-version-conflict`、`contract-digest-mismatch` | 异文使用新版本，绑定时照抄发布回执中的摘要 |
| `contract-not-current`、`request-conflict` | 确认当前绑定版及变更申请编号 |
| `contract-corrupt`、`operation-failed` | 检查应用存储与关联。修复后用原请求编号重试，避免重复创建 |

相关用例见 [interface.test.ts](../../test/桌面应用/interface.test.ts) 中的 `shared contract` 及多项目授权测试。方案和验收范围见[共享契约 v1.1](../../docs/planning/2026-12-14-shared-contract.md)。

## MCP 工作台项目

主工作台通过项目 ID 选择已有的后台项目。每个项目保留原窗口、主框架、项目装配和实际工单。首次空工作台只有在 MCP 接收非终态的 ans_submit_task 后自动选择该项目。授权、连接、查询和修订不触发自动选择。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| mcpWorkbenchRead() | mcp:workbench-read | 状态快照 |
| mcpWorkbenchSelect(projectId) | mcp:workbench-select，项目 ID 或 null | 状态快照，null 恢复本地项目 |
| onMcpWorkbenchChanged(callback) | mcp:workbench-changed | 回调收到同形状态快照，方法返回取消订阅函数 |
| mcpWorkbenchReady(scope) | mcp:workbench-ready，当前选择标识或本地的 null | boolean，应用选择后重推原项目未决卡 |

```ts
type Scope = { projectId: string; viewGeneration: number };
type Runtime = 'claude' | 'pi' | 'codex';
type Status = 'idle' | 'planning' | 'execution' | 'verification' | 'attention' | 'delivered';
type State = {
  projects: { projectId: string; name: string; status: Status; runtime: Runtime }[];
  selection: (Scope & {
    runtime: Runtime;
    snapshot?: { projectRoot: string; runtime: Runtime; listing: ListProjectResult; delivery: DirectDeliveryView | null };
  }) | null;
};
```

远程视图的五个 directDelivery 调用同时提交原 projectRoot 和 mcpWorkbench 选择标识。应用核对当前工作台文档、选择代际、授权及后台项目文档，并在异步回包时重核前台选择。过期回包返回 delivery-project-changed。已持久受理的后台工单由其原窗口继续处理。本地调用省略 mcpWorkbench。

转发的 Shell 确认、Shell 升级、客户决策、入队和过期事件带 mcpWorkbench 选择标识。回应沿用原卡 ID 和决定字段，另带收到的同一选择标识。应用将合格回应交回同一项目的原始审批通道。暂停外部 MCP 关闭其连接，本地工作台仍可查看原有授权项目。

## 运行时与设置

[独立设置窗口变更](docs/change/2026-12-16-settings-window.md)沿用同一渲染入口。主进程给独立窗口启用沙箱并传入 `--ans-settings-window`，不创建项目接口。权限由每个窗口自己的 IPC 注册表、当前主帧、入口地址和文档代次决定。参数标记只用于选择预加载桥。

| 窗口 | 桥方法 | 行为 |
| --- | --- | --- |
| 工作台 | `openSettings(runtime?)` | `settings:open` 仅接收可选的 pi、codex 或 claude。打开或恢复唯一设置窗，失败返回 false。 |
| 工作台 | `onRuntimeConfigChanged(callback)` | `runtime-config:changed` 只带引擎名。工作台重读菜单与缺配状态。 |
| 设置窗 | `isSettingsWindow === true` 和 `onSettingsRuntime(callback)` | 订阅时通知主进程 `settings:ready`，接收 `settings:runtime` 引擎提示。未订阅时缓存最近的提示。 |

两个订阅均返回退订函数。设置窗另外仅有 `getPreferences`、`setLocale`、`onLocaleChanged`、`getStartupMode`、`setStartupMode` 和下表前两项。语言保存成功后同步窗口和托盘悬停提示，菜单在下次打开时使用新语言。设置窗必须先成功读取目标引擎才能保存，不接受配置路径。项目授权、会话和 MCP 通道仅在工作台注册。

`RuntimeKind=demo|pi|codex|claude`。设置字段/必填/秘密/help/fallbackKeys 单一来源为共享 `RUNTIME_SETTINGS`，窗口不维护第二份。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| getRuntimeConfig(runtime) | runtime-config:get `{runtime}` | RuntimeConfigView |
| saveRuntimeConfig(input) | runtime-config:save `{runtime,updates}` | RuntimeConfigSaveResult |
| getPiConfig() | pi-config:get | 兼容 path/fields；实际新视图可含附加字段 |
| savePiConfig(updates) | pi-config:save `{updates}` | 兼容 ok/appliedKeys/error；遵守 busy Pi 安全应用点 |

`RuntimeConfigView={runtime,label,path,fields,missingKeys,revision,application}`。field 含共享 metadata 及 `{value,isSet,source,fallbackKey?}`，source 为 file/environment/fallback/default/unset。所有共享 secret 键 value 恒空串；fallbackKey 只键名；URL 中的 userinfo 不回显。空白必填值为 unset，缺 key fallback 仅按适配器真实约定。

`RuntimeConfigSaveResult={ok,runtime,appliedKeys,revision,application,error?}`。updates 仅采纳所选引擎白名单字符串；非字符串拒绝；URL 须为不含 userinfo 的 http/https。共享 `saveEnvFile` 逐行保留其他键并原子覆盖；错误不含提交值。成功且写键非空才 revision+1。application 为 current/next-session/after-active-turn；保存本身不证明引擎/账号可连接。

**封闭值域与整数约束（共享元数据，2026-10-17）**：`saveRuntimeConfig` 的 `choices` 分支——校验仍以 raw `choices` 值为准；非法值的可接受值改用 `choiceLabels`（**仅当与 `choices` 等长**；Pi 档位显示「32k / 64k / 128k / 256k / 500k / 1M」「1 分钟 / 2 分钟 / 5 分钟 / …」），无标签或长度不匹配时回退 raw `choices`（行为不变）；文案仍 `` `${field.label}取值无效：仅接受 ${labels.join(" / ")}（或留空维持平台默认）。` ``，**不回显提交值**、不落盘。`integer` 分支保留给**无 choices** 的整数自由输入字段：trim 后空＝清除；否则 `/^\d+$/`＋`Number.isSafeInteger`＋`[min,max]`；非法 ⇒ `ok:false`、错误 `` `${label}必须是${min !== undefined ? ` ≥ ${min} 的` : ""}正整数。` ``、不落盘。现行 Pi：`ANS_PI_CONTEXT_WINDOW` 与 `ANS_PI_PROMPT_TIMEOUT_MS` 均已带 `choices`＋`choiceLabels`＋`control:"range"`＋`integer`（走 choices 分支；空串＝系统默认档）。URL/其他字段行为不变；`getRuntimeConfig` 原样透传 `choices/choiceLabels/control/integer` 元数据（控件属桌面UI）。旧面板白名单 `PI_PANEL_KEYS`（`app/desktop/pi-config.ts`，兼容路径）与 `RUNTIME_SETTINGS.pi` **逐键对齐**：2026-10-17 起为 6 键（新增 `ANS_PI_PROMPT_TIMEOUT_MS`），漂移守卫在 `test/桌面应用/pi-config.test.ts` 强制显式评审。

同一进程的窗口共用 `createRuntimeProfiles` 的写队列和各引擎版本。写入成功后同步更新新适配器读取的进程环境。若 Pi 会话仍忙，令牌延后至空闲时更新。已有会话在下一次适用时按版本重建。旧单独 `pi-config.ts` 函数仍兼容既有调用。

## 会话、历史与状态

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| openSession(input) | session:open `{projectRoot,roleId,runtime}` | OpenResult |
| sendSession(text,images?,target?,metadata?) | session:send `{text,images,target?,metadata?}`，target 为三元身份 | SendResult |
| stopSession(target?) | session:stop，旧 roleId/null 或 `{projectRoot,roleId,runtime}` | StopResult |
| abortSession(target) | session:abort，旧 roleId 或三元对象 | RoleSessionAbortResult |
| withdrawQueued(target,id) | session:withdraw，旧 roleId 或三元对象加 id | WithdrawResult |
| listLiveSessions() | session:live | 兼容唯一 roleId[] |
| listLiveSessionViews() | session:live-views | `{projectRoot,roleId,runtime,profileRevision}[]` |
| getSessionHistory(input) | session:history-get 三元身份 | SessionHistoryView |

`OpenResult` 延续 ok/error/note/config/resumed/contextSource/contextWarning，并增 runtime/projectRoot/profileRevision。缓存与重建链使用项目×角色×runtime；每活句柄保存其创建 profile revision。旧字符串目标优先活动同名句柄；不存在且多实例时拒绝模糊目标，三元对象精确寻址。新 UI 应总传三元对象。

桌面 `resumed` 表示活句柄复用；核心 native resumed → 桌面 recovered（真实已恢复）；核心 native recovered → 桌面 fresh + warning（恢复失败后重建）。未确认时不从索引或文件推断恢复成功。状态在轮次后重新读取 handle 动态 getters。

`SessionHistoryView={projectRoot,roleId,runtime,rows,error,skipped}`。rows 的旧 ReplayRow 四种 kind 保留，新增可选顶层 turnId/eventKind：user 只取 entry.turnId且无eventKind；event取 entry.turnId ?? event.turnId 与原 event.kind。工具 activity.turnId 使用相同有效ID，交互 anchorKey/requestId/anchor 保留。mapper 逐事件保留原次序和delta片段，不压缩不同turn的同文；旧Pi缺字段时不推造 metadata。ANS 回放由 Pipeline `readRoleSessionHistory` 提供。只有 Pi 无 ANS 行时读取旧角色目录 JSONL 作展示 fallback；不用于模型恢复证明。

| 订阅 | 主→渲通道与 payload |
| --- | --- |
| onSessionEvent(cb) | session:event 单信封 / session:events 同序信封数组；`{projectRoot,roleId,runtime,event,clientMessageId?}` |
| onRoleState(cb) | session:role-state；`{projectRoot,roleId,runtime,profileRevision,contextSource?,contextWarning?,busy,summaries,queue,running}` |
| onSessionHistory(cb) | session:history，SessionHistoryView |
| onProjectChanged(cb) | project:changed，既有可能变更信号 |

queue/running 延续 kind/sourceRoleId/summary/at/id/full 并增加 runtime。状态去抖按 projectRoot/roleId/runtime 合并。停止/释放不删除未投的待办；投递失败恢复队首并保留新到消息。派发和回交固定 source 引擎，不依当前选择。

## 确认与取消

`onOperatorRequest` / session:operator-request：`{id,roleId,projectRoot?,runtime?,request,anchorKey,mirrorRoleId?}`。`operatorRespond({id,decision})` / session:operator-response 延续 confirm/choice 请求快照校验；非法决定可重试，旧 id 返回 expired。

**治理下一步 / 应用自动推进（2026-10-18 客户修正）**：客户反馈「这个不是应该自动的转发人物给后续流程吗」——提案接受后不能只显示「请切换到 nominator」。客户决定**成功结算**（`answered`）后：

1. `customer-input.ts` 按 `request.cardKind` + 客户实际选择推导并回调 `onNextStep(payload, context)`（取消/拒绝/expired **不回调**；2026-10-22 第 1 项起）：`proposal`+`accept` → `{nextFunction:"schedule", roleId:"convener"}`（Convener 写/更新流程状态 YAML **与团队计划**后**直接发 appointment 卡**；不再产生 `followUp:"nomination-after-flow"` 两段式）；`proposal`+`accept-quick` → `{nextFunction:"schedule", roleId:"convener"}`（写流程并排步骤，无任命）；`appointment` → `{nextFunction:"role-card-write", roleId:"nominator"}`（应用派 Crew 写卡，**不是** Convener）；`proposal`+`revise|reject`、`acceptance`、`write`/`appointment-write`/`schedule-write` → `nextFunction/roleId` 均为 `null`（明确无下一步）。appointment 的 context 透传 `targetRoleIds` 与请求对象上**显式**携带的 `teamPlanPath`（结构读取，缺席不猜）。推导/文案纯逻辑在 `app/desktop/governance-advance.ts`（`deriveGovernanceNextStep` / `buildGovernanceAdvanceMessage` / `governanceFlowPath`）。
2. 主进程推契约事件 **`governance:next-step`**（主→渲）：`{version:1, flowId?, cardKind, nextFunction:"nomination"|"schedule"|"role-card-write"|null, roleId:"nominator"|"convener"|null, proposalPath?, followUp?:"nomination-after-flow"}`（`followUp` 仅旧事件兼容）。**仅供 UI 显示状态行**——UI **不再**据此打开/切换会话。preload：`onGovernanceNextStep(cb)`（返回取消订阅）。
3. 应用在**后台**打开目标治理角色会话并投递任务（`DesktopInterface.advanceGovernanceFlow` → `SessionManager.openBackground` + `sendBackground`）：**不抢 `activeRoleId`、不切当前 pane**、不自动批准/写盘。目标忙时走既有投递队列（`queued:true`）。成功/失败经既有 `delivery-note` 系统行如实落流。**投递成功后**写账本 `dispatch.accepted{actorRoleId:"app", power:"app", trigger:"customer-decision", flowId?, stepId?, targetRoleId, messageSummary≤200, runtime}`（仅 trio；`stepId` 只取卡片/上下文**显式给出**的值，appointment→Crew 固定写 `role-cards`；**不写 `customerDecision`/`decisionEvidence`**；失败不写；账本不可写只记诊断，不翻转投递、不重试）。任务文案：
   - `proposal accept` → Convener：`流程 <flowId>：客户已接受提案 <proposalPath>。` ＋ 写/更新流程状态 YAML（已存在则用 flow_get/flow_step_update/flow_step_supersede；不存在则先写，步骤使用 team-plan / appointment / role-cards / role-readiness / acceptance-criteria / change-package）＋ 写/更新**团队计划 v2** `docs/scheduling/<flowId>-team-v1.md`（frontmatter flowId/version/riskTier/teamPlanSchema: 2/recommended/modules；正文模块清单 + 14 列角色表含 module/公开契约/测试面/dependsOn/并行组/粒度理由；五维章节；Map 组写集不相交、Reduce 覆盖全部 Map；legacy 计划可不写标记但记迁移提醒）＋ **直接发任命卡** `request_choice(cardKind=appointment, flowId=<flowId>, stepId=role-cards)`（选项=recommended 内项目角色，不含内置治理角色；不替客户决定、不写角色卡）。
   - `accept-quick` → Convener：`流程 <flowId>：客户已接受提案（快捷路径）。请写流程状态 YAML docs/flows/<flowId>.yaml 并排步骤（无提名）；涉及新建/改边界仍须任命卡与写盘确认。`
   - `appointment` → **Crew 写卡主路径**（2026-10-22 第 1 项）：读账本最新 appointment 决定（有界短轮询兜住「事件先于账本 append」的竞态；读不到才回落卡片上下文），取实际 `targetRoleIds` 与 `artifactPath`；团队计划优先账本绑定，其次卡片显式路径，再按 flowId 扫描最新 `-team-vN.md`，仅 legacy 才回落提名文件；两者都没有 ⇒ **不派 Crew**、Lead 系统行。任务文本含 flowId、团队计划路径/版本/schema/模块清单、任命名单、`stepId=role-cards`、只写名单内角色、逐路径 `appointment-write` 确认、第 5 项内容清单、v2 的 module/公开契约/测试面/dependsOn/粒度理由与「计划写集必须被 boundary entries 覆盖（V12）」、计划缺细节报告 Steward / 统筹、不自行扩大职责、不写整层/纳米角色。投递成功后写 `dispatch.accepted{targetRoleId:"nominator", stepId:"role-cards", trigger:"customer-decision"}`。
   - **去重（双重）**：运行期 Set `<canonical projectRoot>\0<flowId>\0appointment-crew`（投递前占位、成功保留、失败释放）＋账本 `dispatch.accepted{targetRoleId:"nominator"}`（appointment 之后；旧版无 stepId 也算），重启/重复事件**不重派**；写卡后推进检查可在角色未写出时有界重试（不循环），**不漏派**。客户手选与推荐集不同 ⇒ 按实际名单派 Crew，并向来源（Convener）落系统行提示修订团队计划 v2。
   - 旧 `followUp:"nomination-after-flow"` 两段式（Convener 写 YAML → 应用检查 YAML 后派 Nominator）**保留迁移兼容**；新事件不再产生。
4. 失败（目标角色缺失/会话打不开/发送失败/缺 flowId 或任命名单/团队计划缺失）**不阻塞当前会话**：诊断 + 系统行（appointment 门槛失败同时落 Lead），**不重试循环**。`flowId` 缺失或 `nextFunction:null` 时不派发。single/su 旧项目行为不变（无 `cardKind` 的旧卡不产生事件）。

**写卡后校验与 role-readiness（2026-10-22 第 1/5 项；同日 Map C 扩展 v2/V12）**：`runPostWriteAdvanceCheck`（appointment-write answered / 内置治理角色 settle 触发）先等 Crew 本轮 settle（有界 8s）→ `refreshListingNow` + `emitProjectChanged` → 对账本每个 flow 的最新 appointment 名单逐角色跑 `validateAppointmentArtifacts`（扩展后：role-card 必需章节、boundary 必填工作文档条目 + 实际写集、feature-map/functional-description/memo/api-spec 或 not-applicable+非空理由；读取团队计划按 `new`/`changed` 应用完整清单、`existing` 只做存在/格式检查并记 warning；计划缺角色行/类型/职责·能力·写集·依赖 ⇒ 来源 Convener）。**团队计划解析单一来源**：`interface.ts::parseTeamPlanInfo` 经 pipeline 公共出口 `src/pipeline/orchestration/run-role.ts` 消费编排 `team-plan.ts` 的 `parseTeamPlan`/`teamPlanIssueMessages`，不直接 import 私有 common、不保留第二份 v2 解析；`teamPlanSchema: 2` 时读取模块清单/角色行 v2 字段，warning/exception-review 只记诊断。**V12**：v2 计划写集必须被该角色 `boundary.yaml` entries 覆盖（file 精确匹配；directory/conditional-directory 覆盖目录前缀；project root），不覆盖按来源退回——new/changed 为 Crew 阻塞（文案同时提示「计划写集本身有误则报告 Convener 修正计划」），`existing` 只 warning、不阻塞。问题按来源分流：Crew 文件 → 反馈 Crew 重发 appointment-write；计划 → 反馈 Convener 补充计划；均不派 readiness、不把 appointment 步骤标 done，重试有界、同 flow+问题哈希去重、最终落 Lead 系统行。通过 ⇒ 派 Convener 做 `role-readiness`（任务含团队计划路径/角色清单/v2 模块清单，要求写 `docs/scheduling/<flowId>-readiness-v1.md` 并标 `status: pass|gaps`；v2 逐角色列 module/contract/testSurface/parallel/dependsOn/granularity，并要求 Map 分片/Reduce manifest 任务约束），写 `dispatch.accepted{targetRoleId:"convener", stepId:"role-readiness"}`；legacy 流程（无团队计划）保留旧「写流程 YAML 并派发已批准步骤」文案。

**验收先写标准、按档位判定（2026-10-22 第 3 项）**：`dispatchAcceptanceForFlow` 对新契约流程（flow YAML 含 team-plan/role-cards/role-readiness/acceptance-criteria/change-package 任一 step id）在派验收判定前增加机械门槛：
- 实施前标准缺失/为空 ⇒ 派 Verifier 写 `docs/acceptance/<flowId>-criteria-v1.md`（任务含方案版本/意图/团队计划/风险档位与 §7.2 结构清单；`request_confirmation(cardKind=write)` 写盘；**不发验收卡**），写 `dispatch.accepted{targetRoleId:"verifier", stepId:"acceptance-criteria"}`（账本+运行期去重，不循环），并 Lead 系统行说明阻塞；标准补齐前不派判定。
- 变更包 `docs/scheduling/<flowId>-change-vN.md` 缺失/为空/缺 `riskTier`（T0–T3）⇒ 不派判定 + Lead 系统行（原因去重）。
- 门槛齐备 ⇒ 判定任务 `buildAcceptanceTaskMessage` 带标准/变更包路径、`riskTier`、报告路径 `docs/acceptance/<flowId>-report-v1.md`（首行五项）与 `docs/verification/` 附件要求、证据复用/失效规则；v2 计划另要求核对模块覆盖/写集/并行组/dependsOn 与 MapReduce 证据（按模块分片、每分片独立原始日志、Reduce 合并 manifest，缺失判 insufficient evidence）；判定派发仍写 `dispatch.accepted{targetRoleId:"verifier", stepId:"verification"}`。legacy 流程保持原行为（G4/O4 迁移兼容）。

**收尾推进（2026-10-18 真机缺口：流程完成后自动派验收）**：项目角色回交送达 Convener、且 Convener 本轮 `settled` 后，`SessionManager` 经 `deps.onHandbackSettled({projectRoot,runtime,roleId,flowId,evidence})` 上报（flowId 由该回交来源轮的 `dispatch` 条目继承；缺失/多流程不猜、不推进；空 turnId 的 legacyTerminal settled 用 `origin ?? origins.running` 定格）。Interface 仅在 trio 下检查：优先 `docs/flows/<flowId>.yaml`（`parseFlowStateYaml` + `evaluateFlowCompletion`，步骤按显式 `kind` 对账证据），无 YAML 才回退 legacy Markdown（`flowCompletionIssue`）——任一不满足 ⇒ 不派 + Lead 系统行（原因去重；后续事件可再检查，不是循环）。全部满足 ⇒ 后台开 Verifier 并投递**唯一一条**任务（`buildAcceptanceTaskMessage`：流程状态 YAML + 回交/核对报告路径 ≤10 条；质量基线八项、真实启动/演示、架构核对、实施前标准/变更包/档位/证据复用、v2 模块覆盖与 MapReduce manifest/分片原始证据；要求汇总证据并出验收卡、不自行验收），系统行「流程 <flowId> 步骤已全部完成，已自动派发验收复核给 Proof（工作中）」；**每 flow 同版本只派一次**（运行期 Set 带 flow YAML mtime + 账本 `dispatch.accepted` 时间），失败如实系统行、不循环重试。**不自动验收、不代批**——验收卡仍走 decision 开关/判断 agent 或客户手批；Verifier settle 后 Lead 系统行提示报告路径 `docs/acceptance/<flowId>-report-v1.md`（附件 `docs/verification/`）。

**治理唤醒引擎择路（2026-10-27 真机修复：ready-wake 误用 Claude）**：`resolveNoteRuntime`（ready/delivered/协调唤醒与系统行共用）优先级＝显式 runtime → 当前角色会话 `activeRuntimeFor` → 本进程治理会话 `governanceRuntimeFor` → 持久化 per-project 选择 / `.ans/sessions` 磁盘证据 / 凭据可用性（`resolveAcceptanceRuntime`，绝不无凭据回退 claude）→ 真实事件弱提示。`acceptanceRuntimeHints` 只由真实会话事件更新；应用 `delivery-note` 系统行（UI 常用 `"claude"` 兜底）不再写入，避免覆盖项目已选的 Pi。项目无可用引擎时如实 `runtime-unresolved`（不派发、不重试）。

**一项目一卡（三权 §6.1 硬约束 / §九-10，2026-10-17）**：`createCustomerInputChannel` 按 `projectRoot` 串行——同项目同一时刻只呈现一张待客户决定卡；后续请求**入队、不调用 presenter**（`queuedCount()` 可见），状态经 `onQueued(payload, waitingFor)` 外推，主进程推 `session:operator-queued`（载荷 `{...OperatorRequestPayload, waitingFor}`，preload `onOperatorQueued(cb)`）让 UI 显示「等待前一个决定」。第一张 resolve/取消/超时/会话失效后按到达序呈现下一张；排队项随 `signal` 中止出队（`unavailable`）、`rejectAllPending`/窗关时与活动卡一并 `declined` 清空（fail-closed）。**不自动合并、不自动批准**；排队中的 id 不可作答（`expired:true`）。`pendingCount()`/`pendingRoles()` **同时计入已呈现与排队中的请求**（排队中的角色同样在「正确等待客户」，看护 #1 不误报）；`queuedCount()` 单列排队数；`replayPending()` 重推已呈现卡与排队状态行（不呈现排队卡）。适用范围＝本通道全部请求：仅内置治理角色（trio 三人与 su）会注入该通道，项目角色从不经过；single/su 语义不变（仅有并发卡时串行化）。

**四角色 W6-B（2026-10-18；评审 `2026-10-18_design_governance-liaison-review.md` §5.3/§5.4/§6.1/§7.2）**：

- **能力路由**（`SessionManager.open`，按 `governanceFunction`，不硬编码 id）：`liaison` 只注入 `handOffIntent`（**不注入 `customerInput`**——Liaison 只用聊天，`request_confirmation`/`request_choice` 结构性不存在）；`proposal`（Rapporteur）注入 `customerInput` + `requestClarification`；`nomination`（Nominator）安装能力不变；`schedule`（Convener）派发/看护/恢复/只读 shell 不变；single/su 旧能力集逐字不变（两新能力不注入）。`SessionManagerDeps.openRoleSession` 入参新增 `handOffIntent`/`requestClarification`，原样透传编排。
- **意图交接投递端**（`deliverIntentHandoff`）：编排已完成意图文件/去重/每轮一次校验并写 `intent.handed-off`（**编排唯一写入者；桌面不重复写**）；桌面在收到成功派发的载荷后**后台**打开 Rapporteur（`openBackground`，同引擎）→ `sendBackground` **唯一一条**任务（模板 `buildIntentHandoffMessage`：引用 `docs/intents/<intentId>.md`、声明「意图记录不是客户批准」、要求用提案卡/澄清，附 `summary`）→ 成功系统行「已交给报告员（工作中）」/「报告员工作中，已排队」；**投递成功后**写账本 `dispatch.accepted{actorRoleId:"app", power:"app", trigger:"intent-handoff", targetRoleId:"rapporteur", intentId, flowId?, messageSummary≤200, runtime}`（失败不写、账本不可写只记诊断，均不重试）。失败系统行「应用无法把意图交给报告员：<原因>；未重试」并回执 `{ok:false}`。**不抢 `activeRoleId`/不切 pane、不重试、不自动批准**。**有界（2026-10-26 客户反馈「20s 超时误报」）**：打开/投递各受总预算（缺省 45s）+ 阶段预算（缺省 = 总预算 45s，`SessionManagerDeps.handOffIntentLimits` 可注入）约束。投递超时后先对账目标会话：`isRoleBusy || hasPendingDelivery` ⇒ `{ok:true}`（「已交给策划（工作中）」+ 系统行 + `dispatch.accepted` 审计；晚到失败仅诊断/补系统行，不翻转回执、不重复写账本）；目标既不在跑也无排队 ⇒ `{ok:false}` 如实回执 + 系统行；打开超时说明「可能仍在启动，未投递」。**目标忙时 `sendBackground` 入队（`queued:true`）即成功，绝不等待空闲**。
- **意图交接前自动创建流程骨架**（2026-10-26 客户反馈）：`deliverIntentHandoff` 投递前调用 Pipeline 公共出口 `ensureFlowSkeleton`（`SessionManagerDeps` 无新增导出；实现为私有 `ensureIntentFlowSkeleton`）：按 `docs/intents/<intentId>.md` frontmatter 的 `flowId`（缺失回落 `intentId`）与 `qualityTier`（缺失/非法回落 `production`）**幂等创建** `docs/flows/<flowId>.yaml`（`status: skeleton`，仅通用步骤；已存在不覆盖）；失败只诊断、不阻断交接、不写 `.ans`/账本。`interface.ts::advanceGovernanceFlow` 只读解析现有 flow YAML，`status === FLOW_SKELETON_STATUS`（Pipeline 公共出口常量，不复制字面量）时向 `buildGovernanceAdvanceMessage` 传 `flowStateSkeleton`：提案接受后的 Convener 文案改为「写团队计划 → `request_confirmation(cardKind=schedule-write)` 一次性替换为完整流程（保留 contract-freeze 证据、去掉 status: skeleton）」；完整 flow / 无 flow 的既有文案不变。
- **澄清送达端**（`deliverClarification`）：编排已判两轮上限并写 `clarification.requested`；桌面只在主入口（`primaryRoleId`，trio=liaison）落系统行「报告员需要澄清：<question>」。**不弹决定卡、不占「一项目一卡」队列、不改权力/写权**；客户在 Liaison 回答后由 Liaison `hand_off_intent{handoffKind:"clarification"}` 再交接。
- **决定卡镜像**（`OperatorRequestPayload.mirrorRoleId?` + `governance-advance.ts::isMirroredGovernanceCard`）：仅 `governanceModel === "trio"`、卡片种类为 `proposal`/`appointment`/`appointment-write`/`schedule-write`/`acceptance`/`write`、且来源角色 ≠ `primaryRoleId` 时给出主入口 id；无 `cardKind`/single 不镜像。**2026-10-18 真机反馈**：报告员的写入确认卡（`write`）必须能在联络官作答，故 `write` 纳入镜像——本条**覆盖**评审 §6.1 原表「write 不镜像」；仍仅 trio 治理角色会走该通道（项目角色从不注入 `customerInput`）。**同一请求 id、同一份 pending、同一个 respond 只结算一次**——第二次作答返回 `expired:true`（两侧冻结）；只有 active 卡调用 presenter（排队卡不物化，只走 `onQueued` 聚合行）。不改卡片内容/选项/审计，不产生第二份账本决定或第二次 `onNextStep`。IPC 仍走既有 `session:operator-request`（载荷原样透传，`onQueued` 的 `{...payload, waitingFor}` 同样携带）；`main.ts`/`preload.cjs` 无需新增通道。
- **审计**：`dispatch.accepted`（应用推进）与 `intent.handed-off`/`clarification.requested`（编排写入）都**不是客户批准**；三者均不写 `customerDecision`/`decisionEvidence`。
- **真机阻塞修复（2026-10-18）**：① **任一内置治理角色（liaison/rapporteur/nominator/convener）`settled` 后**，Interface 异步 `listProjectFn` → `listingCache.set` → `emitProjectChanged`（同项目串行 + 突发合并；失败只记诊断，不打断会话/事件外推）——Nominator 同一轮写出的角色卡随即对 `role_status`/`dispatch_task` 可见。② `role_status` 的指定角色 miss、`routeDispatch` 的目标 miss ⇒ **强制刷新一次再重试**（只一次，仍缺才如实拒绝）。③ `advanceGovernanceFlow`：来源角色本轮仍在跑（决定卡在本轮中途作答）⇒ 先 `waitForRoleSettle` 等其 `settled`（一次、上限 60s；超时/会话释放只记诊断后继续），再刷新 listing，然后才后台派发——不循环重试。会话释放时等待者按 `false` 结算，不悬挂。（2026-10-22 第 1 项起 appointment 决定**直接派 Crew 写卡**；写卡结构校验通过后才派 Convener 做 `role-readiness`，见上节。）

**2026-10-17 增** `tier: "risky"|"review"|"deny"|null` 与 `policy: "su-approval"|"project"`（桌面自有类型，不改契约家 `OperatorPrompt`）：从 `display.reason` **行首**匹配 `su-审批档[tier]`（前缀经编排 `shell-arming.ts` 公共再导出；先匹配前缀，避免既有 `/risky/` 泛匹配）。`policy=su-approval` 时 `reasonPlain` 含「逐条客户批准」「拒绝/超时/通道不可用 = 拒绝」「批准后可能绕过 ANS 文件写边界」；deny 用「硬拒类（deny）」、risky/review 各用其档位名。项目角色三层链恒 `tier:null`/`policy:"project"`，原文映射逐字不变。shellConfirmRespond 仍仅恰 allow:true 才接受。

**su 审批档注入（客户裁定 2026-10-17；三权 W3 起收窄为 single）**：`SessionManager` 对 **single 模型下的内置治理角色（su）** 把 `deps.shellArming`（(c) 实件）＋ `deps.shellOperatorChannel`（(a) 通道，**su 也构造**，绑定 roleId/projectRoot/runtime/signal）经 `openRoleSession({shellOperatorOnly})` 交给编排 `assembleOperatorShellGate`：只读白名单直放（0 卡），`risky`/`review`/`deny` 一律客户逐条批准（deny 也可批准）；**不接 (b)**（su 不自审）；缺件 ⇒ 不传 ⇒ 不 arm。**trio 三人一律不接审批档**（评审 §5.6）；Convener 仅经 `shellReadonly` 收同一份 (c) 实件（`(c)=allow` 直接执行，risky/review/deny 一律拒绝、0 卡、不带 operator channel），Rapporteur/Nominator 无 shell。项目角色仍走 `shellArming` + `shellOperatorChannel` 三层链。

新增 `onOperatorExpired(cb)` / session:operator-expired：`{id,roleId,projectRoot?,runtime?,reason}`，同时覆盖 customer confirm/choice 与 shell，id 分别为 op-* / sc-*。UI 按身份定格旧卡。

Customer callback 第二参保留 O1 的原 CustomerInputMetadata.signal；session lifetime 信号为本地补充。Shell 公共 OperatorChannelFn 没有原 signal，Window 只向自己的 presenter 传本地精确句柄轮次 metadata；abort、dispose、settled、send 拒绝、presenter 时限都清理旧 pending。内部 signal 不进入 IPC。旧句柄流不能使新卡失效。发行和 shell 执行前原 signal 检查仍由编排/核心实施。

## 「替我审」自动判断（P4，2026-10-17；PM 评审 §5.2/§6.5/§6.6）

**开关（主进程权威）**：`createShellJudgeSwitch()`（`app/desktop/interface.ts`，纯内存）——默认 `false`；`main.ts` 在 `loadInterface()` **开始前** `reset()`（启动/渲染重载复位）；不写 localStorage/`.env`/项目文件。`main.ts` 与 Interface 共持**同一实例**：通道在**调用当刻**读 `isEnabled()`，所以切换**只影响之后新到的 `(a)` 请求**，已挂起卡不受影响。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| getShellJudgeState() | shell:judge-get（无参） | `{version:1, ok:true, enabled}` |
| setShellJudgeEnabled(enabled) | shell:judge-set `{enabled:boolean}`（桥内强制布尔） | `{version:1, ok:true, enabled}` \| `{ok:false, error}`（**失败不改状态**） |
| onShellJudgeState(cb) | 订阅 shell:judge-state（主→渲） | `{version:1, enabled}`——开关变化/重载复位/初次加载后推送 |
| onShellJudgeResult(cb) | 订阅 shell:judge-result（主→渲） | `ShellJudgeResultPayload` |

两个入站 handler 在 `main.ts` 内**各自**校验 `event.sender === win.webContents`（`isShellJudgeIpcSender` 纯同一性谓词）；不依赖通用 registrar。诊断：`shell-judge.toggled`（enabled/source/at）、`shell-judge.set.rejected`（reason）、`shell-judge.row.failed`（requestId/toolCallId/verdict）。

**通道三态（`app/desktop/operator-channel.ts`）**：`CreateOperatorChannelOptions` 增 `judge?: {isEnabled, timeoutMs?}`（缺省 **135000ms**：driver 120s + 15s，由 `ANS_SHELL_JUDGE_TIMEOUT_MS` 派生；独立于确认卡超时）与 `emitJudgeResult?`。开关关 / 无 `metadata.judge` / `metadata.signal.aborted` ⇒ **原 `present` 路径逐字不变**。开启后：

- `allow`：**先发结果行**（`ShellJudgeResultPayload`；投达失败或缺 `emitJudgeResult` ⇒ `manual/row-failed` → 原卡）→ `{outcome:"allow", operatorId:"judge:<engine>", judge}`。
- `deny`：格式化 §8.4 文本（说明/原因/替代方案/出路）→ 发结果行（失败**只记诊断**）→ `{outcome:"deny", operatorId:"judge:<engine>", reason, judge}`；**不调 presenter、0 卡**。
- `manual`：写 `display.judgeNotice`（按 reasonCode 人话，附「规则判定仅作参考；判断 agent 未完成时才由你手批」；`row-failed` 专用文案）→ 原 `present`；审计归人工（**不写 `judge`**）。
- **deny 档（客户 D1）**：judge `allow` **照常放行**，只按 `request.tier === "deny"` 置 `hardDenyOverride:true` 与 `label:"deny 档 · judge 放行"`；**无 hard-floor 转换/拦截/弹卡**。

判断请求由会话闭包给出：`roleId/projectRoot/runtime/turnText/judge`；`policy/tier` 由 `OperatorPrompt.reason` 行首 `su-审批档[tier]` 解析（否则 `project`/`null`）。`ShellCommandDisplay`/`ShellConfirmRequest` 增可选 `judgeNotice`（`buildShellConfirmRequest` **原样拷贝**，不进入 `reasonRaw`）。

**审批档展示角色化（2026-10-19 客户反馈）**：新增导出 `approvalRoleDisplayName(roleId?, displayName?)`——single/su、缺省、非内置 id ⇒ `"SU"`；trio 内置治理角色（liaison/rapporteur/nominator/convener/verifier）⇒ 门禁引擎注册表显示名（`Lead / 主理` … `Proof / 验收`；经 Service 公共出口 `resolve-boundary.ts::governanceRoleOf` 只读消费）。`plainReasonFor(reason, roleDisplayName?)` 与 `buildShellConfirmRequest(id, display, roleDisplayName?)` 把审批档人话改为「<角色名> 审批档：<tier 人话>——…」（三条必备披露不变）；`createShellConfirmPresenter` 按 `metadata.roleId` 解析后构建卡片。**内部 `reasonRaw` 的 `su-审批档[tier]` 前缀、`tier`/`policy` 值与解析语义逐字不变**（解析兼容）；项目角色 `policy=project`，不显示治理角色名。

**2026-10-18 客户裁定（第一层规则不拒绝任何请求）**：c 规则只快速放行/作参考，**所有拒绝由判断 agent 做出**；risky/review/deny 均交给 (a)。桌面 (a) 通道对 deny 档**同样调用 judge**（无 tier 短路）；结果行/审计保留 c 规则判定（`policy/tier`）与 judge 结论（`verdict/reasonCode`）；诊断 `shell-judge.decision` 以 `decision:"<policy>:<tier 或 null>:<verdict>"` + `outcome` + `reasonCode` 同时保留两者。single/su 旧路径（开关关/无 judge）逐字不变。

**会话装配（`app/desktop/session.ts`）**：每会话用**同一份** `runtimeOptions` 与已构造的 `createAdapter` 工厂经编排 `createShellJudge` 生成闭包（`SessionManagerDeps.createShellJudge`；Interface 缺省注入真实实现，经 `govern-session.ts` 薄再导出，**不直接导入私有 `common/编排/`**）；构造失败 ⇒ 不注入（回原 present）。`LiveSession.lastUserText` 在**真实投递**（直发/出队/派发/回交）时写入，UTF-8 ≤4096 字节（超出截断、不据此 manual）；`metadata` 在调用当刻从活会话读取 `turnText`/`judge`；会话 `dispose` 即清两项。三人（su/项目角色）共用；不改既有 shell 审批档/三层链。

## 双开关「替我审批」/「替我决策」（P4，2026-10-18；PM 评审 §三/§四/§八/§九/§十二）

**两个开关是两套独立状态**（同一 `createShellJudgeSwitch()` 实现，**不同实例**）：都默认 `false`、只在主进程内存、启动/渲染重载 `loadInterface()` 复位、不持久化、互不影响。组映射唯一来源＝`src/model/runtime.ts::GOVERNANCE_CARD_GROUP`/`governanceCardGroup`（桌面不再写第二张表）：`write`/`appointment-write`/`schedule-write`→`approval`；`proposal`/`appointment`/`acceptance`/`intent-confirm`/`decision`→`decision`。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| getShellJudgeState() | shell:judge-get（无参） | `{version:1, ok, enabled, available}` |
| setShellJudgeEnabled(enabled) | shell:judge-set `{enabled:boolean}`（桥内强制布尔） | `{version:1, ok, enabled, available}` \| `{ok:false, error, available}`（**失败不改状态**） |
| onShellJudgeState(cb) | 订阅 shell:judge-state | `{version:1, enabled, available}` |
| onShellJudgeResult(cb) | 订阅 shell:judge-result | `ShellJudgeResultPayload`（shell judge，字段不变） |
| getDecisionJudgeState() | decision:judge-get（无参） | `{version:1, ok, enabled, available}` |
| setDecisionJudgeEnabled(enabled) | decision:judge-set `{enabled:boolean}`（桥内强制布尔） | 同上；失败不改状态 |
| onDecisionJudgeState(cb) | 订阅 decision:judge-state | `{version:1, enabled, available}` |
| onOperatorJudgeResult(cb) | 订阅 `session:operator-judge`（主→渲） | `OperatorJudgeResultPayload` |

`available` 是可选加法（本版本恒 `true`；渲染侧只在明确 `false` 时禁用，不显示假开启态）。四个入站 handler 各自校验 sender；诊断 `decision-judge.toggled` / `decision-judge.set.rejected`。`OperatorJudgeResultPayload`＝`{version:1, id, requestId, anchorKey, toolCallId, roleId, projectRoot?, runtime?, at, group, cardKind, flowId?, engine, model?, reasonCode, reason?, selected?, confirmed?, paths?, pathDecisions?, evidence?, durationMs?, readCalls?, readBytes?}`；只在 `approve` 结算且结果行投达成功后出现。

**判断发生点与状态机（`app/desktop/customer-input.ts`）**：只在 `presentEntry` 调用 `presenter` **之前**判断；`ChannelEntry.state` 增 `judging`。`shouldJudge` 全部满足才调用——presenter 存在、注入了 `ctx.governanceJudge`（或 `opts.judge.fn`）、`cardKind` 有组、所属组开关开（主进程权威）、`ctx.governanceModel === "trio"`、`flowId` 非空、信号未中止、`metadata.judgeContext` 存在。`judging` 占住一项目一卡但**不进 pending**：`pendingCount/queuedCount/pendingRoles` 不计、`judgingCount()` 仅供诊断、`respond` 对判断中 id 回 `expired:true`；`judged=true` 保证同一请求只判断一次，`replayPending` 不重判。

- `approve`：结算前**再查开关**（关 ⇒ `manual/switch-off`）→ 防御复核 group/cardKind/value（选项 ⊆ 卡片、单选恰一、confirm 恰 `confirmed:true`）→ **先** `emitJudgeResult`（缺失/抛错 ⇒ `manual/row-failed`）→ 同一 `settleEntry` 结算为 `{outcome:"answered", value:{selected}|{confirmed:true}, operatorId:"judge:<engine>", judge}` → `notifyNextStep`/`drainProject` 恰一次（**0 卡、1 行**）。
- `manual`（负向/证据不足/读取失败/超时/引擎不可用/group 不符/`judgeContext.unavailableReason`/开关关闭/中止/结果行失败）：原卡 + `OperatorRequestPayload.judgeNotice`（`row-failed` 单列；带「代审批/代决策」）。不写账本决定；客户手答仍归 `customer-input`。回落**按组、按卡、整卡**，另一组不受影响；判断中关开关不追溯已挂起卡（结算前再查一次）。
- **治理 judge 通道层防御超时**（2026-10-18 真机修正；同日 driver 默认上调后再次同步）：driver 超时（`ANS_GOVERNANCE_JUDGE_TIMEOUT_MS`，默认 **120s**，编排解析）**+15s 余量**，缺省 **135s**；非法/缺失回 135s；显式 `judge.timeoutMs` 原样使用（测试/宿主）。用 `AbortSignal.timeout`（不引入 `setTimeout/setInterval`）；超时提示带**实际时长**（`判断超时（>135s）`/`（>20ms）`）。**shell judge 的通道超时独立派生**（`ANS_SHELL_JUDGE_TIMEOUT_MS`，driver 默认 120s + 15s 余量 ⇒ 135s，见 §「替我审」），两套互不影响。`rejectAllPending`/`cancel` 把 `judging` 一并结算，迟到结果见 `state !== "judging"` 丢弃。
- 结果行人话摘要 `judgeResultSummary(payload)`：`judge 代批 · 代决策：接受提案（accept）/任命 <ids>/验收通过（accept）· 流程 <flowId>`；写盘族 `judge 代批 · 代审批：确认写入 <n> 个路径（…）`；`cardKind=decision` 的结果行为「judge 代批 · 代决策（自动代理）：已按唯一推荐项…不是客户本人选择」+ `main.decisionCard.notApproval`（决策卡不是验收、不是客户批准，也不构成验收/提案/任命决定，不触发 gate/验收）。

**会话装配（`app/desktop/session.ts`）**：`LiveSession.governanceJudge`；仅在 `governanceModel === "trio"` 且客户交互通道已接时，用**同一份** `runtimeOptions`/`createAdapter` 经 `SessionManagerDeps.createGovernanceJudge`（Interface 缺省真实实现，经 `govern-session.ts` 薄再导出）构造；构造失败 ⇒ 不注入。`customerInput` 闭包 ctx 增 `governanceModel/governanceJudge/turnText`（调用当刻读活会话），`metadata`（含编排计算的 `judgeContext`）**原样透传**；dispose 清空。single/su/Liaison 不注入。

**主进程（`app/main.ts`）**：客户通道 `judge.isGroupEnabled = group === "approval" ? shellJudgeSwitch.isEnabled() : decisionJudgeSwitch.isEnabled()`；`emitJudgeResult` 推 `session:operator-judge`（窗口已关时**抛错** ⇒ 通道降级 `row-failed`），并经 `desktop.emitJudgeProgress(payload)` best-effort 落主入口 Liaison 进度行（`emitSessionEvent` 的 `message`，`detail.source:"judge-decision"`；来源即主入口不重复、失败只诊断）。`advanceGovernanceFlow` **零改动**（代批成功仍经 `notifyNextStep` 触发）。

## decision 卡应用侧校验与「替我决策」默认推荐（2026-10-26 客户新增）

**发卡前校验（`customer-input.ts::evaluateDecisionCardRequest`，在任何 presenter/判断 agent/排队之前）**：结构规则（仅 trio convener、`kind:"choice"`、合法 `flowId`、至少 `DECISION_CARD_MIN_OPTIONS` 个选项、选项 `id` 非空且不重复、**恰好一个** `recommended: true`）**单一来源＝编排 `common/编排/decision-card.ts::validateDecisionCardRequest`，经 Pipeline 公共出口 `src/pipeline/orchestration/run-role.ts` 只读导入**；桌面包装不复制第二份判定，只做：① 共享 `applicable:false`（非 decision 卡）⇒ `ignore`（旧行为零变化）；② 共享 `ok:false` ⇒ 按 `reasonCode` 选 `main.decisionCard.invalid`/`noRecommended` 并以共享 `detail` 组文案；③ 桌面特有防线——内置治理角色发出「有 `recommended: true` 但完全没有 `cardKind`」的 choice 卡 ⇒ `missing-card-kind` 拒发（共享函数对缺 cardKind 返回 not-applicable；编排 trio 路径已有同向守卫，桌面覆盖 direct/legacy/single 通道）。任一拒绝由调用方返回 `{outcome:"declined", reason, notPresented:true}`：不调用 presenter、不排队、不占「一项目一卡」、不写账本、不带 `operatorId`——**不冒充客户拒绝**。请求对象原样透传，`options[].recommended` 不重建/不丢失；显式其他 `cardKind`/项目角色的 `recommended` 忽略。校验通过后 `ChannelEntry.decisionCard={flowId, recommendedOptionId}` 定格推荐项。`DECISION_CARD_MIN_OPTIONS`/`DecisionCardRejectReason`/`DecisionCardValidation` 由本模块再导出。

**「替我决策」确定性默认推荐（`tryAutoSelectDecision`）**：`presentEntryNow` 先于判断门调用。条件全部满足才代选——发卡前校验通过、「替我决策」开关开（主进程权威 `isGroupEnabled("decision")`）、会话信号未中止、有可用运行时（审计 engine）、推荐项仍在卡上、`emitJudgeResult` 已注入且投达成功。满足 ⇒ **不调模型、不呈现客户卡**，直接结算 `{outcome:"answered", value:{selected:[推荐项]}, operatorId:"judge:<engine>", judge:{group:"decision", cardKind:"decision", engine, reasonCode:"recommended-default", selected}}`（**judge 代批，不是客户本人**），并发一条 `session:operator-judge` 结果行（`group/cardKind=decision`）。任一不满足/异常（开关关、结果行缺失或抛错、运行时缺失、推荐项被改写、中止）⇒ 返回 false，走既有 `presentNow` 客户卡路径，**绝不擅自代选**；`planJudge` 对 decision 卡显式返回 `undefined`（永不交给模型 judge）。

**结果/账本/下一步**：编排据 outcome 写 `customer.decision{decisionKind:"material-choice", customerDecision:"accepted", selectedOptions:[选中项]}`（judge 代选 `decisionEvidence.kind="judge"`；客户手选 `"customer-input"`），独立于提案/任命/验收：不写 `acceptance`/`proposal-*`/`appointment`/`targetRoleIds`，不被 gate/`latestAcceptanceDecision`/flow `customer-decision` 证据识别；桌面 `deriveGovernanceNextStep` 对 decision 返回 `null`（`onNextStep` 零调用），验收分诊前闸只对 `acceptance` 卡。**客户手选系统行**（`main.decisionCard.selectedRecommended`/`selectedOther`）本批未新增 IPC，由既有 `request_choice` tool 回执与卡面 `ui.decisionCard.notApprovalBadge` 承担（见变更记录 §五-1）。


项目 pickProject/listProject；listProject roles 原样转可选 readonly group/groupDuty，窗口不解析组别。外开、选图/附件、诊断/显式恢复、窗口控制保留已有白名单方法。`app:recovery-state` 增 runtime。所有订阅均返回取消订阅函数；preload 不暴露 Node 能力。未改动通道的完整历史表见[冻结归档](../桌面应用/api-spec.md)。

## I1 治理记录状态（existing-project-compat V1，2026-10-17）

`ListProjectResult` 新增 `governanceRecord: GovernanceRecordStatus`（`{state: "present" | "missing" | "invalid" | "pin-mismatch"; reason?: string; pinFiles?: PinEvidenceFile[]; pinCount?: number}`；`GovernanceRecordState`/`GovernanceRecordStatus` 定义于 `app/desktop/project.ts`，`interface.ts` 原样再导出）。`listProject` 在枚举后经**既有单一授权链** `buildEffectiveProjectConfig` 读取 `.ans`（无则回退运行期同意；不可用则 fail-closed），由纯函数 `deriveGovernanceRecord` 用载入器事实 `source.kind`/`source.acceptance.accepted`/`source.downgradeReason` 与 `project.governanceBoundary.path` 派生，再由 `deriveGovernanceRecordWithPins` 在 `present` 上合入门禁引擎的只读 pin 证据（2026-10-17 C1）：

| state | 判据 | 含义 |
| --- | --- | --- |
| `present` | `kind === "ans"` 且 `accepted === true` 且治理边界路径 trim 非空，且全部 pin 目标哈希一致 | 记录存在且与盘上边界一致；**不新增字段** |
| `missing` | `kind === "builtin-fallback"` | 无 `.ans/project.json`；即便 fallback 是运行期同意（accepted:true）也是 missing |
| `invalid` | `ans-invalid`，或 `ans` 但未接受，或治理边界路径为空；或 pin 缺失/空/形状非法/检查异常 | 记录不可用；`reason` 只取载入器降级原文（缺失时给等价原因）或证据检查原因 |
| `pin-mismatch` | 记录结构可用，但至少一条 pin 目标缺失、不可读或 SHA-256 不符 | 带 `pinFiles`（仅不一致项，`path/pinned/actual/status`，按 pin 原顺序）与 `pinCount`（含一致项）；未确认前会话不可开、写入被拒 |

`governanceRecord` 与 `hasRoles` **相互独立**；`missing` 的动作可见谓词固定为 `hasRoles === true && governanceRecord.state === "missing"`，`pin-mismatch` 的动作由桌面UI 的单一谓词 `governanceActionFor` 给出。本层**只读**：不写文件、不建目录、不触发 finalize。`DesktopDeps.loadEffectiveConfig` 可注入（缺省＝共享载入器 `src/common/shared/config-loader.ts::loadEffectiveConfig`，只读导入、不复制），并透传给 `SessionManager`，保证界面派生与会话授权链同源。`DesktopDeps.inspectPinnedBoundariesFn` 可注入（缺省＝Service 公开出口 `src/service/boundary/resolve-boundary.ts::inspectPinnedBoundaries`，门禁引擎唯一哈希实现）；检查异常一律降级 `invalid`（`pin 证据检查失败：<message>`），**绝不让 `listProject` 崩**。

测试注入面新增 `createRuntimeAdapterFactoryFn`、`runtimeOptions`；默认全部引擎走 Pipeline 工厂。旧显式 createPiAdapterFactoryFn/createDemoAdapterFn 保留原测试接缝及真实 boundary，未选择它们时不绕行到 demo。envFilePath/piConfigEnv 可注入；开发测试只用临时假 env。

已知原有直接 public 门禁枚举/规则导入与 legacy demo/request-anchor 的 Provider 常量/工具导入延续本次前已批准结构；新引擎工厂和历史均通过 Pipeline，不增加 Provider/SDK 跨层调用。真实窗口交互由 U1/T1 提供独立证据。

## I2 治理记录预览/建立接线（existing-project-compat V1，2026-10-17）

| 层 | 名称 | 请求 | 返回 |
| --- | --- | --- | --- |
| IPC | `project:governance-preview` | `{projectRoot, governanceModel?: "single"\|"trio"}` | `GovernancePreviewResult` |
| IPC | `project:governance-establish` | `{projectRoot, confirm: true, governanceModel?: "single"\|"trio"}` | `EstablishGovernanceResult` |
| preload | `previewGovernanceRecord(projectRoot, governanceModel?)` | 同上 | 同上 |
| preload | `establishGovernanceRecord(projectRoot, governanceModel?)` | 桥内固定 `{projectRoot, confirm: true, governanceModel?}`（仅接受合法值） | 同上 |

`DesktopInterface.previewGovernanceRecord({projectRoot})` / `establishGovernanceRecord({projectRoot, confirm:true})` 经编排 Pipeline 公共出口 `src/pipeline/orchestration/govern-session.ts`（B2 薄再导出）调用机制——**不**直接导入 `src/common/编排/finalize.ts`。机制输入只有 `projectRoot`（边界、授权来源、写路径均由机制内部构造）。

守卫（PM 评审 §4.6，本层负责 1–3）：① `projectRoot` 非空且等于当前导入项目 `importedProjectRoot`，否则合成 `invalid-request`；② establish 必须 `confirm === true`，否则 `invalid-request`；③ 同项目在途互斥由**机制内部**负责（并发第二次得到 `busy`），本层不造第二份（渲染侧重复点击由 UI 禁用）。guard 拒绝时**不调用机制**、零写入；establish 的 guard 回执固定 `phase:"guard"`、`status:"blocked"`，`projectJsonRel`/`manifestRel` 为固定相对路径（`.ans/project.json` / `docs/bootstrap-manifest.md`，与 `finalizeRelPaths` 输出同值）。

成功判据＝`ok && phase === "write" && finalize.status === "completed"`。成功后的收尾（顺序固定）：① 调用**既有** `SessionManager.refreshStaleBoundaries()`（O-1 陈旧边界刷新入口；在跑轮次跳过、逐会话失败隔离）——**先于清缓存**，因为重建路径经 `getListing` 取角色表；② `listingCache.delete(projectRoot)`；③ 复用**既有** `DesktopDeps.emitProjectChanged`（main.ts 推 `project:changed`），渲染侧按既有消费面重新 `listProject`（状态随 `.ans` 变 `present`、动作隐藏）。

机制错误（`busy` / `already-established` / `invalid-record` / `no-roles` / `nothing-to-pin` / `unparseable-governance-doc` / `blocked`）原样透传，不重写 `code`/`message`。`DesktopDeps.previewGovernanceRecordFn` / `establishGovernanceRecordFn` 可注入（缺省＝真实机制）。

## C1–C3 治理记录 pin 不符的重新接受恢复（2026-10-17，PM 评审 §5.3）

`app/desktop/project.ts` 新增（纯映射 + 只读派生，`app/desktop/interface.ts` 消费）：

```ts
export function applyPinEvidence(record, evidence): GovernanceRecordStatus;
export async function deriveGovernanceRecordWithPins(input: {
  projectRoot: string;
  record: GovernanceRecordStatus;
  pins: PinEntry[] | undefined;
  governanceBoundaryPath?: string;
  inspectPinnedBoundariesFn?: typeof inspectPinnedBoundaries;
}): Promise<GovernanceRecordStatus>;
```

映射（逐字按评审 §5.3）：`record.state !== "present"` → 原样返回、**不做任何哈希**；`pins` 缺失/空 → `invalid` +「治理记录未提供可验证 pin」；evidence `invalid` → `invalid` + reason；`ok` → 原 `present`（**不新增字段**）；`mismatch` → `pin-mismatch` + `pinFiles` + `pinCount`；任何异常 → `invalid` +「pin 证据检查失败：<message>」，**永不抛错**。治理边界路径非空时作为 `requiredPath` 传给证据检查（治理边界必须被至少一条 pin 覆盖）。

| 层 | 名称 | 请求 | 返回 |
| --- | --- | --- | --- |
| IPC | `project:governance-reaccept-preview` | `{projectRoot}` | `GovernanceReacceptPreviewResult` |
| IPC | `project:governance-reaccept` | `{projectRoot, confirm: true, previewDigest}` | `ReacceptGovernancePinsResult` |
| preload | `previewGovernanceReacceptance(projectRoot)` | 同上 | 同上 |
| preload | `reacceptGovernancePins(projectRoot, previewDigest)` | 桥内固定 `{projectRoot, confirm: true, previewDigest}` | 同上 |

`DesktopInterface.previewGovernanceReacceptance` / `reacceptGovernancePins` 经编排 Pipeline 公共出口 `src/pipeline/orchestration/govern-session.ts`（B2 薄再导出）调用机制——**不**直接导入 `src/common/编排/finalize.ts`。机制输入只有三个钉死字段（项目根、确认、预览摘要）；边界、授权来源、pin 列表与写路径均由机制内部构造/重算。

本层守卫只做评审 §5.3 的 1–3：① `projectRoot` 非空且**严格等于** `importedProjectRoot`，否则合成 `invalid-request`（preview 回 `{ok:false,status:"invalid-request",message}`；reaccept 回 `{ok:false,status:"invalid-request",phase:"guard",wrote:[],message}`）；② `confirm === true`；③ `previewDigest` 为非空 64 位十六进制（严格 `/^[0-9a-fA-F]{64}$/`）。guard 拒绝**不调用机制**、零写入，`message` 均含「本次未写入任何文件。」。机制结果（preview 的 busy/no-record/invalid-record/not-needed/blocked；reaccept 的 completed/write-failed/blocked/not-needed/no-record/invalid-record/missing-file/unreadable-file/unparseable-boundary/preview-stale/busy）原样透传。

收尾：`status === "completed"` **或** `"write-failed"`（已进入写入阶段、可能部分落盘）后，顺序固定——① `await manager.refreshStaleBoundaries()`（失败吞掉，不影响回执）；② `listingCache.delete(projectRoot)`；③ `deps.emitProjectChanged?.()` 让渲染侧重新 `listProject`。**不自动打开会话**（不调用 `openSession`）。`DesktopDeps.previewGovernanceReacceptanceFn` / `reacceptGovernancePinsFn` / `inspectPinnedBoundariesFn` 可注入（缺省＝真实实现）。

## D1R 当前证据

历史轮次字段的必要修复见[独立修复记录](docs/fix/2026-10-14_fix_history-turn-metadata.md)：受影响 Window 37/37（其中 multi-runtime 17/17，新增两项）、strict tsc 与scope diff exit0。原D1 171项保持历史，未冒充修复后全组复跑。UI历史/live合并与真实Electron重复保护由U1/T1另交证据。

## D1R2 原客户投递显示关联

第四参metadata可含 `{clientMessageId?:string}`，仅采纳非空字符串作为原输入气泡的opaque显示标识。直接/排队客户输入固定此值，匿名派发/回交也各自建立原prompt来源。没有字段时保持旧调用兼容。

生产Window通过原prompt invocation callback闭包消费Model `PromptOptions.onTurnStarted(PromptTurnStartedMetadata)`：只有Core实际创建turn后的同步只读ack能注册actualturn→原record。metadata包含真实readonly turnId/roleId/runtime；clientMessageId不进入Model、Core、store或工具授权。Window精确身份验证callback，并保留原images数组/图片内容；无runtime标识、无客户端关联的旧替身沿用原单参/整包路径。

`SessionEventEnvelope.clientMessageId`只在原event.turnId命中已ack原record时增加；缺ack的旧提供方、无turn/未知/已清理ID都不绑定。匿名记录没有客户端ID；不使用首次事件、FIFO、最新选择或文本猜测。事件原对象不变。settled清busy/drain之前捕获来源与ID；已ack失败/aborted record保留原ID供延后terminal，前置拒绝未ack record不借下一turn。迟到旧terminal/旧send拒绝不清新轮busy或中止新确认。终结记录有界保留128条，dispose清精确句柄映射。

[当前原实现/101项受影响gate与SHA-256](docs/fix/2026-10-14_fix_client-message-origin.md)。D1/D1R1此前证据仍为历史；真实user气泡/history合并由U1/T1另验。

## 本轮回交来源（chat-handback-scope revision 2）

实现[编排规范](../编排/docs/fix/2026-10-14_fix_chat-handback-scope.md)：Window 每次实际 send 都传 Pipeline 的 RoleSessionSendOptions.handback。只有队列 kind=dispatch 为 required:true；即时客户消息、排队 message、回交消费（含合批）为 required:false，覆盖旧会话 taskId。重试由保留条目的 kind 决定，不解析正文。图片数组原引用与原 onTurnStarted 回调保留，clientMessageId 仍只经真实 ACK 关联。新字段不进入 IPC，不改变历史解析；聊天主动 submit_report 仍由编排产出并按既有路径投递。验证见[修复记录](docs/fix/2026-10-14_fix_chat-handback-origin.md)。

## 重复显示身份（2026-10-15 revision 2）

ANS历史 ReplayRow 增可选 `input?:PromptInputEventDetail`。仅 source=prompt-input 的 message 规范为输入行，原text/imageCount与actualturn保留；同请求project/role/runtime及非空turn的persisted user与typed echo返回单输入，保persisted正文/at，原审计不改。未知旧消息不解析前缀或猜重。live事件原样传送，由UI按同契约呈现。

session:operator-request 的 OperatorRequestPayload 增可选turnId/toolCallId，来自原CustomerInputMetadata非空字段；已有id仍是答复pending键，不冒充模型callId。原signal、scope、请求快照、取消及过期机制不变。main/preload通道透明转发，无新增IPC。恢复提示没有本批新增生命周期字段。证据见[窗口修复](docs/fix/2026-10-15_fix_duplicate-display-identity.md)。

工具历史 activity.phase 可含 call/start/blocked/result。显式 canonical detail.phase 三值优先；无显式值时按原eventKind映射tool_call→start、accepted→result、denied→blocked。legacy native toolResult仍result，同call blocked与failed result不得互吞，原日志不改。

## B2 受限文档只读（WINDOW-B-1）

`listProject`兼容增加documentScope?与documentReadUnavailable?，每role增加documents?。主进程原生pick成功建立当前窗口grant，renderer直接listProject不授权；同窗口重载保grant，关闭清空。新`desktop.readProjectDocument({version:1,projectViewId,documentId})`→`project:document-read`，返回Model唯一ReadProjectDocumentResult，无root/path/URL入参。PROJECT_NOT_GRANTED是未原生选择的原因细分，不扩大读权。`disposeProjectDocuments`仅main内部关窗调用，preload不暴露。

公开类型`src/model/project-document.ts`，分层入口`createProjectDocumentReader`。cardPath/changelogPath为项目相对，候选docs.path是角色卡目录相对（docs/x.md）；对UI已发ref.relativePath为项目相对，仅展示，读取只用opaque ID。支持范围md/txt UTF8≤262144原始字节、NUL/超限/不合法编码失败无partialtext，平台/句柄与scope失效按完整error union消费。现只窗口接口实现，UI静态阅读后接，验证见[实施记录](docs/change/2026-10-15_change_restricted-document-read.md)。

B导入提交时机修复（WINDOW-B-FIX-1）：原生选择和beginListing为pending，成功updateListing才提交active scope/refs。选择后枚举失败或取消保留原项目阅读；成功导入未授权项目也撤旧scope并报PROJECT_NOT_GRANTED。Pipeline内部cancelNativeSelection只清待选授权与迟到token，不新增renderer IPC。详见docs/fix/2026-10-15_fix_document-scope-import-commit.md。

## A4 / C2 text_policy_revision 1（WINDOW-A/C-1实际接口）

SessionEventEnvelope.event为DesktopOrchestrationEvent：工具SessionEvent已经上游保护；源handback只`summary/report?/liveReport?/reportPersistence?`，无rawhandback。raw业务对象/原模型交接不进IPC；新C输入/交接详情只Core安全copy，标签“交接内容（安全显示副本）”，flags为Model RuntimeInputTextProjectionV1，modelInputRecorded:false不等于完整native转录。回交queue.full/running.full仅safe copy或等待占位。

历史activity.display为Model ToolDisplayV1；ReplayRow兼容新增inputProvenance/inputPresentation/inputTextProjection、deliveryReceipt/deliveryBoundary，SessionHistoryView可含reports/reportErrors/projection。目标继承取安全display.target，确认卡可信turn/call可直接给request/conclusion；旧Pi native-only经现parser中立转换→Pipeline纯保护，raw rows/source/error不侧带IPC。哈希helper两端统一legacy-anchor-v1:SHA256，不改真实call/turn。

| preload方法 | IPC | ID字段 |
| --- | --- | --- |
| retryReportSave | report:retry-save | reportId |
| getReportSaveState | report:get-save-state | reportId |
| retryDeliveryHistorySave | delivery:retry-history-save | attemptId |
| getDeliveryReceipt | delivery:get-receipt | attemptId |
| getSessionPersistence | session:get-persistence | 无 |

每请求含version:1/projectRoot/roleId/runtime及表中ID，不接正文/路径/持久布尔；实际当前导入scope、原绑定handle和已登记ID核对。返回PersistenceReply<T>外层ok只说明受限调用完成，value为Core对应ReportSaveResultV1/ReportSaveStateV1/DeliverySaveResultV1/DeliveryReceiptQueryV1或能力快照；value自己的ok/state仍须判定。mode unknown-live即使proxy方法存在也reportSaveSupported/deliveryHistorySaveSupported/querySupported全false。disabled能力入口可存在，具体retryAvailable以Core ID状态为准。

onReportPersistenceUpdated/onDeliveryHistoryUpdated订阅report-persistence-updated/delivery-history-updated并返回取消函数；payload{version:1,scope:{projectRoot,roleId,runtime},change:Core RuntimePersistenceChangeV1相应分支}。原handle闭包守卫与dispose退订；状态只更新原卡，Window唯一同步归并器负责首次saved业务一次入队，Pipeline没有另一条enqueue。查询不写入不prompt；保存同ID单在途无timer，target补存绝不Provider，source仅保存成功可首次继续回交。最终receipt缺失不得推saved；过期/未知/可能开始禁止自动重投。精确证据见[实施记录](docs/change/2026-10-15_change_complete-flow-window-ac.md)。

A4 legacy provenance窄修：protected工具t.statusSource/target.source分别原样输出legacyStatusSource/legacyTargetSource，缺失不猜；每protected row.metadataOmissions透传为ReplayRow.metadataOmissions，类型直接引用Model RuntimeProtectedLegacyHistoryEntryV1[metadataOmissions]，允许timestamp/anchor-token/oversize-identity。UI可标真实来源/省略原因，不从原文推导。模板target/process仍不恢复。证据见docs/fix/2026-10-15_fix_legacy-projection-provenance.md。

## 停止轮次的SendResult事实快照（WINDOW-STOP-TERMINAL-FIX-1）

既有sendSession透明返回兼容可选turnId/clientMessageId/inputAccepted:true/outcome/sessionCurrent。turnId仅原调用ACK，inputAccepted仅同actualturn typed prompt-input已观察，outcome仅公开settled.detail.outcome首有效enum；无证据缺席。不解析错误文案、不等终态、不新IPC/Model。sessionCurrent是返回时原entry仍当前，不代表provider清理完成；false不等于没有新的当前会话。先拒后终态时UI经现session:event按actualturn+clientID合并，返回快照不被迟到事件修改；同client异turn不能互借。真正failed/timed_out与未接受输入的错误/草稿处理仍由真实事实决定，不将stop请求当完成。证据见[停止收口修复](docs/fix/2026-10-15_fix_stop-terminal-send-facts.md)。

安装包配置路径修复：main.whenReady后只解析一次resolveDesktopEnvPath({isPackaged,userDataPath})，packaged=userData/.env，dev仍repo.env；启动共享loader和DesktopInterface.envFilePath同值，不复制env实现/不拷贝凭据。受控host CLI --ans-packaged-smoke <absolute.json> --user-data-dir=<temp>验证真实DOM/preload/既有只读IPC和设置开闭，结果含isPackaged，开发不算通过；无新renderer IPC。证据见docs/fix/2026-10-15_fix_packaged-runtime-config.md。

## 三权治理 V1 桌面端（W3，2026-10-17；评审 §5.6/§6.2）

**Interface 透传**：`ListProjectResult` 增 `governanceModel: GovernanceModel`（原样转自门禁引擎 `listProject`，缺省 `"single"`）；`RoleView` 增可选 `governanceFunction?: GovernanceFunction`（仅 trio 的 rapporteur/nominator/convener 携带，原样透传、不硬编码 id）。`app/desktop/project.ts::buildProjectConfig` 把 `listing.governanceModel ?? "single"` 写进 `ProjectConfig.governanceModel`；`buildEffectiveProjectConfig` 优先采纳载入器 `.ans` 的显式模型，缺失才回退枚举结果——否则边界解析会掉回 single，三权角色全部不可写。

**能力路由（`SessionManager.open()`，唯一数据来源＝`role.governanceFunction`/`builtIn`，不硬编码 id）**：

| 能力 | rapporteur | nominator | convener | su（single） |
| --- | --- | --- | --- | --- |
| `customerInput`（客户确认制） | 是 | 是 | 是 | 是 |
| `dispatchTask` / `roleStatus` / `sessionTail` / `proposeRecovery` | 否 | 否 | **是** | 是（旧行为） |
| `installSkill` / `uninstallSkill` / `installMcp` / `uninstallMcp` | 否 | **是** | 否 | 是（旧行为） |
| `shellOperatorOnly`（su 审批档） | 否 | 否 | 否 | **是**（`governanceModel==="single"` 硬条件） |
| `shellReadonly`（只读档） | 否 | 否 | **是**（同一份 (c) 实件、无 operator channel） | 否 |
| `shellArming` + `shellOperatorChannel`（项目三层链） | 否（内置） | 否（内置） | 否（内置） | 否（内置） |

项目角色（`builtIn !== true`）三项 shell 字段逐字不变；`customerInput` 对全部内置角色注入（su 与三人）。old single 行为逐字不变（`legacyBuiltIn = builtIn && governanceFunction===undefined && model==="single"` 管住全部旧能力）。

**派发（`routeDispatch`）**：① 来源防御性校验——trio 必须是 Convener（`governanceFunction==="schedule"`），single 必须是主入口（su）；不符即如实拒投 + 系统行。② 目标 `builtIn === true` 或保留 id 一律拒。③ 调编排 Pipeline 公共出口 `evaluateGovernanceGate({action:"dispatch", flowId, stepId, targetRoleId})`（trio 读 `.ans/governance/ledger.jsonl` 快照：提案接受/任命名单/快捷路径/流程步骤/`flowId+stepId` 未派发；single 不分流三权门禁）。④ 去重键在 `roleId\0task\0reason` 之外增 `flowId\0stepId`。⑤ **成功入队后**写 `dispatch.accepted`（`actorRoleId=Convener`、`power:"schedule"`、`flowId/stepId/targetRoleId`、`messageSummary` ≤200 字、`runtime`）；失败/被拒**不写**。账本失败只记诊断，不翻转派发、不放宽门禁。single 旧项目**不创建** `.ans/governance`。

**回交 / 看护路由**：`handbackOwnerRoleId(projectRoot)`——trio 找 `governanceFunction==="schedule"`（Convener），single 用 `primaryRoleId`（su）。回交、看护系统消息、恢复回执、投递失败系统行全部改用它；`primaryRoleId` 只用于主入口/客户镜像。`WatchdogProjectSnapshot.suRoleId` 更名 `governanceRoleId`（值=回交主人），`app/desktop/watchdog.ts` 消费方同步（`role_status` 主人行亦数据驱动，single 仍显示 `su：`）。项目角色回交只进 Convener；Rapporteur 不接投递（镜像由渲染侧负责）。内置治理角色（三人+su）不自我回交（防御性拒绝）。`lastSuRuntime` → `lastGovernanceRuntime`（只记回交主人的 runtime）。`applySkillChange`/`applyMcpChange`/`proposeRecovery` 的目标守卫统一为「任一内置治理角色」。

**V1b 迁移接线（编排侧已就绪）**：`project:governance-migrate-preview` / `project:governance-migrate` 与 preload `previewGovernanceMigration(projectRoot)` / `migrateGovernanceModel(projectRoot, previewDigest)`。`DesktopInterface.previewGovernanceMigration` 守卫当前导入项目后**只透传 `{projectRoot}`**；`migrateGovernanceModel` 守卫「当前导入项目、`confirm===true`、`previewDigest` 64 hex」后透传 `{projectRoot, confirm:true, previewDigest}`——路径/模型/写路径均由机制内部构造，**不接受调用方提供**。`completed`/`write-failed`（已进入写入阶段）后：**先** `refreshStaleBoundaries()`（重建路径要经 `getListing` 取角色表，缓存先删会失败——沿用既有教训）→ 清列举缓存 → `emitProjectChanged`；失败（busy/preview-stale/blocked/…）**不清缓存**。**不自动打开会话**。机制结果（preview 的 model/targetModel/writePaths/modelField/manifestLine/pinChanges/retainedFiles/snapshotDigest；migrate 的 phase/status/model/message）原样透传。`DesktopDeps.previewGovernanceMigrationFn` / `migrateGovernanceModelFn` 可注入（缺省＝编排 Pipeline 公共出口）。

**S1 建立治理记录的模型选择（W4）**：`previewGovernanceRecord({projectRoot, governanceModel?})` 与 `establishGovernanceRecord({projectRoot, confirm:true, governanceModel?})`——`governanceModel` 只接受 `"single"|"trio"`；非法值 **invalid-request** 且不调用机制；缺省不传（旧行为逐字不变），显式 `trio` 才由机制写入 `.ans`。



## G-2 看护与恢复（W1-W5，2026-10-16 客户批准；G-2 revision 1）

模块：`app/desktop/watchdog.ts`（看护器——纯逻辑＋注入时钟/快照/投递端）、`app/desktop/confirm-card.ts`（确认卡 pending/replay/expire 通用件——shell 卡与恢复卡共享）、`app/desktop/recovery-channel.ts`（恢复确认卡呈现端）。文案与三能力形状的单一来源为编排 `src/common/编排/watchdog.ts` / 契约家 `src/model/runtime.ts`——本角色只读导入。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| onRecoveryConfirm(cb) | 订阅 recovery:confirm-request（主→渲） | `{id, projectRoot?, runtime?, roleId, action, evidence, reason?, requestedBy?, requestedAt?, itemId?}`——evidence 逐字；恰 `{allow:true}` 才作为执行请求 |
| recoveryConfirmRespond({id,allow}) | recovery:confirm-response | `{ok:true}` \| `{ok:false, expired:true}`（失效/旧回包——未获执行）\| `{ok:false, error}`（非法回包不受理） |

桥与执行（`SessionManager` 公共/注入面）：`proposeRecovery` 能力（trio 仅 Convener（`governanceFunction==="schedule"`）；single 仅 su——经 `openRoleSession({proposeRecovery})` 注入；`ProposeRecoveryFn` 契约——返回 `RecoveryReceipt{outcome: executed|declined|unsupported|error, message?, operatorId?, at?}`，恰 executed 为已执行）；`rebuildSession(target)`（新公共入口；busy 拒绝；F-5-opt1 注记适用）；`redeliverNudge(target, itemId?)`；`abort` 复用既有。回执三路：工具返回＋UI 系统行＋经投递机投回**回交主人**（trio=Convener / single=su；`kind:"system"`）。

只读数据源（同判据：trio 仅 Convener、single 仅 su 注入）：`roleStatus`（`RoleStatusPayload{roleId?,includeDiagnostics?}`→`WatchdogToolResult`——结构化文本；8KiB 截断在工具层）与 `sessionTail`（`SessionTailPayload{roleId,lines?}`→`WatchdogToolResult`——**受保护投影管线**产出，行数工具层归一、本层防御夹取）。两工具**纯读**（调用前后快照逐字段一致，有测试钉）。

### role_status 呈现消歧（2026-10-17 实机反馈）

`busy=true` 时「当前轮」与「上一轮终局」**分行呈现、语义互斥**：

- `  当前轮：进行中（已耗 X / 看护检查时限 Y；turnId=…；1 小时最后兜底）`——仅在快照有 `turnStartedAt` 时给出；X/Y 经 `formatDurationMs`，时限求值与看护/会话运行时同一来源 `resolveRuntimeTimeouts`（`promptTimeoutMs`＝**到点检查时限、不中止本轮**，缺省 **300000ms（5 分钟）**；`turnLastResortMs`＝运行时 1 小时最后兜底。2026-10-21 起看护**默认不自动中止**：仅显式 `ANS_PI_PROMPT_TIMEOUT_MS` 正整数且自动开关开启时，该值同时作为看护自动中止时限）；turnId 缺失时显示 `—`；**不再使用「硬超时」**。
- `  上一轮终局：<outcome> @ <at>（不表示当前轮；该角色近 15 分钟 failed/timed_out 计 N）`——历史终局显式标注，不得读成当前轮。
- `busy=false` 时保持原样 `  最近一轮：<outcome> @ <at>（该角色近 15 分钟 failed/timed_out 计 N）`。
- 历史统计（近 15 分钟 failed/timed_out 计数）保留，语义仍是历史统计。

看护 #1 `turn-deadline`（客户裁定 2026-10-17）：阈值为 `TURN_DEADLINE_RATIO = 1.0`（**到点检查**，非 90% 预警）；事实行给出「看护检查时限 Yms；到点仅检查、不中止本轮」＋「用 role_status / session_tail 核对是否卡死；仍在推进则不动作；卡死才 propose_recovery」＋「整轮最后兜底 1 小时（运行时硬上限，不是看护自动中止）」；看护自动中止**默认禁用**，仅显式配置时限且开关开启时出现；summary 与文首为「轮次到点检查」。**不得**再出现「逼近超时/已超时/尚未超时/硬超时/剩余约」等旧话术；挂起确认卡/su 忙排除、每轮一次不变。**解除（轮次结束）时不投「看护恢复」行**（到点检查不是故障，恢复行会误导）——只复位活跃期并留 `watchdog.recovery` 诊断；正常完成/空闲不再产生任何会话消息。

`system` 第四类投递：`DeliveryItem.kind` 增 `"system"`（看护告警/收束/恢复回执）；来源标注恒空、正文文首定格 `[系统·<子类>] `（U1 tool-rows.js 归类判据）；**不可撤回**；去重键看护自持命名空间（`watchdog\0…`）；失败保留待重试＋如实系统行。队列快照 `queue` 条目类型补 `id/full`（如实对齐运行时输出）。

看护器：tick 默认 30s（`ANS_DESKTOP_WATCHDOG_TICK_MS`）、静默默认 30s（`ANS_DESKTOP_WATCHDOG_SILENCE_MS`）——**仅 env 可调**；信号 #1-#4（#1 `turn-deadline`＝**到点检查** `TURN_DEADLINE_RATIO=1.0`，**默认只提示不中止**（`DEFAULT_TURN_ABORT_MS=0`；仅显式 `ANS_PI_PROMPT_TIMEOUT_MS`/测试覆盖且开关开启时自动中止）；整轮最后兜底 1 小时为运行时硬上限；其余阈值＝设计 §3.2 默认）；去重/冷却/风暴护栏（15min≤5＋通告＋`watchdog.suppressed`）；`watchdog.failed`／`watchdog.alert`／`watchdog.recovery`／`watchdog.closure` 诊断；`DesktopInterface.startWatchdog()/stopWatchdog()`（窗口注册后启动、窗关停止；看护缺席 ⇒ 一切照旧）。新增 deps：`recoveryConfirm`、`watchdogObserver`、`watchdogPendingConfirmations`、`watchdogStats`、`now`（注入时钟）。

### Phase 5A 渲染入口、dev/prod 与导航兜底（2026-10-21）

- **入口唯一事实源** `app/desktop/renderer-entry.ts`（5B）：唯一 `RENDERER_RELATIVE=["renderer","dist","index.html"]` 与 `resolveRendererEntry(appDir)`；旧 `renderer/index.html`/`dist/src` 常量已删除；`app/main.ts`、`test/桌面应用/e2e/main.mjs` 与 packaged smoke 共用。无 preload/IPC 变更。
- **加载策略**：生产 `loadFile`；dev 默认文件入口，仅 `!app.isPackaged` + `ANS_DEV_SERVER_URL`（http/https、localhost/127.0.0.1/[::1]、无凭据）时 `loadURL`，8s 限时，`did-fail-load`/rejection 同一守卫一次性回退已构建入口；回退后本窗口重载直接文件入口；未构建 ⇒ 恢复页。诊断 `window.renderer.target`（`mode:"file"|"dev-url"` + `path`/`url`）、`window.dev-server.fallback`（`reasonCode`/`errorCode`）、`window.dev-server.rejected`（非法 dev URL，仅一次）。生产 CSP/webPreferences 未改。
- **packaged smoke** 使用 `--ans-packaged-smoke <abs.json> --user-data-dir=<abs> [--ans-renderer-entry=<abs .html>]`。入口覆盖仅随冒烟生效，必须位于包内 `app/renderer/dist/`。保留 `entry/rootMounted/driver/csp/cspViolations/dom/preload/ipc/importDisabled/missingConfiguration/settingsEntryDisabled/envPathMatches/console/load`。无项目时检查项目授权不可用，点击 `#tab-pi` 后核对新窗的 `settingsBridge`、`settingsPage`、`startupMode` 和 `projectAccessHidden`，不保存。
- **导航兜底（PM §17.12）**：`installNavigationGuard`（`app/desktop/navigation-guard.ts` + `navigation-policy.ts`）在每窗口安装 `will-navigate`/`setWindowOpenHandler`：同 URL/允许入口放行；http(s) 经 `shell.openExternal` 外开；file/data/javascript 等阻止且不执行；`window.open` 恒 deny；与渲染侧 `app:open-external` 共用 1.5s 去重闸（防双重外开）。行为与真实 Electron 探针见 [Phase 5A 变更记录 §五之二](docs/change/2026-10-21_change_ui-platform-phase5a-entry.md)。

## Phase 5A main.mjs G4/G3 重锚与新检查（2026-10-21，PM §19）

`test/桌面应用/e2e/main.mjs`（桌面窗口属主）在既有 323 log + 22 repairCheck 名之外，新增/重锚以下等价检查，均不改判据：

- 单计数/状态：`ROLE_STATE_BADGE_SINGLE_COUNT_WORKING`（`.ti-count`=当前+排队、状态-only）、`ROLE_STATE_QUEUE_ROW_WORK_OVERVIEW`、`RIGHT_QUEUE_SOURCES_WORK_OVERVIEW`、`BADGE_ROLE_SINGLE_COUNT_WHILE_COLLAPSED`、`BADGES_CLEAR_ON_EMPTY_NEW`。
- P1/定位：`P1_ARRIVAL_DEBUG_NEW`、`P1_SECOND_CARD_LOCATE_VIA_WORK_OVERVIEW`；既有 P1 到达/滚动/chip 定位/计数/清理/切回检查改为按 `[data-request-id]` 查询新 `.chat-row` 嵌套（同名保留）。
- 回交/报告/抽屉：`INJECTED_CHIP_DELIVERY_LABEL`、`REPORT_DELIVERY_INLINE_BODY_NEW`、`DRAWER_CLOSED_AFTER_PI_NEW`、`DISPATCH_ROW_NO_WITHDRAW_NEW`。
- denied/replay：`HAS_DENIED_INLINE_ANY`、`DENIED_REASON_VISIBLE`、`REPLAY_DEDUP_REBUILD_UNIQUE_TEXT`。
- 空态/状态字段：`BOOTSTRAP_EMPTY_STATE_SINGLE_TITLE`、`BOOTSTRAP_EMPTY_STATE_ACTION_OR_REASON`、`STATUS_LAST_EVENT_FIELD_NEW`。
- 诊断：`DIAGNOSTIC_EVENTS_COVER_OLD`（`renderer.event-error/viewport/replay/recovery` + `window.renderer.gone`）。
- SWITCH_CONFIRM_ON_BUSY/SWITCH_CONFIRM_RELOADED/SWITCH_IDLE_HINT 为 OLD-ONLY/REMOVED，由 P13 7 项覆盖；`P13_NEW_SEMANTICS` 退役。

最终：new `E2E_PASS=true`/`E2E_FAILURES` 空；old 仅 `RECOVERY_SAME_PENDING_CARD_ONCE`（C/G4-RESOLVED）。逐名映射见 [Phase 5A 变更记录 §十](docs/change/2026-10-21_change_ui-platform-phase5a-entry.md)。

## 5B 步骤 c（2026-10-21）

生产入口切换为包内 `app/renderer/dist/index.html`；main.mjs 默认同入口并保留 `ANS_RENDERER_ENTRY` 覆盖；packaged smoke 期望包内 dist 入口（smoke-only 覆盖仍限 `app/renderer/dist/`）。旧段退役：`hot-path.test.ts` 保留 push-batcher/事件风暴/哈希缓存 3 项（旧 renderer/vendor Markdown 段删除）；`message-queue.test.ts` 保留主进程队列 14 项（旧 renderer/styles/role-status 源钉删除，新增新渲染器 `chat/ipc.ts` `session:role-state`/`applyRoleState` 源钉）。详见 [变更记录 §十一](docs/change/2026-10-21_change_ui-platform-phase5a-entry.md)。

## i18n B0 应用级语言偏好（2026-10-23，任务 `2026-10-23-i18n`）

实现 [变更记录](docs/change/2026-10-23_change_i18n-b0.md)。本批只做 B0 基础设施（偏好文件、IPC/preload、窗口/对话框/启动错误框、主进程 translator）；主进程系统行/应用错误的批量迁移属 B3，**本版未做**。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| getPreferences() | preferences:get（无参） | `{version:1, locale:"zh-CN"\|"en-US", supported:string[]}` |
| setLocale(locale) | preferences:set-locale `{locale:string}`（桥内只透传字符串；非法值由主进程拒绝） | `{ok:true, locale}` \| `{ok:false, locale:当前, error}` |
| onLocaleChanged(cb) | 订阅 preferences:locale-changed（主→渲；成功持久化后） | `{locale}`；返回取消订阅函数 |

- 偏好文件 `<userData>/ans/preferences.json`，形状 `{version:1, locale}`；写入用共享 `atomicWrite`（唯一实现）；**首次启动无文件不写**，用户切换时写；损坏/不可读/非法 locale/未知 version/不可写 ⇒ `zh-CN` + **稳定诊断码**（`preferences.read.invalid` / `preferences.locale.invalid` / `preferences.write.failed`，附 `reasonCode`/`errorCode`），不阻塞启动；**不写项目 `.ans`/`.env`/治理账本**，不读真实凭据。
- `DesktopDeps`：`preferencesPath?`（缺省不持久化，`setLocale` 如实失败）、`mainI18n?`（main.ts 与 Interface 共享同一实例）、`onPreferencesDiagnostic?`。`DesktopInterface.getPreferences()` / `setLocale(input)` 为纯逻辑；`registerPreferencesIpc(registerHandler, desktop, {onLocaleChanged})`（`app/desktop/interface.ts`，不依赖 electron，可注入假 registrar 测试）注册 `preferences:get` / `preferences:set-locale`，**只在 `ok:true` 后**调用 `onLocaleChanged`（失败不广播）。
- `app/desktop/i18n.ts`：`createMainI18n()`（`t` 在调用当刻读当前 locale；`setLocale` 只更新内存，持久化归 preferences）、`desktopTexts()` 统一取 `main.window.title`、`main.dialog.importProject.title`、`main.dialog.pickImage.title`、`main.error.startup.title/detail`。main.ts 在成功切换后 `win.setTitle` 并按 `BrowserWindow.getAllWindows()` 广播 `preferences:locale-changed`；推送/标题失败只诊断，不翻转已成功的回执。
- **历史不追溯**：已生成的系统行/会话历史/报告保持生成时语言；切换只影响之后新生成的文本与 UI chrome。B0 覆盖窗口标题、导入项目/选择图片对话框标题、启动错误框与偏好通道；真实 Electron 重启/切换证据待 I9（独立测试/验收），本记录不声称完整 i18n 验收。

## 目录级授权 v3 桌面契约（2026-10-23，任务 `2026-10-23-directory-ownership`）

实现 [变更记录](docs/change/2026-10-23_change_directory-ownership.md)。桌面**只消费**编排公共出口 `src/pipeline/orchestration/run-role.ts`（`parseTeamPlan`/`teamPlanIssueMessages`/`writesetsOverlap`）与共享路径原语，不复制 v3 解析；v1/v2 行为与文案逐字保留。

- `TeamPlanInfo`：`teamPlanSchema: 1 | 2 | 3`；v3 视图字段 `directories: string[]`（frontmatter `directories`）、`directorySpecs: DirectorySpec[]`（目录规范表）、`moduleList: TeamPlanModule[]`（含模块 `implementationDir`）；`TeamPlanRoleRow` 增 `authorizedDirs`/`preciseWritesets`（`WritesetEntry[]`，v1/v2 为空）。
- `parseTeamPlanInfo`：经公共出口 `parseTeamPlan` 单一解析；v3 返回 `teamPlanSchema: 3`；v2/legacy 输出与桌面旧门槛文案不变。
- V12（`validateAppointmentArtifacts`，Crew 写卡后、readiness 前）：
  - 每个计划 `授权目录` 必须被该角色 `boundary.yaml` 的 `directory`/`conditional-directory`（same/ancestor）覆盖；每个 `精确写集` 必须被 `file` 或 `directory` 覆盖；
  - `new`：boundary 目录条目（排除 `角色卡/<roleId>/` 角色根）与计划授权目录集合一致（不得更宽/更窄），违反阻塞；
  - `changed`/`existing`：计划 ⊆ 边界；更宽部分在该角色模块实现目录内可接受，越出/多模块扩张 → warning + readiness；`existing` 宽边界只 warning + 迁移提示，不强制重写；
  - 来源分流：Crew（boundary 条目/覆盖/一致性）vs Convener（目录规范/模块实现目录缺口）；任一阻塞不派 readiness、不写 readiness 账本；
  - v2 V12 逐字不变（精确写集必须被覆盖；existing 只 warning）。
- 提案接受后的 Convener 任务文案：**新流程默认 v3**（frontmatter `teamPlanSchema: 3` + `directories`、模块 `实现目录`、角色表 `授权目录`+`精确写集`、目录规范表、readiness 逐目录 `directories/spec/shared/layout`）；已有 v1/v2 计划续接（调用方显式传 schema）时原 v2 文案逐字保留。计划修正反馈与「修订计划」系统行按实际 schema 提示 v3/v2。
- 任务文案（`governance-advance.ts`）：`teamPlanSchema?: 1 | 2 | 3`；仅 v3 追加授权目录+精确写集写边界、`new` 一致、`changed`/`existing` 覆盖、目录规范/共享/治理关键路径、readiness 逐目录 `directories/spec/shared/layout`、验收布局核对报告 + 原始 `git status`/`diff`；v1/v2 文案逐字不变。发给 agent 的任务文案本轮不翻译（i18n B3 只翻译用户可见系统行）。

## i18n B3 主进程用户可见文本（2026-10-23，任务 `2026-10-23-i18n`）

实现 [变更记录](docs/change/2026-10-23_change_i18n-b3.md)（状态 `implemented-unverified`）。本批只迁移 `app/desktop/` 中应用生成、最终显示给用户的文本；**不新增 IPC 通道、不改载荷形状**。

- `app/desktop/i18n.ts` 新增进程级绑定：`mainT(key, params)`（当前 locale 翻译入口；`createMainI18n` 实例即读取目标）、`mainLocale()`、`type MainTranslate`。`main.ts` 直接构造的 customer-input / operator-channel / 确认卡同进程读取 `mainT`，无需新增注入；`main.ts`/`preload.cjs` 未改。
- `app/desktop/diagnostics.ts`：`renderRecoveryPage()` 按当前 locale 生成恢复页；`RECOVERY_PAGE` 改为 ESM live binding（`let`），Interface 在构造与 `preferences:set-locale` 成功后调用 `refreshRecoveryPage()`；`main.ts` 既有 `RECOVERY_PAGE` 引用不变。
- 生成点：`session.ts`、`interface.ts`、`governance-advance.ts`（仅系统行）、`customer-input.ts`、`operator-channel.ts`、`watchdog.ts`、`runtime-history.ts`、`session-history.ts`、`project.ts`、`runtime-config.ts`、`runtime-resolution.ts`、`composer-images.ts`、`confirm-card.ts`、`recovery-channel.ts`、`judge-reason.ts`、`chat-adapter.ts`（demo）；key 取共享目录 `main.*`（个别复用 `shared.common.*`/`ui.judge.*` 既有 key）。
- **非目标**：发给 agent 的任务文案/提示词、`role_status`/`session_tail` 输出、外部错误原文（`{detail}` 参数）、诊断/日志文本、机器标识/协议标记、角色卡/团队计划 schema 词汇、B4 的 `RUNTIME_LABELS`。缺 key 已由 PM 批次 `2026-10-23_change_i18n-b3-key-supplement.md` 及后续两项补齐（23 新增 + 5 复用）并在生成点接线；按 PM 指示保持中文的 agent-facing 项：`install.actionChanged/actionReverted`、`manualJudgeDenyConnector`、`addRoleCardsStep`、`flowStateValidationFailed`。`roleCardsStepMissing` 通过 `AppointmentArtifactIssue.userVisibleIssue` 分离 agent 任务与 Lead 摘要（agent 正文保持中文，指纹输入不变）；`dispatchModelNote` / `teamPlanMissingBoundHint` 已接线，`targetLabel` 复用 `ui.role.governance.crew.name` / `ui.role.governance.steward.name`。
- 验收证据：`node --test` interface 118/118、operator-wiring 53/53、全量桌面 555/555、`npm run typecheck` 0；真实 UI/布局（I9）待独立测试/验收。

## 2026-10-25 治理反馈客户投影（聊天面板调整 A3/A4）

计划 [实施计划](docs/design/2026-10-25_plan_chat-panel-adjustments.md)。**不新增 IPC/preload 通道、不改事件 kind/信封形状**；只在既有 `prompt-input` 消息事件的 `detail` 上新增**可选**字段 `clientProjection`。

- 类型（`app/desktop/session.ts` 导出 `GovernanceClientProjectionV1`）：
  `{ version: 1; kind: "governance-feedback"; fingerprint: string; sourceRole: { roleId, displayName }; statusCode: "completed"|"failed"|"aborted"|"timed_out"|"unknown"|"internal-feedback"; statusText: string; flowIds?: string[]; reportPath?: string; governancePath?: string; action: "report-ready"|"await-lead-summary" }`。
- 生产者：`SessionManager.mirrorGovernanceFeedback` 在向 Lead 投递 `[系统·治理反馈]` 任务**成功（含 queued）后**登记投影（键 = `projectRoot+roleId+runtime` + 任务文本 sha256；有界 128 条 FIFO + 30 分钟 TTL，只在内存）。Proof：`statusCode` 取本轮 `outcome`（缺省 `unknown`）、`statusText` 取既有 `PROOF_STATUS_TEXT`（缺省「已结束」）、带 `flowIds/reportPath/governancePath`、`action:"report-ready"`；非 Proof 内置：`statusCode:"internal-feedback"`、`statusText:"内部反馈"`、`action:"await-lead-summary"`，不编造报告路径。
- 消费者：事件消费循环对 `detail.source === "prompt-input"` 且文本逐字命中的消息事件，把投影并入外推事件 `envelope.event.detail.clientProjection`；`detail.text` **内部原文原样保留**（审计/可折叠）。未命中（普通消息、文本被计划改写、重启/回放行）⇒ 事件与旧版逐字相同；渲染侧回退到既有文本归类。
- `fingerprint`：`sha256(canonical{kind, sourceRoleId, statusCode, flowIds(排序), reportPath, governancePath, textHash})`——同来源/同状态/同流程/同指针/同正文相同，供 UI 合并连续状态行（×N）。
- 非目标：不持久化投影（恢复/回放回退文本归类）；不改 renderer；不参与任何判定、不自动验收。
- 验收证据（实施后）：`test/桌面应用/session.test.ts` 新增投影用例；桌面套件与 typecheck 结果见变更记录。

## 会话级后台任务 IPC（2026-10-25，任务 background-task-session-access）

运行时核心已实现 `RoleSession` 三个**可选**方法（`listBackgroundTasks?/readBackgroundTask?/stopBackgroundTask?`，类型在 `src/model/runtime.ts`），编排 `RoleSessionHandle`（`src/pipeline/orchestration/run-role.ts`）原样透传。本批把能力暴露到桌面 IPC/preload；**任务表/日志/pid 只在各会话内存**，桌面不缓存、不持久化、不伪造。

**聚合与寻址（`app/desktop/session.ts::SessionManager`）**：

- `listBackgroundTasks(projectRoot, runtime)`：遍历**当前已打开会话**中 `projectRoot+runtime` 匹配者，直接读 `handle.listBackgroundTasks?.()`；每项 = `BackgroundTaskSnapshot` + `roleId` + `runtime`。句柄无该方法 ⇒ 跳过该角色；**没有任何会话具备能力**（含无会话）⇒ `tasks:[]` + `unavailable:true`（区别于「有会话但当前没有任务」）。单会话读取异常只记诊断并跳过，不伪造任务。
- `readBackgroundTask({projectRoot,runtime,roleId,taskId,stream?,tailLines?})`：精确寻址活会话句柄；成功返回底层 `BackgroundTaskReadResult`（同一引用；`tailLines` 上限 200 与 `tailClamped/truncated` 由底层如实标注）。找不到会话 ⇒ `{ok:false,error}`（`main.session.releaseNoSession`）；句柄无能力 ⇒ `{ok:false,error}`（`main.backgroundTasks.unavailable`）；未知/已过期 taskId（底层 `undefined`）⇒ `{ok:false,error}`——不造任务、不造日志。
- `stopBackgroundTask({projectRoot,runtime,roleId,taskId,force?})`：底层 `BackgroundTaskStopResult` **原样返回**（成功 `{ok:true,task,alreadyEnded}`；失败 `{ok:false,reason:"unknown-task"|"closed"|"timeout",message,task?}`）——不改写成成功、不吞异常（底层抛错 ⇒ 如实失败并带原始消息）。找不到会话 ⇒ `reason:"closed"`；句柄无能力/底层抛错 ⇒ 桌面级 `reason:"unavailable"`（唯一新增 reason，其余值沿用运行时契约）。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| listBackgroundTasks(projectRoot, runtime) | background-tasks:list `{projectRoot,runtime}` | `{ok:true,projectRoot,runtime,tasks:[BackgroundTaskSnapshot+{roleId,runtime}],unavailable}` \| `{ok:false,error}` |
| readBackgroundTask(input) | background-tasks:read `{projectRoot,runtime,roleId,taskId,stream?,tailLines?}` | `{ok:true,result:BackgroundTaskReadResult}` \| `{ok:false,error}` |
| stopBackgroundTask(input) | background-tasks:stop `{projectRoot,runtime,roleId,taskId,force?}` | `BackgroundTaskStopResult`（原样）\| `{ok:false,reason:"unavailable",message}` |

- `app/main.ts` 三个 handler 各自校验 `event.sender === win.webContents`（不匹配回 `{ok:false,error:"请求来源无效。"}`），随后只透传；参数校验（非空 projectRoot/roleId/taskId、已知 runtime、`stream` 枚举、`tailLines` 正整数）在 `DesktopInterface`，非法即 `{ok:false,...}`，**不调用会话、不抛**。`app/preload.cjs` 只暴露上述三个白名单方法（不暴露 Node 能力；本批无主→渲推送/订阅，列表为拉取式）。
- 渲染层注意：`unavailable` 只表示「没有具备能力的活会话」，不能当作「没有任务」；任务仅会话内存（关闭会话/重启即消失，旧任务号读/停如实失败）；`state:"kill-timeout"` 表示**可能仍在运行**，不得显示成「已停止」；`stop` 的 `reason` 必须按 `unknown-task/closed/timeout/unavailable` 如实映射，`ok:false` 不得渲染成成功。
- 证据（实施后）：`test/桌面应用/session.test.ts` 新增聚合/读/停用例；`test/桌面应用/interface.test.ts` 新增参数校验、read/stop 透传与 preload/main 源级断言；`npm run typecheck` 0 错。

## 流程状态只读 IPC（2026-10-25，任务 flow-status-ipc）

把 `<projectRoot>/docs/flows/*.yaml` 的步骤进度暴露给渲染侧（流程状态面板）。**只读**：只做目录列举 + 读取 + 既有编排公共出口 `parseFlowStateYaml` 解析；不写任何文件、不碰治理账本、不改变 flow 的 revision。

| preload 方法 | IPC / 参数 | 返回 |
| --- | --- | --- |
| getFlowStatus(projectRoot) | flow:status `{projectRoot}`（桥内仅传字符串） | `{ok:true, flows:FlowStatusFlowView[], errors:{file,error}[]}` \| `{ok:false,error}` |

`FlowStatusFlowView = { flowId, revision?, steps: {id,title,kind,owner,status}[], counts: {total,done,delivered,dispatched,pending,failed,blocked,superseded}, current: string[], updatedAt }`。

- **方法**：`DesktopInterface.flowStatus(projectRoot)`（`app/desktop/interface.ts`）。`projectRoot` 非空字符串且为已存在目录，否则 `{ok:false,error: main.flowStatus.invalidProject}`；`docs/flows` 不存在（ENOENT/ENOTDIR）⇒ `{ok:true, flows:[], errors:[]}`（不是错误）；其余目录扫描失败 ⇒ `{ok:false,error}`（不抛）。
- **扫描与解析**：只认顶层 `*.yaml`（按文件名排序，回执顺序稳定）；`flowId` = 文件名去 `.yaml`；`parseFlowStateYaml(text, flowId)` 的解析/校验失败**逐文件**进 `errors`（`file` 为项目相对路径 `docs/flows/<name>.yaml`，`error` 为解析器摘要），不阻断其他文件；读取/stat 失败同样只进该文件 error。
- **字段**：`steps` 只保留 `id/title/kind/owner/status`；`counts` 由 `steps[].status` 计数（`total = steps.length`；`aborted` 不在计数键内、只计入 `total`）；`current` = `dispatched`/`delivered` 步骤 id，**按 YAML 步骤顺序**，可能为空数组；`updatedAt` = 文件 mtime 的 ISO 8601；`revision` = 文件内容 sha256（与编排 flow 工具 revision 同口径，只读派生）。
- **IPC/preload**：`app/main.ts` 的 `flow:status` handler 先校验 `event.sender === win.webContents`（不匹配回 `{ok:false,error:"请求来源无效。"}`），再从 `{projectRoot}` 取字符串透传 Interface；`app/preload.cjs` 只新增 `getFlowStatus(projectRoot)` 白名单方法（非字符串置空串，由 Interface 回 invalidProject；不暴露 Node 能力）。无主→渲推送/订阅，面板按需拉取刷新。
- **渲染层注意**：`current` 可能为空（没有在途步骤）；坏文件在 `errors` 单独列出而不是让整个调用失败（可展示「部分流程不可读」）；`revision` 是内容哈希、不是写者版本号；本调用是只读快照，不触发任何自动推进/验收。
- 证据（实施后）：`test/桌面应用/interface.test.ts` 新增 4 例（2 个 flow YAML——完整 + 坏 YAML——解析、counts/current、errors 隔离、无 `docs/flows`、非法 projectRoot、preload/main 通道与来源校验）；`npm run typecheck` 0 错；`node --test --test-concurrency=1 "test/桌面应用/**/*.test.ts"` 602/602 通过。

## Gate 复核能力（`request_gate_review`，2026-10-26 客户追加授权）

**不是 IPC/preload 通道**：这是注入 convener 会话的运行时工具能力（工具、契约与编排注入属运行时核心/编排；本角色只提供应用侧实现）。设计依据 `角色卡/项目管理/docs/design/2026-10-26_design_proof-gate-reviews.md` §5.3–§8。

| 能力位（`SessionManagerDeps` / `openRoleSession` 入参） | 注入判据 | 实现 |
| --- | --- | --- |
| `requestGateReview?: (projectRoot, RequestGateReviewInput) => Promise<RequestGateReviewResult>` | `role.builtIn === true && governanceFunction === "schedule"`（仅 convener；项目角色与其他治理角色不注入） | `DesktopDeps.requestGateReview ?? requestGateReviewForProject`（`app/desktop/interface.ts`） |

- 冻结回执 code：`dispatched | already-dispatched | gate-not-found | criteria-missing | flow-incomplete | unavailable | rejected`（载荷/回执形状＝契约家 `src/model/runtime.ts`；桌面不复制）。
- 校验顺序：flowId 归一（唯一 YAML 才采用）→ flow 解析 → gate 存在且 `kind:artifact`+合法 `gateKind` → `pending` → gate 记录/flow revision/在途幂等 → dependsOn（supersededBy 链）done + `validateFlowEvidence` 对账 → 最新 criteria 含精确 gateId 的 Gate 标准节 → visual/integration 证据完整性 → 无在途 → 引擎解析 → 派 Proof。
- 持久化（app-only 写域，原子写）：`.ans/governance/acceptance/<flowId>/gates/<gateId>.json`（`gate-review-record/v1`，先写）+ 账本 `dispatch.accepted{stepId=<gateId>, targetRoleId:"verifier", trigger:"settle"}`。**投递回执超时（2026-10-27 客户反馈）**：先对账质检会话 `isRoleBusy || hasPendingDelivery`——在跑/有排队 ⇒ 继续写 gate 记录 + 账本并回 `dispatched`（文案如实说明“确认回执超时但在途、请勿重复请求”）；目标既不在跑也无排队 ⇒ `unavailable`，**不写假记录/假审计**。gate 记录写失败仍 fail-closed；**账本写失败只诊断、不翻转回执**（记录是恢复扫描源，回执如实附审计失败原因）。晚到投递结果只记诊断，不重复写记录/账本。
- 报告处置（settle/导入/账本事件经 `runAcceptanceCheck` → `processGateReviewsForFlow`）：pass ⇒ `completeGateStep` + `artifact.observed` + `gate.review` 审计 + pass 系统行；fail 含 blocker/major ⇒ 记录 `failed` + `gate.review(fail)` + `.ans/.../gates/<gateId>-rework-routing.json`（`gate-rework-routing/v1`）独立返工路由，gate 保持 pending；仅 minor/nit 的 fail ⇒ `returned-to-proof`、不返工；缺/坏/版本或候选不符 ⇒ `returned-to-proof`。**不写 `customer.decision`、不发验收卡、不标 done（pass 由 `completeGateStep` 应用收口）**；重启按记录幂等补处置，不自动重派/不自动通过。
- **恢复：有 pass 报告但缺 gate 记录（2026-10-27 客户真机 pixel-snake）**：同一扫描在读取既有记录前先补建——flow 的 gate 步骤仍 pending、记录缺失、最新 gate 报告存在且 `acceptance-triage/v1` 结构合格、结论为 `pass` ⇒ 写一条 `status:"dispatched"` + 当前 `flowRevision`/报告 path/version/sha 的 gate 记录（requestId 含 `-recovery-`），立即走既有 `processGateReportAttempt`（`completeGateStep` 收口 + passed 记录 + `gate.review` + `artifact.observed`，系统行标注“应用恢复”）。报告缺失/结构坏/fail 一律跳过（不建记录、不收口、不返工）。幂等：记录一旦存在即由既有记录分支处置，重复扫描不重复审计。
- 面元：`DesktopDeps.completeGateStepFn`（缺省编排公共出口 `completeGateStep`）、`requestGateReviewLimits`（总/单阶段预算，缺省 **45s/45s**）、`appendGovernanceLedgerFn`（测试注入审计失败）。
- 证据（实施后）：`test/桌面应用/acceptance-dispatch.test.ts` gate 组 16 例（派发/幂等/校验矩阵/注入/visual&integration/pass/fail/nit-only/缺坏报告/重启恢复 + 投递超时在途对账/超时无在途失败/pass 报告缺记录恢复/负例不恢复）；`npm run typecheck` 0 错；本文件 **99/99** 通过。

## 图片查看投递能力（`view_image`，2026-10-26 客户要求）

**不是 IPC/preload 通道**：这是注入会话的运行时工具能力 `view_image` 的桌面侧实现。契约形状单一来源＝`src/model/runtime.ts`（`ViewImageInput { path: string; image: PromptImage }`、`ViewImageFn = (input) => Promise<{ok:boolean;message?:string}>`）；桌面只读导入、不复制第二份。运行时核心工具已读取/校验项目内图片（路径句柄、realpath 根内、png/jpg/jpeg/webp/gif、≤10 MB）并给出 base64+MIME；桌面只负责**排队投递**。

| 能力位（`SessionManagerDeps.openRoleSession` 入参） | 注入判据 | 实现 |
| --- | --- | --- |
| `viewImage?: ViewImageFn` | **全部角色会话**（项目角色与内置治理角色；通用只读能力，不按角色收窄）；未注入 ⇒ 运行时核心不注册 `view_image` | `app/desktop/view-image.ts::createViewImageDelivery({target, send})`，`openInternal` 构造并在 `openRoleSession` 入参注入 |

- 目标定格：`target = { projectRoot, roleId, runtime }` 在开会话/重建时绑定；**不按 `activeRoleId` 改投**，不接受调用方指定别的角色。
- 投递：调用既有 `SessionManager.send(text, { images: [input.image] }, target, { background: true, kind: "system" })`——同一投递机：工具在本轮内（角色忙）⇒ 按到达序入队，settle 后按序投递；空闲 ⇒ 直发下一轮。`PromptImage` 对象原引用进入 `PromptOptions.images`。
- 文本（单一来源 `buildViewImagePrompt`）：`这是 view_image 请求的图片：<path>；请查看后判断`。
- 回执：直发/入队成功 ⇒ `{ok:true}`；会话不可用、传输失败 ⇒ `{ok:false,message}`（带底层原因）；空路径/无图片/图片结构非法 ⇒ `{ok:false,message}` 且**零投递**。绝不谎称已提供。
- 零回归：不冒充客户消息（`kind:"system"`，UI 显示「系统」、不可撤回）；不抢 pane；真实客户消息与 handback/dispatch 的 `images` 引用/语义逐字不变；不改变其他能力的注入矩阵。
- 不持久化排队中的图片载荷：应用在「已入队、未投递」之间重启 ⇒ 该条按文本恢复、图片丢失（P0-1 既有语义，本批未扩张）。
- 证据（实施后）：`test/桌面应用/message-queue.test.ts` 新增 4 例（system 入队/同角色/settle 按序/图片原引用；失败与非法载荷如实；客户消息图片零回归；真实 `openRoleSession` + 真实 `view_image` 工具集成）；`npm run typecheck` 0 错；`node --test "test/桌面应用/**/*.test.ts"` 675/675。

## 需求变更申请能力（`request_requirement_change`，2026-10-26 客户要求/纠正）

**不是 IPC/preload 通道**：这是注入发起方会话的运行时工具能力。契约形状单一来源＝`src/model/runtime.ts`
（`RequestRequirementChangeKind = "scope"|"authorization"|"constraint"|"cost"|"other"`、
`RequestRequirementChangeInput`、`RequestRequirementChangeResult`、`RequestRequirementChangeFn`）；桌面只读导入、
不复制。**客户纠正：需求变更不由主理审批**——审批由客户（未勾选「替我决策」）或独立判断 agent
（勾选时默认选唯一推荐项）在 `request_choice(cardKind="decision")` 卡上完成；审批卡由**统筹或提案**
发起/持有，发起方不得自批；主理只在批准后执行意图变更。规则见
`角色卡/项目管理/docs/project-rules.md` §二.15 与门禁引擎角色卡。

| 能力位（`SessionManagerDeps` / `openRoleSession` 入参） | 注入判据 | 实现 |
| --- | --- | --- |
| `requestRequirementChange?: (projectRoot, requesterRoleId, runtime, RequestRequirementChangeInput) => Promise<RequestRequirementChangeResult>` | `governanceFunction === "schedule"` **或** `"proposal"`（统筹/提案；其他内置治理角色、项目角色与 single/su 不注入） | `DesktopDeps.requestRequirementChange ?? requestRequirementChangeForProject`（`app/desktop/interface.ts`） |

- 冻结回执 code：`dispatched | already-dispatched | invalid | intent-not-found | flow-not-found | unavailable | rejected`（载荷/回执形状＝契约家；桌面不复制）。
- 应用侧校验顺序：`flowId`/`intentId` 各自须为 `GOVERNANCE_SLUG_PATTERN` slug 且至少一个 → **发起方白名单**（枚举角色须 `builtIn === true` 且治理职能为 `schedule`/`proposal`；否则 `rejected`，零票据零卡）→ `docs/flows/<flowId>.yaml` / `docs/intents/<intentId>.md` 存在（只校验显式给出的）→ `changeKind` 枚举 → `summary` ≤500 / `rationale` ≤4000 必填非空、`impact` ≤2000 / `proposedIntentPatch` ≤4000 可选（Unicode 码点，超长拒绝不截断）。非法 ⇒ `invalid` / `flow-not-found` / `intent-not-found`，**零票据、零卡、零投递**。
- 幂等：`requestId = "req-" + sha256(requestedBy + flowId/intentId + changeKind + 归一文本)[0..16]`；同一 flow（`scopeKey = flowId ?? intentId`）已有 `requested`/`dispatched`/`approved` 票据 ⇒ `already-dispatched`（`ok:true`，带既有 requestId；`approved` 时文案说明「已通过独立审批、主理执行中」），不重复呈现卡；进程内在途表（`canonicalRoot+scopeKey`）防并发重复。
- 票据（app-only 写域，共享 `atomicWrite`）：`.ans/governance/requirement-changes/<scopeKey>/<requestId>.json`，schema `requirement-change-request/v2`；字段 `schema/requestId/requestedBy（发起方：统筹|提案）/flowId/intentId/changeKind/summary/rationale/impact/proposedIntentPatch/status/at/updatedAt/attempts/submission/approval/leadDispatch/error`。状态机 `requested`（已登记）→ `dispatched`（审批卡已呈现，待审批；**不是批准**）→ `approved`（审批通过、已/正在交主理执行；仍在途）| `rejected`（审批明确 reject；终态）| `failed`（提交/通道失败或未获明确结果；终态）。`at` 保留首次登记时间、`attempts` 计数。
- **审批卡呈现**：应用经**发起方会话的客户卡通道**（`SessionManager.requestRequirementChangeDecision`；仅统筹/提案会话构造，绑定本会话 roleId/signal/治理模型/判断闭包与 `onPresented`）呈现 `request_choice(cardKind="decision")`：`title=main.requirementChange.taskLabel`、`question` 含票据行（`main.requirementChange.ticket`）与申请内容、`options=[approve(推荐), reject]`（**恰好一个** `recommended: true`，推荐 approve）、带 `flowId`。发卡前校验仍用桌面 `customer-input.ts::evaluateDecisionCardRequest` → 共享 `validateDecisionCardRequest`（单一来源；编排批次已把 `rapporteur` 纳入 decision 卡角色白名单，统筹/提案均可发）；`onPresented` 只在 presenter 成功后回调一次，用于区分「已提交独立审批」与「未呈现」。
- **审批结算（异步，不阻塞工具）**：卡已呈现 ⇒ 工具立即回执 `dispatched`（`main.requirementChange.dispatched`：已提交独立审批、申请 ≠ 批准、主理不审批）。审批结果返回后：`approve` ⇒ 票据 `approved` + 发起方系统行（`main.requirementChange.approved`）+ **已批准执行任务**交主理（`primaryRoleId`；任务头 `main.requirementChange.leadExecuteTask`，正文含审批证据/来源/范围/票据，要求主理核验后更新 `docs/intents/**` 并 `hand_off_intent` 通知提案修订；**主理不审批**）；`reject` ⇒ 票据 `rejected` + 回执发起方（`main.requirementChange.approvalRejected`，后台系统消息，失败回落可见系统行）；未获明确结果（取消/超时/通道不可用）⇒ 票据 `failed` + 同一回执。审批来源如实标注 `judge 代批` / 客户选择。
- 执行任务投递有界：总预算缺省 ≤60s、单阶段 ≤20s（`DesktopDeps.requestRequirementChangeLimits`）；主理忙 ⇒ `sendBackground` 入队（票据 `leadDispatch.queued:true`）仍成功；打开/投递失败/超时 ⇒ 票据 `leadDispatch.error` 如实记录 + 可见系统行，**不谎称已交接**。
- 失败如实：审批卡通道不可用/未呈现 ⇒ `unavailable`（或卡校验拒发时 `rejected`）+ 票据 `failed`，message 明说「未提交独立审批」；票据写失败（呈现前）⇒ `rejected`、零卡。**不向主理投原始申请任务、不写 `customer.decision`/治理账本、不改变任何写权**。
- 零回归：`requestClarification`（仍仅提案）与 `viewImage`（全部角色）注入矩阵/语义不变；其他内置角色/项目角色的 decision 卡仍拒发。`app/main.ts`/`preload.cjs` 无需改。
- 证据（实施后）：`test/桌面应用/acceptance-dispatch.test.ts` 9 例（校验矩阵、审批卡形状/通道、批准→主理执行任务、reject 回执、卡拒发、幂等含已批准、通道不可用重试、忙时入队、统筹发起 + 注入矩阵）；`test/桌面应用/operator-wiring.test.ts` 2 例（统筹/提案角色白名单与结构校验、真实通道呈现 + `onPresented`）；见本批变更/修复记录。

## 客户授权平面（customer directive，2026-11-03 C1）

**C1 冻结；C2 只按此消费。** 完整冻结声明见
`docs/change/2026-11-03_customer-authorization-plane-C1-implementation.md` 与
`docs/change/2026-11-03_customer-authorization-plane-C1-evidence/08-freeze-statement.txt`。

| IPC 通道 | 方向 | 冻结载荷/回包 |
| --- | --- | --- |
| `directive:confirm-request` | 主→渲 | `{version:1, request:{id,target:"approval"\|"decision",rawText,projectRoot,roleId,runtime?,prefill:{action,scope,until,unrecognized},highRisk:{reasons},confirmable,decisionGroupEnabled}}` |
| `directive:confirm-response` | 渲→主 invoke | `{id,decision:"confirm"\|"cancel",values?:{action,scope,until,acknowledged?}}` → `{ok,error?,expired?}` |
| `directive:list` | 渲→主 invoke | `{projectRoot?}` → `{version:1,ok:true,directivesEnabled:true,projectRoot,approval,decision,ledgerErrors}` 或 `{ok:false,error}` |
| `directive:revoke` | 渲→主 invoke | `{id,target,projectRoot?,roleId?,runtime?}` → `{ok:true,id,target}` 或 `{ok:false,error}` |
| `directive:state` | 主→渲 | 与 `directive:list` 成功视图同形（`version:1`/`directivesEnabled:true`） |

- `DirectiveListView` = B1 冻结 `{active,consumed,revoked,expired}`；`directive:list`/`state` 不新增跨 target 字段、不跨项目聚合。
- preload 白名单：`onDirectiveConfirmRequest(cb)`、`directiveConfirmRespond(input)`、`listDirectives(input)`、
  `revokeDirective(input)`、`onDirectiveState(cb)`（注册时同步回放 `directive:state` 缓存；不暴露 Node 能力）。
- 命中 `@审批`/`@决策`：`sendSession` 先解析标记，命中绝不 `manager.send`/`handle.send`；带图拒绝；target 取卡载荷
  `{projectRoot,roleId,runtime}`，缺失/非法/跨项目 fail-closed。未命中路径逐字不变。
- `SendResult.directive?: {id,target}` / `directiveCancelled?: true`；决策消费者 `operatorId:"directive:<id>"` +
  `CustomerInputOutcome.directive:{id,action}`；`request.presented.to` 不扩展（W-6）。
- 输入式撤销 `撤销 #d-<seq>`：确认后调 `runtime.revoke(id,target)`（`submitFromInput` 只创建）；面板撤销同一服务路径。
- 应用运行级 `sessionId`：`app/main.ts` 启动生成一次，项目切换不重置；`directive:state` 在 `did-finish-load` /
  `app:list-project` 成功 / `app:recovery-ready` 主进程先行推送；关窗 `cancelAll`、项目切换取消未决面板。
- 实现/证据：`app/desktop/directive-input.ts`、`test/桌面应用/directive-input.test.ts`、`directive-decision.test.ts`；
  目标 22/22、受影响 26/26、桌面 522/522、`npm run typecheck` exit 0（`implemented-unverified`）。

## 下载文件申请能力（`request_download` 注入，2026-11-04 download-requests C1）

**不是 IPC/preload 通道**：复用既有 `session:operator-request` / `session:operator-response` /
`session:operator-judge`（`app/preload.cjs` **零改动、无新 IPC**）。C1 冻结；C2/D1 只按此消费。
完整冻结声明见 `docs/change/2026-11-04_download_requests-C1-implementation.md` §6。

| 能力位（`SessionManagerDeps` / `openRoleSession` 入参） | 注入判据 | 实现 |
| --- | --- | --- |
| `requestDownload?: RequestDownloadFn`（A1 Model 契约，只读导入） | `createDownloadRuntime` + `downloadAppVersion` + **窗口级** `deps.customerInput` + `getDownloadDirectiveConsumer(projectRoot)` 四者齐备；缺一 ⇒ 不注入（`request_download` 工具结构性不存在，fail-closed）。全部非判断会话（项目角色与内置治理角色）适用；判断会话/CLI 不经该路径 | `session.ts::open()` 每会话 `createDownloadRequestRuntime({projectRoot,roleId,runtime,appVersion,present,takeDownloadDirective})` + `download-request.ts::createRequestDownloadCapability` |

- **不变量**：项目角色 `customerInput` 仍为 undefined（无 `request_confirmation`/`request_choice`）；
  W-2 仅在下载可用时为其扩 judge 闭包（`governanceModel==="trio"` 且 `createGovernanceJudge` 存在）。
- **卡片（C2 渲染依据）**：`kind:"confirm"`、`cardKind:"download"`；`title`/`preview` 逐行全部 `mainT` + A2 冻结 key
  （申请角色、用途、完整 URL、host:port、resolvedIps 前 8 + 截断标记、文件名、大小策略、重定向策略、mechanical
  三项 scheme/publicHost/publicIps）；`detail` 省略；`flowId` 仅真实归属；`metadata = {cardKind,roleId,runtime,turnId?,toolCallId?,flowId?,intentId?,taskId?,judgeContext?}`。
- **judgeContext（W-3）**：仅 `factsAvailable===true` 且事实齐备时设置，字段**原样**来自 B1
  （`facts`=governanceFacts、`download`=downloadFacts、`flowId/intentId?/toolCallId?/turnId?`）；**不含 `unavailableReason`**；
  `factsAvailable:false` ⇒ 省略整个 judgeContext + `judgeNotice`（`main.download.error.factsMissing`）直接客户卡；
  `flowIdIsSynthetic===true` 的合成 `"download"` 不写 `request.flowId`/`metadata.flowId`。
- **W-4 判断透传**：`planJudge` 仅对 `cardKind==="download"` 且 `judgeContext.download` 存在时
  `request.download = judgeContext.download`（原样引用，不重算/不裁剪）；其他卡种不携带。
- **manual/deny/unavailableReason（AC-6/AC-21/AC-28）**：下载卡**任何 manual** ⇒ 原卡 + `judgeNotice` 转客户
  （不 auto-rework、不自动拒绝）；judge deny ⇒ `by:"judge"` 且 `request.presented.to:"judge"`（下载归属修正）；
  通道收到 `unavailableReason` 的下载卡 ⇒ 客户卡 + notice（不 `markAutoRejected`/不 `settleActive(declined)`）。
- **写预授权排除**：`preauthorizeWrite` 对 `cardKind==="download"` 恒 `undefined`——即使卡面/元数据被注入
  `paths`/`writeBoundary` 也不得被写边界代批/代拒；下载审批只走下载能力 + 判断/客户通道。
- **运行时生命周期**：每会话一份 B1 运行时；`downloadId` 由 B1 生成（C1 只消费，不生成/不传入）；
  `disposeEntry` 中 `await entry.downloadRuntime?.dispose()`（幂等，中止在途下载、释放项目执行槽；失败只记诊断，不阻断释放）；
  信号 = 调用 `metadata.signal`（含轮次中止）+ 会话 lifetime，经 B1 `present` 请求透传；关窗沿既有
  `rejectAllPending` + `disposeEntry` abort fail-closed。**无每项目运行时缓存、无 Interface 级 dispose**。
- **指令面板（F3 形状 A）**：`directive:list`/`directive:state` 原样透传 B1 `CustomerDirectiveRuntime.list()`
  的 epoch-aware 视图（旧 domain `consumer:"none"`、新 domain `"download"`）；C1 不判 epoch、不读
  `download-consumer.json`、不消费 `downloadStartsNow`。**F13**：`DirectiveInputController.downloadDirectiveConsumer(projectRoot)`
  为只读窄访问器，返回**同一** `CustomerDirectiveRuntime.takeDownloadDirective`（不新建第二运行时/账本；跨项目 ⇒ undefined）。
- **回执（best-effort 系统行，经既有 `emitDeliveryNote`）**：成功 = `main.download.notice.completed`
  （host/path/bytes/sha/source，**无 finalUrl**）+ G1 A `main.download.notice.gitignoreHint`（仅成功路径，不自动改 `.gitignore`）；
  预授权成功以 completed 的「审批来源：审批指令 #id」（`directiveSource`）标注；失败 = `main.download.notice.failed` +
  `main.download.error.*`（客户系统行只显示 reason+code）；投递失败只记诊断，**绝不翻转已完成下载结果**。
- **G7/G8**：下载属 approval 组，复用持久化「替我审批」开关；`shell:judge-pause` 只暂停 shell（C1 不读暂停）；
  `appVersion`（`app/main.ts` 的 `app.getVersion()`）仅供 B1 G8 epoch 元数据，不是授权依据。
- **零回归**：PR #57 指令解释器、PR #58 `isApplicationDecisionReservedForCustomer`/`tryAutoSelectDecision`、
  PR #60 治理写卡（appointment-write 永不进判断器）均未改动；`test/桌面应用/**` 55 文件/546 → 57 文件/562 全绿。
- **实现/证据（2026-11-04，`implemented-unverified`）**：`app/desktop/download-request.ts`（新）、`session.ts`、
  `customer-input.ts`、`interface.ts`、`directive-input.ts`（F13 窄访问器）、`app/main.ts`（appVersion）；
  `test/桌面应用/download-request.test.ts` 8 例 + `download-decision.test.ts` 8 例；`npm run typecheck` exit 0；
  桌面套件 57 文件 / 562 tests / 562 pass / 0 fail / 0 skip；`[i18n-guard] scanned=137 allowlisted=22 violations=0`；
  证据 `docs/change/2026-11-04_download_requests-C1-evidence/`（`INDEX.sha256` 16 项 / `581d1dcb…`）。


## 2026-11-05 W1：幕僚委托权威状态与业务卡

- 内部接口，非网络端点：现有 `decision:judge-get` / `decision:judge-set` / `decision:judge-state` 与 preload 三方法保持原名；权威状态新增 `revision:number`。每次合法set/重载使旧epoch失效，非法输入不修改；当前enabled仍由主进程持有。
- `createDecisionDelegationSwitch`提供get/set/reset/subscribe；shell开关与专门执行审批保持独立。
- `CustomerInputChannel`对保留的appointment/acceptance/decision/proposal：关闭只有客户；开启只有真实chief。先于旧@决策预设/默认推荐/judge分支处理，不能形成第三执行者。无材料/失败只保留原因与关闭后接管入口，不自行关开关或无限重派。
- 宿主`ChiefDecisionHost.prepare(request,metadata)`返回真实基线、不可变物证引用、有界上下文与提交前isCurrent复核；`execute(context,evidence,decide,signal)`通过Pipeline openRoleSession建立独立真实chief句柄（同project/runtime工厂，单turn/单attempt/120s，仅decide工具），不进入主chief忙队列。
- requestId由SessionManager真实生命周期绑定；同id+origin+卡快照重试复用同一Promise，换卡/换origin拒绝。模式/revision/request/base/合法选项在每次await后同步复核，只有未决条目可单次结算。
- 结果复用`session:operator-judge`事件，`reasonCode=chief-delegated`，加`actionSource:DirectActionSource`；该来源不是judge也不是客户。request.resolved写by=chief-delegated与相同actionSource、原origin与真实requestId。关闭不撤销已提交来源。
- reject/revise均允许；无退修选项时declined+真实disposition=revise与理由释放原工具Promise，原角色补材后发新request，绝不造批准或合法选项。
- 本节点状态：窗口层定向测试已通过；实体材料Pipeline已接O稳定公开入口，真实SessionManager整链补测待后继，不表示独立验收完成。

W1b实际补证：真实SessionManager主chief在途等worker时独立chief决策、合法rapporteur.write_file补材后二次真实卡、真实active once旧@预设不消费、缺材料主动关闭接管三例通过；五定向78/78。该结论不代表W2直接能力或全功能独立验收。

W2a当前：public send仅真实chief客户入口，renderer metadata只保clientMessageId；内部send不受该客户限制。四直接Fn由会话真实role绑定；VCA submitVersionChange改submitDirect，notifyDirect固定key实际队列接收。tasks writer统一recordTaskObservation，只有真实creator命令可closed；chief D3引用真实requestId/source，不加客户decisionId。42定向与两类型通过，worker完整run/依赖消费和O draft收口分支仍待后继。


### W3a 真实Git查询／普通会话库存checkpoint

- O2四Fn factory已注入同VCA `notifyDirect` sink；普通通知ack真实入队，不等忙发布者本轮。
- 正常角色openRoleSession注入O Pipeline `createGitRoleRuntime`的三个Fn；实际每次工具调用从当前应用dispatch origin读真实taskId及其ledger runId，actor来自会话，readPaths复用既有项目readRoot的`.`；不传模型身份或自造authorizationRevision。无真实task时为全局安全查询，不造task。bounded chief仍仅decide。candidate/publish保持O的blocked结果。
- Interface公开host读取`desktopProjectExecutionInventory(projectRoot):DesktopProjectExecutionInventory`与`subscribeDesktopExecutionInventory(listener):()=>void`。listener只收到`{projectRoot,revision,reason}`普通事件；revision是宿主观察序号，绝非Git授权revision。全进程manager registry保creating/live/open-failed/disposing/disposed/dispose-failed事实、pending opens/队列/实际在投；CoreID和surface/lifecycle均只取真实公开handle。disposed不等于停稳，缺方法保错误/unknown，不造CoreID或空列表闭合。
- `coverage`目前恒unknown：历史进程、manager外句柄/判断器及文件隔离未证。不提供safe flag、不回调Service、不声称mutation lease已接；O4普通inventory/coordinator口可由后继main host送普通facts。
- 默认生产Core→CodexChat本地HTTP→真实Gitquery已过，default-production/coreSessionId/nativeInstanceId/实际registry相互绑定；实际custom覆盖工厂即使伪完整CodexChat来源/生命周期，Core仍unknown。普通证据在w3-window/default-query-proof.json与custom-source-proof.json；两关键组合2/2、当前三个owner套件16/16、主renderer类型0。worker完整freeze/context/同task目录写区/依赖与R9最后IOguard、storage/lease后继未完成，不得用本checkpoint冒四正常链/FSsafe。


### W4 原生项目生命周期与真实chief TurnRef

- public `pickProject()`真实原生目录选择返回后保宿主随机selectionId/原始selectedRoot/时间；只有匹配的成功`listProject()`才形成当前registration，带真实listingGeneration。单独枚举不注册；取消/新选择/换根/文档生命周期dispose使记录失效。`SessionManagerDeps.getRegisteredProjectLifecycle`是宿主闭包，只返回当前记录副本，不是renderer/model字段。
- chief→convener初始路由通过既有Pipeline `prepareRoleDispatch(...hostInitialization)`附真实registration与当前Core sessionId/runtime/accepted turnId/clientMessageId/实际kind/settled:false；该工作来源明确是TurnRef，不伪造formal parentTaskId。O私有实际Core/factory/active tool与root/内容/noGit核验仍是必要条件。
- 初始化路由await后、task.created前、实际enqueue前重核同选择版本、同live chief/正在运行origin/turn与未abort。任务flowId取真实runManifest.flowId，避免空项目首flow丢失。仅路由成功不等于Git首建成功；git_candidate init仍返回O实际blocked，不造.git/批准/未来材料。
- 额外工具只读追踪：nominator install_skill/install_mcp回调本身读取登记与固定docs路径并算实际hash，不直接写这些文件；activateRoleRefresh可能真实重建空闲目标，MCP后续配置/程序启动仍未证明闭包。public仅chief客户send使nominator公开客户轮次不可直接到达；不据此推断全部内部入口/外来能力safe，库存仍unknown。


### W5 TaskCreated.workSourceRef消费

初始化preflight真实回执initializationSource三字段仅在宿主构建task.created时加固定kind chief-customer-turn，R isTaskWorkSourceRef纯guard先验；Model dispatch参数不读取该字段。requestedEvidence保持用户语义，包括形似ans-work-source的普通字符串，完全不作为宿主来源。原无字段事件只读回放不补写。

child提交前保当前native选择/accepted TurnRef核验；实际child建成后撤掉父turn/UI焦点依赖，来源持续由真实child与O source SHA/flow/root绑定。Git init仍blocked；原生选择变更与TaskCreated ledger提交尚未共critical section，不宣称原子撤权。当前R旧dispatch handler会忽略模型额外hostfield并正常调用，虽实际source不采用模型伪值，仍未满足预callback拒绝合同，待R2519窄修后重测。


### W6 选择来源与child提交串行

- Interface native选择clear/apply、当前成功listing切换与文档生命周期clear，均在O beginGitHostAction(kind authorization-change)/end同一租约内同步改宿主source；跨root取实际旧source/root与新root，按规范化路径去重排序。native dialog、grant IO在区外，busy明确拒且保留实际source，不假成功。
- 初始化child创建仅将“取得dispatch租约→当前selection/accepted source核→await真实recordTaskObservation→租约内最终selection核”放同区；直到append最终结束才finally释放，无超时提前放行。目标open/queue在区外，避免nested会话动作自等待。child实际提交后沿持久workSourceRef，不再要求父turn一直活跃或UI同根。
- 当前范围仅source选择vschild提交；stop/arm/其它session创建处置/全team库存未全部串行，租约不授权Git写。postopen真实child/live授权query缺口已交O，执行init仍由其真实child/source/flow/root验证并明确blocked。不能把这些读事实升级FSsafe。
- P原owner后继文案需求新增busy/retry与协调失败提示，本W不越写i18n；原sourceChanged key仍待原owner统一。


### W7a 实际库存与部分生命周期串口

- `inventoryChanged`已实际调用O `recordGitHostInventory(desktopProjectExecutionInventory(root))`，而非只对外提供getter。全manager现有creating/live/open-failed/disposing/disposed/dispose-failed、pending openChains、队列/当前投递、真实Core surface/lifecycle进入coordinator。openChains排队/结束与每个已观察runtime事件均推进真实宿主revision并发布；发布失败显式诊断并阻止该次接纳。coverage保持unknown。
- normal与bounded-chief通过同一openObserved入口，真实构造前取session-open lease，busy时Provider构造零调用；lease覆盖构造的await，实际handle/失败事实落定后结束。此lease仅串行，不是precreation安全计划或Git permit。
- dispose取session-dispose；busy时先O `recordGitHostInterruption`保实际急停/处置可达，revision/fence变更但不释放其它owner在途lease。entry撤销/显式abort也在实际signal前记录fence与库存，disposed不等于全部程序已证停稳。
- 初始化postopen/preenqueue消费O `inspectAssignedTask`核实际child/workSourceRef，不重新要求父活跃/UI当前根。public openSession仅传root/role/runtime，不消费renderer taskId。
- 硬缺口：官方factory目前无pre-effect创建计划（实际wire/native/MCP/config绑定），原R/Codex producer待补；现串口不能代admission。govern-session reexport的shell/governance judge与directive interpreter分别经common原文件bindRole，仍在manager及O run-role私有handle库存外，保unknown并已交原owner。worker actualtaskId→fullfreeze/context/不同assignedtask时idle重建/忙保队尚未全接，不把目录塞TaskScope。


### W8 Core唯一native prepare/bind租约

W移除openObserved外围第二个session-open lease，只保真实pending/creating/failed/live库存发布；官方Pipeline消费Core prepareRole/bindPreparedRole opaque单次token，Core自身在native effect前持共享Provider coordinator租约。桌面不传token内容/leaseId、不深import Codex/Service、不伪造factory plan。dispose/interrupt/source-child已有事实继续有效。

当前实际defaultCore/CodexChat nativepick→acceptedchief→真child→convener准入稳定；模型hostfield仍预callback拒。未知custom在真正unmanaged旧域仅保Core未知事实，受保护域不可据旧行为准入。测试额外保留busy失败attempt和后续creating/live两条，不能清理失败记录冒全清单。

新first blocker：git-old-core-programs-unproven。真实同Core在Desktop dispose前active/quiescent/providerFinished true/processCoverage complete，native同instance quiescent/complete；R dispose先置disposed，再inspectLifecycle强制unknown后写registry disposed并删除live引用，造成旧程序终态不可证。完整全registry普通facts在W8 runtime-core-disposal-proof.json/04副本，交R原owner修receipt；W不改O闭包规则/不过滤其它role/root。此测试Service公开registry读取仅test观察，未引入生产Interface深层依赖。


### W9 临时四callback前效拒绝（尚非最终候选）

当前四个canNominate slot仍实际注册，绑定独立UUID与原Core handle引用；每次调用直接返回ok:false/reason effect-scope-unproven，不调用旧applySkillChange/applyMcpChange，不读登记或触发activateRoleRefresh。`SessionManager.installationEffectObservations(projectRoot)`返回有界普通审计副本：binding/tool/宿主actor/root/runtime、实际CoreID、Runtime工具turn与匹配活跃origin/kind、真实refused-before-activation结果。它不是R私有函数identity proof、不能使O解除unknown。

**临时限制：当前全部canNominate四项均拒，包括物理unmanaged旧域；原非Git兼容尚未保留，统筹明确此状态不能进入最终候选。** 当前W没有合法fresh scope Pipeline口，不读raw.git/不deepimportProvider、不凭flag恢复safe。后继O公开真实scope普通结果并内部装配R15私有blocked factory：required/unknown前拒，unmanaged恢复原Fn路径；W再窄接。原旧apply代码保留但四slot当前不可达。D3/三doc/write/activate等其它工具不改，不宣HR激活已通。

真实effect审计：旧技能只读同project docs/skills/<name>/install.md及SKILL.md；MCP只读docs/mcp/<name>.md，slug解析拒路径分隔/控制字符，声明command/args/env不在回调执行。两族共同唯一配置effect是target idle→rebuildSession（dispose+open，Core admission），busy/no-target为next-session；Core实际providerFor重读MCP声明，native prepared plan才决定是否可装配/启动。没有下载/直接spawn/写登记；不据此单凭工具名推闭包。


### W10 当前scope分流（替代W9临时全拒）

生产只读O run-role `readRoleCapabilityProtectionScope({projectRoot}) -> {state,revision}`：actualunmanaged进入原applySkill/Mcp，required/unknown或读取失败前拒；O内部按freshscope装配R15私有四Fn并由Core验证绑定，W普通scope不作许可。W9全域拒绝的临时限制已撤，未改模型schema/工具注册。

每次原Fn入口捕获实际bound handle/entry/origin/lifetime，scope await后同轮核验；原登记/hash后、目标重建链真正dispose前再次freshscope/同origin和target实例/未busy核。guard只在Interface本类中传递，不跨到Service，Core仍唯一native构造lease owner。已生效的重建不伪回滚；busy/换实例不误停后来的child。原customer-turn护栏改取真实origin.kind message，直接system输入不能因activeDelivery行缺席而冒客户。

06四模式5/5：unmanaged真实四原成功回执next-session及字节不变；unmanaged-system原not-customer-turn四拒；required由实际原生选择/chief输入/child来源生成，Core私有guard bound/session/四工具一致且调用blocked，非写fixturemarker；unknown由物理坏Git关联发现，拒bind/0HTTP。原角色定义/配置fixture不含D3、accepted、active或执行任务；required工作来源由实际公开链产生。07/08类型0。此证明不代表HR激活/四链/J03独立验收。


### W12只读核：workflow真实App调用链

本节点不改App生产/测试、不回放旧Q根。Interface stackFor按root缓存真实createVersionChangeStack；integration使用createProjectTrunkStore，new createTrunkRuntime(root,sameService)的completeStableWrite经proxy交stableWriteRuntime；session convener raw申请原样回stack并交O真实wrapper；post-write实际bytes SHA调用同stack.completeStableWriteAfterWrite。未补authority.kind/signature/source/task。

Q11前后与本采样七源码SHA全部一致，真实workflow/base-empty/written-consumed和唯一S4pending通知证明fallback trunk.completeStableWrite实际已被await。rawpermit.authority只有真实decisionId，原样保留。O已确认真实source/staging存在且baseline/record/permit匹配，无W漏注入证据。具体当时helper返回/异常没保留，不能从无Gitop推未调用；O正在保具体error。采样旧Coreunknown终态是必须保留的closure风险，不倒推当时确定code。

既有信息折叠：S4 catch把异常变pending并泛称无manifest；App version-change completed.ok投影丢repinApplied/pendingReattach。若后继改App透传，先由统筹预留version-change647/1187等精确触点，本W12未写该未预留源。


### W13 同attempt打开失败引用

`DesktopSessionInventoryFact.openFailureRef?:GitHostOpenFailureRef`仅来自O `inspectRoleSessionOpenFailure({error,hostHandleId})`。openObserved真实catch保原phase/errors/历史，await同error对象、本次UUID的getter，有值才保存，之后推进库存revision发布；getter失败保原错误且不造ref。不按role/root/latest查找、不自报safe、不直接Service/Provider。引用只是关联，O fresh recheck仍核真实Core从未启动且token撤销/无continuation，或同实例真正终态。

两实际case2/2、interface全套8/8：官方pureChat leasebusy失败ref→fresh never-started，重开新host不继承，旧failed行保留；custom SDK真实owned文件副作用后throw无ref，原错/unknown不变。HTTP0仅该leasebusy/未发送prompt用例，不推广其它执行面。此节点不声称workflow/四链通过。


### W14真实worker派发接线

内部dispatch callback绑定本次实际handle/currentDelivery而非constructor task。真实assigned convener同flow/run经Pipeline freezeExecutionRun→prepareRoleDispatch；冻结失败透stage/code/message且不产生worker TaskCreated。成功使用真实pinned run/modulePaths，新worker带actualtaskId并由readRunRoleContext和prepareAssignedTaskWriteScope核目录交集，每send由O刷新。异task忙队列/闲置重建及恢复均保真实taskId。appendTaskStateResult保公共TaskObservationResult.code/message，不泛改旧bool消费者。

R18 host-only parent shape已有，O prepareParentTaskRef与Provider expectedParentCAS待消费；本段不造parentTaskRef、不把init workSourceRef用于普通worker，现预核非同锁父取消保证。02负例1/1只覆盖实际完整材料缺失首拒与0worker；主renderer类型0。


### W15 host父引用与登记重放

原session最终TaskCreated共同路径：实际convener current origin.taskId/同flow/run经Pipeline prepareParentTaskRef取得TaskParentRef，仅把真实返回字段写created.parentTaskRef；Model sourceTaskId/host参数不参与。worker先实际freeze/executionpreflight，builtin目标也需实际prepareRoleDispatch，builtin/sideEffect不构成planning许可；当前Pipeline no-freeze规划例外仍只有chief→convener合法规划/初始化。actualparent run用于锚定，不误取同flow最新run。Provider expectedParentCAS由O最终核，App不复制/伪造ledgerSha。

TaskObservationResult.replay只表示已登记，直接抑制新的open/投递；已有idempotency路径仍抑制重复。真实新child开会话前/入队前、队列认领前均fresh inspectAssignedTask，worker另由实际taskId目录scope/每send刷新；builtin convener child认领前再次prepareRoleDispatch。已成立child不靠父prompt持续运行，闭合/取消/当前授权失效不可借旧登记重新执行。

03真实HTTP两项为准确负例2/2，不是parent正链：worker缺完整闭包首freeze拒；verifier缺完整pin经preflight拒0child。父ref真实写入/取消CAS正链仍需Q15完整材料入口。


### W16停止生命周期与自动投递

SessionManager.stop在首await前建立全局或精确project/role/runtime键暂停及generation，包含当前无live entry的失败打开。队列保留且状态显示session-closed，后台drain/openInternal不解除暂停。唯一恢复口是明确启动语义的SessionManager.open（Interface.openSession2980→main session:open994）；恢复只对应键。redeliverNudge由Interface1251看护自动abort路径调用，不能作为显式来源清fence，历史查询亦不清。

open链/实际native构造前与后/边界读取后核同generation，停止后晚返回的本manager句柄真实dispose，不安装/冒终态；队列经过await后认领前核generation/currententry，消息不丢。没有新增轮询、timer或unref，不改变Core/Provider权限。W16层注入拒绝仅生命周期测试，不生产admission票；真实运行权限仍原Pipeline当前task/run/gate。


### W17公开IO事实与真实review派发

写后stable fallback仅经Pipeline run-role.registerVersionedDocumentAfterWrite({projectRoot,absPath,recordedBy:'app:session'})；baseAfterWrite仍优先，false立即返回，undefined仍继续原stable完成流程。原common register IO import/call已退（实际1call+import两触点）。dispatch基线扫描改trunk-runtime.collectDispatchBaselineFacts({projectRoot})解构baselineViolations，状态仅advisory材料不作权限票；读错不折空数组。pure stableWritePathOf保留。

实际convener当前handle/origin/task同flow/run→prepareRoleDispatch({parentTaskId,reviewTarget:<ordinary candidate operationId/OID>})；kind review只接受Pipeline返回reviewBasisRef/parentTaskRef/同pinned run，无module字段。两hostref原样持久，未从模型/最新材料构造criteria。普通reviewTarget指向非verifier先拒；模块scope不混review。reviewParent不重新取较新hash替代原criteria回执，最终Service/Provider fresh CAS仍归O。

review child开启/队列携实际taskId，与worker一样闲置异task重建、忙保队；builtin不走projectworker readRunRoleContext/实现模块gate。O openRoleSession(input.taskId)实际读review exactcandidate/criteria context、每send重核自身child/run/ref。已成立review的排队认领不要求父prompt继续running，不再调用要求活父dispatch的准备口。既有builtin verifier只自属质量证据目录，不能src实现写；W未提供safe或虚构readonly scope。08负例/afterwrite5pass、09interface8pass；review正链/quality accepted仍待Q/O，不宣通过。


### W18续轮assignment缺口（只读待O21）

sendDelivery仅dispatch给origin.taskId；handback续轮origin没有recipient父assignment，又显式handback.required=false覆盖Core会话task。item.taskId仍report child，不能当父；currentGitRuntime只取新origin，再common ledger找run，因此Git和submit_report关联一起丢父。

拟O21普通fresh查询（未实现/未消费）：resolveDeliveryAssignment({projectRoot,recipientRoleId,source:{kind:'assigned-task',taskId}|{kind:'child-report',childTaskId,childRoleId},expectedFlowId?,expectedRunId?})->ok value{taskId,actorRoleId,flowId?,runId?}|fail{code,message}。assigned只真实dispatch/已有确切bound；child-report由持久child.parentTaskRef核child.fromrecipient/to实际reportrole、同flow/run、parent.to/open、run未取消。不能latest/root/role猜、不能把closedchild当recipient重开；合法已报告child历史来源不因父prompt自然结束失效，真正parent closed/cancelled拒。最终签名由原O冻结，此口仅事实不是权限票。

后继同结果绑origin/Git与Core handback，await后同handle/origin/lifetime核；system无binding不猜，混parent批次不绑定首项。当前源码/测试0delta，不编不存在export/不深导Service或Provider/不自读新账本。

W18 root补充：普通合法planning/初始化assignment不得被resolver升级为必须先有执行run/pin；按实际TaskCreated保flow/run缺失，绝不空hash/造run。执行child-report须核实际同run/flow与父open。O定最终optional shape。


### W19统一actual assignment续轮（W18已实施）

sendDelivery只按明确来源调用公开resolveDeliveryAssignment：dispatch是exact已登记任务；convener handback是实际report child/role，经持久parentRef恢复recipient父；system只允许entry真实bound assignment；新message显式清bound，绝不latest/root/role/sourceTaskId猜。resolver的同一结果写本轮origin.assignment/taskId/flow，同时给Core handback.required/taskId，因此Git与submit_report同一任务。首开host req.taskId亦先fresh核；真正worker/review保不可变任务gate，controller重建只携当前bound，不回旧constructor。

Git三个callback绑定实际handle/origin/lifetime/stopfence，再对本轮assignment作fresh assigned查询，从结果取actualrun；不再common ledger猜run。合法无assignment的当前chief等仍到ordinary readonly Git query；mutation未知任务由原Service拒。已知pre-effect source/closedparent失败返回typed GitCapabilityResult blocked/code/message，不抛成‘未知结果’；未知IO异常仍原处理，不伪safe。

convener handback自动open前及claim前先核真实父，closed/wrong/mixed source保消息不自动新建/续投；正常新回交分批，历史混父batch不绑定首项。child已成立/报告完成保历史来源，父prompt自然结束不是撤权，实际parent closed/run取消仍拒；top-level报告给chief保持信息回报/无Task语义，不造chief父任务。W16stopfence及busyqueue/idle任务重建原授权保持。

W19验证为真实Core/tools+公开draft ledger/parent CAS/resolver的consumer层，SDK推理脚本唯一替身；planning数据assignment不是生产rapporteur派发ACL或worker/pin正链。捕获真实send opts与工具回执，实际submit_report落父；actual creatorclose API且ledger task.closed accepted成立后Gitfresh blocked、后续通知0controllerprompt；新chat清scope并重建不恢复旧constructor，无assigned chief仍实际调用普通query（无repo返回原evidence缺失，不冒Git成功）。完整worker→integration/Verifier由Q26真实NEW验。


### W20 报告登记与关闭通知续接
报告的in-flight处理占位与成功queued/handback/report去重分离；只有真实task.reported受理后登记reported去重，真实入队后登记handback成功。当前同task派发的post-send delivery观察有已知独立commit promise时，detached报告consumer等该观察一次完成后再fresh登记；无轮询/失败自动重排，保存失败或业务拒绝保saved报告与原code，不冒creator已收到。Core的saved回调不等待该consumer；本地默认Core/Chat真实R9争用测试证实自然终结。
系统通知在enqueue冻结原assignment（无绑定显式null）及真实role-direct source，持久化后仍只作普通待核元数据；绝不send时继承新task。只有公开Pipeline classifyClosedTaskNotice对exact boundtask/op/实际closed.actionSource核同才退为information-only，不开模型/不授scope。wrongsource保队列，后继客户消息/其他recipient可继续；未知旧历史不补来源。


### W21 应用事实通知的身份与报告义务
仅queueDirectNotification来源的system通知传applicationNotice=true；sendDelivery仍fresh恢复enqueue-time actualassignment/taskId，交O24 handback {required:false,taskId}。它不是新派发，纯ACK不制造terminal-fallback；明确submit_report仍保存并按同真实task入账。普通system工作续接、真实dispatch/child-report仍required=true；新customer chat无task清旧，closed/错parent来源原拒。通知标记不作scope/工具许可，unknown不补绑定。
同project+actualtask的已到达handback观察按既有commit链顺序处理，前一真实报告入账/入队后再fresh处理下一份；无timer/retry、不等creator模型整轮，所有business拒绝保code与saved报告、不伪reported。O公开resolver/ledger CAS仍权威，W只运输/序列化真实事件。


### W22 显式review必需来源
收到reviewTarget的真实convener dispatch：从本轮origin/currenthandle核actualassigned parent及flow/run，直接调用公开prepareRoleDispatch(actualparent,reviewTarget)。仅kindreview+同flow/run+真实reviewBasisRef/parentTaskRef成功后定格TaskCreated flow/run/pinned/双ref；末append前仍fresh预检与Provider父CAS。显式review不进入legacy verifyPinnedRun的best-effort锚点分支，任何必需字段缺失直接拒绝/零task，不能清锚点再登记裸任务。pinned依据来自强immutable review preflight，并非role名/sideEffect/自报kind；不加第七intent/ref、不宽权。普通planning/bootstrap原路径保。


W23补齐同O公开口review谓词：explicit reviewTarget或actualconvener→当前登记builtinverifier均为mandatoryReview。真实目标builtIn须由当前listing证实，unknown直接拒；missingtarget仍实际parent/run强prepareRoleDispatch，禁止legacy无锚点裸登记。其余builtin/planning/bootstrap逻辑保持。


W24 readonly queue observation：desktopProjectExecutionInventory.queuedDispatches逐项追加queueEntryId(actualenqueue UUID，持久化/claim重排稳定)、sourceRoleId(缺unknown)、notificationSource及notificationSourceState(recorded/unknown)、operationId、systemAssignmentTaskId/systemAssignmentState(bound/unassigned/unknown/not-system)、lastAttempt({state:failed|blocked,code,at}|unknown)。仅原host已存元数据/真实resolver失败码，不含text/summary/dedupkey；返回clone，非权限/closed分类票。旧历史缺systemAssignment继续unknown，不补absence/source；attempt不跨重启推断。无清队列/放宽业务/按旧Q32配来源。


W25 classifier同签名消费澄清：information-only.taskId指真实source关闭对象，不必等于recipient旧systemAssignmentTaskId。O按真实op/creator/fullsource查sourceClosedTask，并独立核recipient旧绑定同flow/run/notify收件范围；W仅对真实host通知消费ok，未比较两task相等，生产0delta即可。unknown/wrongsource/非close/business消息仍保原拒；信息处置不新开工作回合/不授scope。


W27 队列持久化有限stop barrier：StopResult.deliveryQueuePersistence返回本次dispose后捕获的targetSeq、该Promise真实completedSeq(结束含失败)、committedSeq(成功rename)、failureCount、lastError{seq,code,path}、pending、armed及实际配置path。目标最新snapshot未提交则stop明确失败；历史失败保留可观察，后续修环境+真实新snapshot提交可恢复。stop不再fire-and-forget本次已入链写；不新写一个stop snapshot、不await无界未来queue或W16 gatedctor。desktop inventory.deliveryQueuePersistence[]给manager范围当前enqueuedSeq/completed/committed/pending/armed/path/error及knownProducers{openChains,deliveryClaims,handbackCommits}真实map计数，非全producer停稳/strongrun-stop票。未来真正外部新事件新seq不纳入旧cutoff，定向/no-session各返回同barrier。


W28 staged stop consumer：真实rapporteur工具continue-frozen仍原direct Fn；stop/restart以本轮actualorigin task/Core/turn调用O prepareRunChange，成功才task/run级fence及精确hostHandle/Core/native核；未知/构造在途/未armed拒在停止前。managerId为真实实例UUID，idle/历史库存保最近真实绑定task/run；runStops事实按O既定DTO发布。deferred先回blocked，只有同Core/turn真正completedsettled才detached续原plan（显式stop取消controller），不等自己的ModelPromise。精确stopAndInspect后SDK dispose关闭原流但保entry消费完末报告，再移出entry，等待既有report/delivery claim后W27有限cutoff并发布新rev，最后O finalize独立核privateNative/R9；不传W effect callback/Model票。fence阻旧task/run reopen/send/dispatch/Git执行，但handback.taskId是sourcechild，不冒recipient assignment。
无合法distinct replacement producer时restart只prepare拒，不造runId/先停旧。当前只编译/真实缺pin拒绝与原回归通过；合法opaque plan下真实stop/deferred完成/错instance/取消竞争/全部三mode正链未行为验证，不能声称stop或restart已可用。仍需Q真实CHANGE旧pin/source/目标场景。


### W29 current customer pinned文档准备接线（阶段）
当前chief真实registered builtin product/rapporteur、显式flow且actualrun pinned时，采用Pipeline prepareRoleDispatch(...hostInitialization)，不走旧pinned optional advisory降裸。返回planning/document-preparation/actualrun-docs draft/basisDigest/initializationSource才可登记；固定kind chief-customer-turn由真实O回执生成，finalappend前同public fresh核和真实selection/origin重核。TaskCreated保rawflow、真实draft runId/runState/workSourceRef，未带旧executionpin/module/伪parent。缺真实source或rawflow锚点丢失明确拒/零task。原NEWdraft/creatorreport续轮维持原语义；当前未实现无pin已有文档baseline的统一fresh分类、未伪customer handback。
本次source-loss真实1/1与原14+8回归/双type0；pinnedcustomer正链由Q42验证，新增positive/wrongflow层fixture未当pass。


### W31真实creator-report文档准备来源（替代W29仅pinned子集限制）
DeliveryOrigin.creatorReports只由当前handback的typed sendopts.inputProvenance不可变报告快照抽taskId/roleId/reportId/turnId，并在该handle actualonTurnStarted绑定；既有actualpromptinput accepted仍是前提。professionalDoc准备的hostInitialization.parent.kind保持实际handback，creatorReports交原Pipeline；O私有Core turn/provenance和Service latestreport/rawSHA/R9CAS授权核不由Interface替代。customer与creator依actualsource分支，按OinitializationSource.kind构造exact4TaskWorkSourceRef；finalappend前同publicfresh校run/flow/basis/source/kind/path。普通protectedscope读取仅选既有兼容路径，不作权限票；emptyinitializedGit由O真实初建proof判定，unknown不可伪造。
当前生产producer与冷迁移确认/真实customer文档变更已单case正验；未M0的creatorSource仍可触发O缺门禁，09明确红交O37，不声明source完整即可开始策划。


W34：Chief→Convener普通团队规划与repo-init分开。真实handback四身份/parent.kind沿原hostInitialization交Pipeline；team-planning须真run-plan draft/flow/basis/typed source，W保存独立规划范围并finalappend前fresh核，不用legacy可选pin降裸任务。repo-init仍真实customer；planningdraft不等executionpin。实际6份材料工具写/首提交/creatorclose后ConvenerHTTP已验，team完成与closebasis归原owner后继。


### W36 I5普通Chief hub（取代W29–W35串行route票）
当前真实Chief→5个登记builtin普通准备统一Pipeline builtin-preparation/source/run-hub draft，宿主写hubRouting=chief-hub-v1，保真实customer/actualreport kind，初末fresh当前source/项目/任务；不要求M0/前close/plan/D3作为普通派发票。正式报告仍created.from回真实creator，worker仍Convener父任务/执行授权。普通Verifier无CID可派blocked调查，指定finalreview仍强证据分支未接，不降普通。resumeController暂明确拒且不创建Task，缺flow也不落裸任务。write/activate/publish/execute/stop独立原业务门不移除；HR首write负例为实际Git-filefacts不充分，非D3单独覆盖。


W37：显式finalreview改由Chief当前真实host信封调用Pipeline，成功双独立review/controller refs与真实pin/source存TaskCreated，fromchief/hubRouting且无Convenerparent；finalfresh防CID/criteria/controller/source漂移，普通Verifier无CID不受影响。resumeController已调用现prepare核实际当前Chief/expected5字段，缺acceptedreview明确拒；初检成功仍因未有独立dequeue fresh口而blocked，未入队/未建Task。后继须原OinspectQueuedControllerResume不依Chief父turn持续running，再接existing-task队列/ACK；本段不宣resume运输ready。


W38 2026-11-06T10:11:04.696Z：SessionManager消费原public inspectQueuedControllerResume({projectRoot,resumeController:exact5,resumeKey,basisDigest})。队列普通密封字段controllerResume={expected,resumeKey,basisDigest}持久/恢复不丢；无真实本进程受理记录明确拒/回报Chief，不生成Task/授新权。prepare仍当前Chief初末fresh；dequeue与真正send前fresh允许Chief旧turn自然结束，成功只实际ACK计送达。Restart无登记failclosed；当前只负例及普通路由回归通过，完整正链/竞争后继。


W39 2026-11-06T10:35:09.416Z：worker-freeze-return-invalid仍failclosed；shape拒保validateRunManifest.code/reason与真实parent/run/flow，形状通过但身份错则保actualstate/run/flow与expected值。无新API/权限，生产schema由原O修，旧记录不补。


W40 2026-11-06T10:41:45.856Z：preenqueue inspect失败保实际code/message；成功却与expected sourceId/SHA不一致保assigned-child-work-source-mismatch明细/原拒绝prefix。只消费原Pipeline已验证source，未新增DTO/权限。


W42 2026-11-06T11:01:11.958Z：无新增公共DTO/权限。已有desktop inventory在persistence enqueuedSeq/completed/committed/error与claim count实际改变后发布新rev；仅本manager已观察roots。resume检查自己的endGitHostAction返回，失败保真实队列并明确未投递，不以begin成功冒end成功；释放后才drain不变。


W43 2026-11-06T12:15:24.217Z：原prepareRoleDispatch回执kindplanning普通Hub仍draft；仅Chief→登记builtinConvener且当前真实creator-report可消费kindexecution/purposebuiltin-preparation/hubRouting/实际run/basis/source，created.pinned。末次fresh须与首次kind/run/basis/source对应，模型无replacement新字段。无新公开API/权限；合法committedreplacement由O核，W不读私存储/不授新权。


W45 2026-11-06T12:42:33.602Z：SessionManager组件内host waitForRunStopDeliveryClaims({projectRoot,taskIds,signal?})→{status:wait-complete,count}|{status:blocked,code}，只等待本manager私有实际claim，不停native/不授执行权/不注册Model或IPC。实际runstop先此barrier再取affectedtask send/reportcommit，最终全inventory/native/cutoff检查仍独立。归属未知/取消/晚变更明确拒，不root级自等待、不伪global0。


窄IO W46 2026-11-06T15:25:16.471Z：原version-change调用Pipeline refreshStableWritePermitSnapshot({projectRoot:实际root,now})→普通StableWritePermit[]，G唯一权威Map由Pipeline→Service更新；读取失败清旧Map并抛，Interface先清restored投影再重建。Runtime显式root，approve/consume/fail权威同步归Ofinally；四桌面调用finally经同public刷新普通lookup（含早返回）保当前有效项并清invalidfallback。无新IPC/DTO/Service直导/第二authorityMap。


W48 2026-11-06T17:52:39.412Z partial：原prepareControllerStop/ finalizeControllerStop已由SessionManager真Chief私来源/exacttask消费；controllerStops普通事实为actualmanager/op/task/run/request/gen/fenced/hostids/cutoff/affectedproducers，非权限票。内部ownlease仅私Set同对象/root/kind/op/hostid适用，不公开Model/IPC；Core原中断完整保留，所以真positive最终hostlease仍拒，待原O确认正确inspectionlease协议。无handover/清interrupted/伪targetreport实现。


W49 2026-11-06T18:01:51.681Z：ControllerStop effects原session-dispose lease保R真实中断；完整targetterminal/producer/cutoff后同步endown→begin(expectedrev)新inspectionlease，现publicfinal只用新真实lease并重新读scope/source/task/run/handle/Chief/R终态/R9。无新API/Model票/私receipt；同JS栈无await不等OS原子。新interrupt/currentChief晚abort仍拒，不造目标报告，不close/taskcancelrun。默认Codex真实positive及三个negative过，其他native/late-target-report未宣。
